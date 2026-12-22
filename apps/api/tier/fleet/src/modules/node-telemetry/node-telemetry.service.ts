import { Effect } from 'effect'

import {
    NODE_TELEMETRY_MAX_CLOCK_SKEW_MS,
    NODE_TELEMETRY_MAX_PAYLOAD_BYTES,
    NODE_TELEMETRY_RETENTION_MS,
    NODE_TELEMETRY_SCHEMA_VERSION,
    NODE_TELEMETRY_SOURCE,
    NODE_TELEMETRY_TTL_MS,
    nodeTelemetryIdempotencyKeySchema,
    nodeTelemetryNodeIdParamsSchema,
    nodeTelemetryPayloadSchema,
    nodeTelemetrySnapshotSchema,
    type NodeTelemetryIngestInput,
    type NodeTelemetryIngestReceipt,
    type NodeTelemetryRead,
    type NodeTelemetrySnapshot,
} from '@deployer/fleet-contracts/modules/node-telemetry/schemas'
import type {
    NodeTelemetryIngestInsert,
    NodeTelemetrySnapshotInsert,
    NodeTelemetrySnapshotRow,
} from '@deployer/schema/global/fleet/node-telemetry'

import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

import {
    boundedErrorText,
    canonicalJson,
    freshnessForSnapshot,
    idempotencyMatchesHash,
    payloadBytesOf,
    payloadHashOf,
    redactSensitiveKeys,
    resolveAgentActor,
} from './node-telemetry.rules'

import type {
    NodeTelemetryAgentActor,
    NodeTelemetryRepositoryShape,
    NodeTelemetryServiceShape,
} from './node-telemetry.ports'
import type { FleetDatabasePort } from '../fleet/repositories/fleet.repository'

type ServiceError =
    | FleetUnauthorized
    | FleetNotFound
    | FleetConflict
    | FleetInvalid
    | FleetUpstreamFailed

export type NodeTelemetryServiceOptions = {
    readonly now?: () => Date
    readonly ttlMs?: number
    readonly retentionMs?: number
}

const unknownRead = (nodeId: string, reason: string): NodeTelemetryRead => ({
    nodeId,
    availability: 'unknown',
    freshness: 'unknown',
    staleReason: reason,
    observedAt: null,
    receivedAt: null,
    staleAfter: null,
    expiresAt: null,
    sourceAgent: null,
    snapshot: null,
    redactedFields: [],
})

function snapshotView(row: NodeTelemetrySnapshotRow): NodeTelemetrySnapshot {
    return nodeTelemetrySnapshotSchema.parse({
        id: row.id,
        nodeId: row.nodeId,
        source: row.source,
        schemaVersion: row.schemaVersion,
        agentVersion: row.agentVersion,
        agentIdentity: row.agentIdentity,
        collectedAt: row.collectedAt.toISOString(),
        receivedAt: row.receivedAt.toISOString(),
        staleAfter: row.staleAfter.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        payloadHash: row.payloadHash,
        payloadBytes: row.payloadBytes,
        cpu: row.cpu,
        memory: row.memory,
        disks: row.disks,
        os: row.os,
        gpus: row.gpus,
        network: row.networkInterfaces,
        redactedFields: row.redactedFields,
    })
}

function receiptFor(
    row: NodeTelemetrySnapshotRow,
    duplicate: boolean
): NodeTelemetryIngestReceipt {
    return {
        snapshotId: row.id,
        nodeId: row.nodeId,
        duplicate,
        payloadHash: row.payloadHash,
        payloadBytes: row.payloadBytes,
        redactedFields: row.redactedFields,
        receivedAt: row.receivedAt.toISOString(),
        collectedAt: row.collectedAt.toISOString(),
        staleAfter: row.staleAfter.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
    }
}

const rawPayloadSize = (payload: unknown): number | null => {
    try {
        return Buffer.byteLength(JSON.stringify(payload), 'utf8')
    } catch {
        return null
    }
}

const firstIssueReason = (error: {
    readonly issues: readonly {
        readonly path: readonly PropertyKey[]
        readonly message: string
    }[]
}): string => {
    const issue = error.issues[0]
    if (issue === undefined) return 'Telemetry payload is malformed.'
    const path = issue.path.map(String).join('.')
    return `Telemetry payload is malformed${path === '' ? '' : ` at ${path}`}: ${issue.message}`
}

/** The fleet ingest/read/staleness use cases for node hardware telemetry. */
export class NodeTelemetryServiceImpl implements NodeTelemetryServiceShape {
    private readonly now: () => Date
    private readonly ttlMs: number
    private readonly retentionMs: number

    constructor(
        private readonly repository: NodeTelemetryRepositoryShape,
        options: NodeTelemetryServiceOptions = {}
    ) {
        this.now = options.now ?? (() => new Date())
        this.ttlMs = options.ttlMs ?? NODE_TELEMETRY_TTL_MS
        this.retentionMs = options.retentionMs ?? NODE_TELEMETRY_RETENTION_MS
    }

    private upstream(cause: unknown, action: string): FleetUpstreamFailed {
        return new FleetUpstreamFailed({
            reason: `The node telemetry store could not ${action}: ${boundedErrorText(cause)}`,
        })
    }

    private writeLedger(
        values: NodeTelemetryIngestInsert
    ): Effect.Effect<unknown, FleetUpstreamFailed, FleetDatabasePort> {
        return this.repository.insertIngest(values).pipe(
            Effect.mapError(
                (cause) =>
                    new FleetUpstreamFailed({
                        reason: `The node telemetry ingest ledger could not be written: ${boundedErrorText(cause)}`,
                    })
            )
        )
    }

    private reject(
        base: {
            organizationId: string | null
            nodeId: string | null
            agentIdentity: string | null
            payloadHash: string | null
            idempotencyKey: string | null
            redactedFields: readonly string[]
            payloadBytes: number | null
        },
        code: string,
        reason: string,
        failure: () => ServiceError
    ): Effect.Effect<never, ServiceError, FleetDatabasePort> {
        return Effect.gen({ self: this }, function* () {
            yield* this.writeLedger({
                organizationId: base.organizationId,
                nodeId: base.nodeId,
                agentIdentity: base.agentIdentity,
                payloadHash: base.payloadHash,
                idempotencyKey: base.idempotencyKey,
                outcome: 'rejected',
                refusalCode: code,
                reason: reason.slice(0, 1000),
                redactedFields: [...base.redactedFields],
                payloadBytes: base.payloadBytes,
                snapshotId: null,
            })
            return yield* Effect.fail(failure())
        })
    }

    ingest(
        actor: NodeTelemetryAgentActor,
        input: NodeTelemetryIngestInput
    ): ReturnType<NodeTelemetryServiceShape['ingest']> {
        const now = this.now()
        const nowMs = now.getTime()
        return Effect.gen({ self: this }, function* () {
            const resolved = resolveAgentActor(actor)
            const rawInput = input as unknown as {
                readonly idempotencyKey?: unknown
                readonly payload?: unknown
            }
            const rawKey =
                typeof rawInput.idempotencyKey === 'string'
                    ? rawInput.idempotencyKey
                    : null
            const parsedKey = nodeTelemetryIdempotencyKeySchema.safeParse(
                rawKey ?? ''
            )
            const base = {
                organizationId: resolved.ok ? resolved.organizationId : null,
                nodeId: resolved.ok ? resolved.nodeId : null,
                agentIdentity: resolved.ok ? resolved.agentIdentity : null,
                payloadHash: null as string | null,
                idempotencyKey: parsedKey.success ? parsedKey.data : null,
                redactedFields: [] as readonly string[],
                payloadBytes: null as number | null,
            }
            if (!resolved.ok) {
                return yield* this.reject(
                    base,
                    resolved.code,
                    resolved.reason,
                    () => new FleetUnauthorized({ reason: resolved.reason })
                )
            }
            const organizationId = resolved.organizationId
            const authenticatedNodeId = resolved.nodeId
            const idempotencyKey = parsedKey.success ? parsedKey.data : null
            if (idempotencyKey === null) {
                const reason =
                    'The ingest idempotency key must be node-telemetry:<sha256 payload hash>.'
                return yield* this.reject(
                    base,
                    'idempotency_key_invalid',
                    reason,
                    () => new FleetInvalid({ reason })
                )
            }
            const payloadInput = rawInput.payload
            if (
                payloadInput === null ||
                typeof payloadInput !== 'object' ||
                Array.isArray(payloadInput)
            ) {
                const reason = 'The telemetry payload must be a JSON object.'
                return yield* this.reject(
                    base,
                    'malformed_payload',
                    reason,
                    () => new FleetInvalid({ reason })
                )
            }
            const rawSize = rawPayloadSize(payloadInput)
            if (rawSize === null) {
                const reason = 'The telemetry payload could not be serialized.'
                return yield* this.reject(
                    base,
                    'malformed_payload',
                    reason,
                    () => new FleetInvalid({ reason })
                )
            }
            if (rawSize > NODE_TELEMETRY_MAX_PAYLOAD_BYTES) {
                const reason = `The telemetry payload is ${String(rawSize)} bytes, above the ${String(NODE_TELEMETRY_MAX_PAYLOAD_BYTES)} byte limit.`
                return yield* this.reject(
                    base,
                    'payload_too_large',
                    reason,
                    () => new FleetInvalid({ reason })
                )
            }
            const redacted = redactSensitiveKeys(payloadInput)
            const parsed = nodeTelemetryPayloadSchema.safeParse(redacted.value)
            if (!parsed.success) {
                const reason = firstIssueReason(parsed.error)
                return yield* this.reject(
                    { ...base, redactedFields: redacted.redactedFields },
                    'malformed_payload',
                    reason,
                    () => new FleetInvalid({ reason })
                )
            }
            if (parsed.data.nodeId !== authenticatedNodeId) {
                const reason = `The payload node '${parsed.data.nodeId}' does not match the authenticated node '${authenticatedNodeId}'.`
                return yield* this.reject(
                    {
                        ...base,
                        redactedFields: redacted.redactedFields,
                    },
                    'identity_mismatch',
                    reason,
                    () => new FleetUnauthorized({ reason })
                )
            }
            const mergedRedacted = [
                ...new Set([
                    ...parsed.data.redactedFields,
                    ...redacted.redactedFields,
                ]),
            ]
                .sort()
                .slice(0, 64)
            const payload = {
                ...parsed.data,
                redactedFields: mergedRedacted,
            }
            const payloadHash = payloadHashOf(payload)
            const payloadBytes = payloadBytesOf(payload)
            if (payloadBytes > NODE_TELEMETRY_MAX_PAYLOAD_BYTES) {
                const reason = `The normalized telemetry payload is ${String(payloadBytes)} bytes, above the ${String(NODE_TELEMETRY_MAX_PAYLOAD_BYTES)} byte limit.`
                return yield* this.reject(
                    {
                        ...base,
                        payloadHash,
                        redactedFields: mergedRedacted,
                        payloadBytes: null,
                    },
                    'payload_too_large',
                    reason,
                    () => new FleetInvalid({ reason })
                )
            }
            if (!idempotencyMatchesHash(idempotencyKey, payloadHash)) {
                const reason =
                    'The ingest idempotency key does not match the snapshot payload hash.'
                return yield* this.reject(
                    {
                        ...base,
                        payloadHash,
                        redactedFields: mergedRedacted,
                        payloadBytes,
                    },
                    'idempotency_key_mismatch',
                    reason,
                    () => new FleetInvalid({ reason })
                )
            }
            const collectedAt = new Date(payload.collectedAt)
            if (
                !Number.isFinite(collectedAt.getTime()) ||
                collectedAt.getTime() > nowMs + NODE_TELEMETRY_MAX_CLOCK_SKEW_MS
            ) {
                const reason =
                    'The telemetry collectedAt is invalid or more than five minutes in the future.'
                return yield* this.reject(
                    {
                        ...base,
                        payloadHash,
                        redactedFields: mergedRedacted,
                        payloadBytes,
                    },
                    'collected_at_in_future',
                    reason,
                    () => new FleetInvalid({ reason })
                )
            }
            const auditBase = {
                organizationId,
                nodeId: authenticatedNodeId,
                agentIdentity: resolved.agentIdentity,
                payloadHash,
                idempotencyKey,
                redactedFields: mergedRedacted,
                payloadBytes,
            }
            const node = yield* this.repository
                .findNodeByNodeId(authenticatedNodeId)
                .pipe(
                    Effect.mapError((cause) =>
                        this.upstream(cause, 'look up the node')
                    )
                )
            if (node === null) {
                const reason = `No fleet node matches '${authenticatedNodeId}'.`
                return yield* this.reject(
                    auditBase,
                    'unknown_node',
                    reason,
                    () => new FleetNotFound({ reason })
                )
            }
            if (node.status === 'revoked') {
                const reason = `Fleet node '${authenticatedNodeId}' is revoked and cannot report telemetry.`
                return yield* this.reject(
                    auditBase,
                    'node_revoked',
                    reason,
                    () => new FleetConflict({ reason })
                )
            }
            const existing = yield* this.repository
                .findSnapshotByIdempotencyKey(organizationId, idempotencyKey)
                .pipe(
                    Effect.mapError((cause) =>
                        this.upstream(cause, 'check idempotency')
                    )
                )
            if (existing !== null) {
                if (
                    existing.payloadHash !== payloadHash ||
                    existing.nodeId !== authenticatedNodeId
                ) {
                    const reason =
                        'This ingest idempotency key was already used for a different payload.'
                    return yield* this.reject(
                        auditBase,
                        'idempotency_conflict',
                        reason,
                        () => new FleetConflict({ reason })
                    )
                }
                yield* this.writeLedger({
                    ...auditBase,
                    outcome: 'duplicate',
                    refusalCode: null,
                    reason: null,
                    snapshotId: existing.id,
                })
                return receiptFor(existing, true)
            }
            const receivedAt = new Date(nowMs)
            const staleAfter = new Date(
                Math.min(collectedAt.getTime(), receivedAt.getTime()) +
                    this.ttlMs
            )
            const expiresAt = new Date(receivedAt.getTime() + this.retentionMs)
            const insert: NodeTelemetrySnapshotInsert = {
                organizationId,
                nodeId: authenticatedNodeId,
                agentIdentity: resolved.agentIdentity,
                source: NODE_TELEMETRY_SOURCE,
                schemaVersion: NODE_TELEMETRY_SCHEMA_VERSION,
                agentVersion: payload.agentVersion,
                collectedAt,
                receivedAt,
                staleAfter,
                expiresAt,
                payloadHash,
                payloadBytes,
                idempotencyKey,
                payload: payload,
                cpu: payload.cpu,
                memory: payload.memory,
                disks: payload.disks,
                os: payload.os,
                gpus: payload.gpus,
                networkInterfaces: payload.network,
                redactedFields: [...mergedRedacted],
            }
            const inserted = yield* this.repository
                .insertSnapshot(insert)
                .pipe(
                    Effect.mapError((cause) =>
                        this.upstream(cause, 'persist the snapshot')
                    )
                )
            if (inserted === null) {
                const raced = yield* this.repository
                    .findSnapshotByIdempotencyKey(
                        organizationId,
                        idempotencyKey
                    )
                    .pipe(
                        Effect.mapError((cause) =>
                            this.upstream(cause, 'read the persisted snapshot')
                        )
                    )
                if (
                    raced !== null &&
                    raced.payloadHash === payloadHash &&
                    raced.nodeId === authenticatedNodeId
                ) {
                    yield* this.writeLedger({
                        ...auditBase,
                        outcome: 'duplicate',
                        refusalCode: null,
                        reason: null,
                        snapshotId: raced.id,
                    })
                    return receiptFor(raced, true)
                }
                const reason =
                    'The telemetry snapshot collided with an existing snapshot.'
                return yield* this.reject(
                    auditBase,
                    'idempotency_conflict',
                    reason,
                    () => new FleetConflict({ reason })
                )
            }
            yield* this.writeLedger({
                ...auditBase,
                outcome: 'accepted',
                refusalCode: null,
                reason: null,
                snapshotId: inserted.id,
            })
            return receiptFor(inserted, false)
        })
    }

    read(
        organizationId: string,
        nodeId: string
    ): ReturnType<NodeTelemetryServiceShape['read']> {
        const nowMs = this.now().getTime()
        return Effect.gen({ self: this }, function* () {
            const parsedId = nodeTelemetryNodeIdParamsSchema.safeParse({
                nodeId,
            })
            if (!parsedId.success) {
                return yield* new FleetInvalid({
                    reason: 'A node id between 1 and 200 characters is required.',
                })
            }
            const normalizedNodeId = parsedId.data.nodeId
            const node = yield* this.repository
                .findNodeByNodeId(normalizedNodeId)
                .pipe(
                    Effect.mapError((cause) =>
                        this.upstream(cause, 'look up the node')
                    )
                )
            if (node === null) {
                return yield* new FleetNotFound({
                    reason: `No fleet node matches '${normalizedNodeId}'.`,
                })
            }
            const row = yield* this.repository
                .findLatestSnapshot(organizationId, normalizedNodeId)
                .pipe(
                    Effect.mapError((cause) =>
                        this.upstream(cause, 'read the latest snapshot')
                    )
                )
            if (row === null) {
                const outside = yield* this.repository
                    .existsSnapshotOutsideOrganization(
                        organizationId,
                        normalizedNodeId
                    )
                    .pipe(
                        Effect.mapError((cause) =>
                            this.upstream(cause, 'scope the snapshot read')
                        )
                    )
                if (outside) {
                    return yield* new FleetNotFound({
                        reason: `Node telemetry for '${normalizedNodeId}' is not available in this organization.`,
                    })
                }
                return unknownRead(
                    normalizedNodeId,
                    'No hardware telemetry snapshot has been received from the node agent yet.'
                )
            }
            const view = snapshotView(row)
            const freshness = freshnessForSnapshot(
                {
                    collectedAt: row.collectedAt,
                    receivedAt: row.receivedAt,
                    staleAfter: row.staleAfter,
                    expiresAt: row.expiresAt,
                },
                nowMs,
                this.ttlMs
            )
            if (freshness.freshness === 'unknown') {
                return unknownRead(
                    normalizedNodeId,
                    freshness.staleReason ??
                        'The latest telemetry snapshot is not valid.'
                )
            }
            return {
                nodeId: normalizedNodeId,
                availability: freshness.availability,
                freshness: freshness.freshness,
                staleReason: freshness.staleReason,
                observedAt: view.collectedAt,
                receivedAt: view.receivedAt,
                staleAfter: view.staleAfter,
                expiresAt: view.expiresAt,
                sourceAgent: {
                    identity: view.agentIdentity,
                    version: view.agentVersion,
                    source: NODE_TELEMETRY_SOURCE,
                },
                snapshot: view,
                redactedFields: view.redactedFields,
            }
        })
    }

    snapshots(
        organizationId: string,
        nodeId: string,
        limit = 20
    ): ReturnType<NodeTelemetryServiceShape['snapshots']> {
        const nowMs = this.now().getTime()
        return Effect.gen({ self: this }, function* () {
            const parsedId = nodeTelemetryNodeIdParamsSchema.safeParse({
                nodeId,
            })
            if (!parsedId.success) {
                return yield* new FleetInvalid({
                    reason: 'A node id between 1 and 200 characters is required.',
                })
            }
            if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
                return yield* new FleetInvalid({
                    reason: 'The snapshot limit must be an integer between 1 and 50.',
                })
            }
            const normalizedNodeId = parsedId.data.nodeId
            const node = yield* this.repository
                .findNodeByNodeId(normalizedNodeId)
                .pipe(
                    Effect.mapError((cause) =>
                        this.upstream(cause, 'look up the node')
                    )
                )
            if (node === null) {
                return yield* new FleetNotFound({
                    reason: `No fleet node matches '${normalizedNodeId}'.`,
                })
            }
            const rows = yield* this.repository
                .listSnapshots(organizationId, normalizedNodeId, limit)
                .pipe(
                    Effect.mapError((cause) =>
                        this.upstream(cause, 'list snapshots')
                    )
                )
            if (rows.length === 0) {
                const outside = yield* this.repository
                    .existsSnapshotOutsideOrganization(
                        organizationId,
                        normalizedNodeId
                    )
                    .pipe(
                        Effect.mapError((cause) =>
                            this.upstream(cause, 'scope the snapshot read')
                        )
                    )
                if (outside) {
                    return yield* new FleetNotFound({
                        reason: `Node telemetry for '${normalizedNodeId}' is not available in this organization.`,
                    })
                }
            }
            const items = rows.map((row) => {
                const snapshot = snapshotView(row)
                const freshness = freshnessForSnapshot(
                    {
                        collectedAt: row.collectedAt,
                        receivedAt: row.receivedAt,
                        staleAfter: row.staleAfter,
                        expiresAt: row.expiresAt,
                    },
                    nowMs,
                    this.ttlMs
                )
                return {
                    ...snapshot,
                    freshness: freshness.freshness,
                    staleReason: freshness.staleReason,
                }
            })
            return {
                nodeId: normalizedNodeId,
                availability: items.length > 0 ? 'inventory' : 'unknown',
                items,
                generatedAt: new Date(nowMs).toISOString(),
            }
        })
    }
}

/** Readable canonical JSON helper kept exported for specs. */
export { canonicalJson }
