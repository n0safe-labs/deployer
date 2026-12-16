import { createHash } from 'node:crypto'

import type { UnixAuditDecision, UnixAuditEntry } from '@deployer/effect-unix'

/** Version prefix hashed into every audit event, so a field-order change is an explicit migration. */
export const RUNTIME_AUDIT_HASH_VERSION = 'runtime-audit/v1'

/** Version prefix hashed into every checkpoint digest. */
export const RUNTIME_AUDIT_CHECKPOINT_HASH_VERSION =
    'runtime-audit-checkpoint/v1'

/** The previous-hash of the first event. */
export const RUNTIME_AUDIT_GENESIS_HASH = '0'.repeat(64)

/**
 * The safe fields of one runtime audit event (no seq/prev/hash yet).
 *
 * Deliberately only identifiers, request metadata and safe codes: no token,
 * authorization header, raw header map, body, query string, error message or
 * secret can be represented here.
 */
export type RuntimeAuditEventInput = {
    readonly occurredAt: number
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly nodeId: string
    readonly action: string
    readonly procedure: string
    readonly method: string
    readonly pathname: string
    readonly scope: string | null
    readonly decision: UnixAuditDecision
    readonly status: number | null
    readonly errorCode: string | null
    readonly targetHash: string
    readonly requestId: string
    readonly traceparent?: string | null
}

export type RuntimeAuditEvent = RuntimeAuditEventInput & {
    readonly traceparent: string | null
    readonly seq: number
    readonly prevHash: string
    readonly hash: string
}

export type RuntimeAuditCheckpoint = {
    readonly id: number
    readonly headSeq: number
    readonly headHash: string
    readonly digest: string
    readonly createdAt: number
}

export type RuntimeAuditBrokenReason =
    | 'seq-gap'
    | 'prev-link'
    | 'hash-mismatch'
    | 'checkpoint-digest'
    | 'checkpoint-head'
    | 'checkpoint-order'
    | 'anchor-missing'
    | 'anchor-mismatch'

export type RuntimeAuditRetentionPolicyLimits = {
    readonly maxAgeMs?: number | null
    readonly maxEvents?: number | null
    readonly maxBytes?: number | null
}

export type RuntimeAuditRetentionRequest = RuntimeAuditRetentionPolicyLimits & {
    readonly now: number
    readonly dryRun?: boolean
}

export type RuntimeAuditRetentionStats = {
    readonly eventCount: number
    readonly bytes: number
    readonly oldestSeq: number | null
    readonly newestSeq: number | null
    readonly oldestOccurredAt: number | null
    readonly newestOccurredAt: number | null
    readonly checkpointCount: number
    readonly prunedCount: number
}

export type RuntimeAuditRetentionReason =
    'chain_invalid' | 'no_anchored_checkpoint' | 'nothing_to_prune'

export type RuntimeAuditRetentionApplyResult = {
    readonly ok: boolean
    readonly pruned: number
    readonly prunedThroughSeq: number | null
    readonly retained: number
    readonly reason?: RuntimeAuditRetentionReason
}

export type RuntimeAuditExportDocument = {
    readonly jsonl: string
    readonly contentHash: string
    readonly eventCount: number
    readonly firstSeq: number | null
    readonly lastSeq: number | null
}

export type RuntimeAuditVerification = {
    readonly ok: boolean
    readonly checked: number
    readonly headSeq: number
    readonly headHash: string
    readonly firstBroken?: {
        readonly seq: number
        readonly reason: RuntimeAuditBrokenReason
    }
}

function normalizeTraceparent(value: string | null | undefined): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length === 0 ? null : trimmed
}

/** Explicit allow-listed projection: drops any extra property a caller passed at runtime. */
export function runtimeAuditEventFields(
    input: RuntimeAuditEventInput
): RuntimeAuditEventInput {
    return {
        occurredAt: input.occurredAt,
        workloadId: input.workloadId,
        serviceId: input.serviceId,
        deploymentId: input.deploymentId,
        projectId: input.projectId,
        environment: input.environment,
        nodeId: input.nodeId,
        action: input.action,
        procedure: input.procedure,
        method: input.method,
        pathname: input.pathname,
        scope: input.scope,
        decision: input.decision,
        status: input.status,
        errorCode: input.errorCode,
        targetHash: input.targetHash,
        requestId: input.requestId,
        traceparent: normalizeTraceparent(input.traceparent),
    }
}

/** Maps the transport's immutable audit entry to the node-local event input. */
export function runtimeAuditEventInput(
    entry: UnixAuditEntry,
    traceparent: string | null = null
): RuntimeAuditEventInput {
    return runtimeAuditEventFields({
        occurredAt: entry.occurredAt,
        workloadId: entry.workloadId,
        serviceId: entry.serviceId,
        deploymentId: entry.deploymentId,
        projectId: entry.projectId,
        environment: entry.environment,
        nodeId: entry.nodeId,
        action: entry.action,
        procedure: entry.procedure,
        method: entry.method,
        pathname: entry.pathname,
        scope: entry.scope,
        decision: entry.decision,
        status: entry.status,
        errorCode: entry.errorCode,
        targetHash: entry.targetHash,
        requestId: entry.requestId,
        traceparent,
    })
}

const sha256 = (value: string): string =>
    createHash('sha256').update(value, 'utf8').digest('hex')

/**
 * Canonical event hash: SHA-256 lowercase hex over a versioned positional
 * JSON array. `hash` itself is excluded; `prevHash` and `seq` are included so
 * editing, reordering or dropping a row breaks the chain.
 */
export function runtimeAuditEventHash(
    event: RuntimeAuditEventInput & {
        readonly seq: number
        readonly prevHash: string
    }
): string {
    const fields: unknown[] = [
        RUNTIME_AUDIT_HASH_VERSION,
        event.seq,
        event.occurredAt,
        event.workloadId,
        event.serviceId,
        event.deploymentId,
        event.projectId,
        event.environment,
        event.nodeId,
        event.action,
        event.procedure,
        event.method,
        event.pathname,
        event.scope,
        event.decision,
        event.status,
        event.errorCode,
        event.targetHash,
        event.requestId,
        event.prevHash,
    ]
    // Null/absent traceparent keeps the legacy v1 positional hash unchanged;
    // a non-null traceparent is appended so tampering with or removing it
    // changes the computed hash.
    const traceparent = normalizeTraceparent(event.traceparent)
    if (traceparent !== null) fields.push(traceparent)
    return sha256(JSON.stringify(fields))
}

/** The digest a checkpoint commits to: the head sequence and head hash. */
export function runtimeAuditCheckpointDigest(input: {
    readonly headSeq: number
    readonly headHash: string
}): string {
    return sha256(
        JSON.stringify([
            RUNTIME_AUDIT_CHECKPOINT_HASH_VERSION,
            input.headSeq,
            input.headHash,
        ])
    )
}

/**
 * Walks the ordered event chain and every checkpoint, reporting the first
 * break. An unpruned chain starts at seq 1 on the genesis hash. A chain whose
 * prefix was pruned by retention starts after an anchor checkpoint: the first
 * retained event must follow the latest checkpoint before it (`seq = headSeq + 1`,
 * `prevHash = headHash`), and every checkpoint digest/order must hold. Every
 * retained checkpoint whose head still exists must match that event's hash.
 */
export function verifyRuntimeAudit(
    events: readonly RuntimeAuditEvent[],
    checkpoints: readonly RuntimeAuditCheckpoint[] = []
): RuntimeAuditVerification {
    const ordered = [...events].sort((left, right) => left.seq - right.seq)
    const sortedCheckpoints = [...checkpoints].sort(
        (left, right) => left.id - right.id
    )
    const bySeq = new Map<number, RuntimeAuditEvent>()
    for (const event of ordered) bySeq.set(event.seq, event)

    let firstBroken:
        | { readonly seq: number; readonly reason: RuntimeAuditBrokenReason }
        | undefined
    let checked = 0
    let headSeq = ordered.at(-1)?.seq ?? 0
    let headHash = ordered.at(-1)?.hash ?? RUNTIME_AUDIT_GENESIS_HASH

    const first = ordered[0]
    const hasPrunedSnapshot =
        ordered.length === 0 &&
        sortedCheckpoints.some((checkpoint) => checkpoint.headSeq > 0)
    const legacyStart =
        ordered.length > 0
            ? first?.seq === 1 && first.prevHash === RUNTIME_AUDIT_GENESIS_HASH
            : !hasPrunedSnapshot

    const validateStructure = (): void => {
        let lastCheckpointSeq = 0
        for (const checkpoint of sortedCheckpoints) {
            if (
                runtimeAuditCheckpointDigest(checkpoint) !== checkpoint.digest
            ) {
                firstBroken = {
                    seq: checkpoint.headSeq,
                    reason: 'checkpoint-digest',
                }
                return
            }
            if (checkpoint.headSeq < lastCheckpointSeq) {
                firstBroken = {
                    seq: checkpoint.headSeq,
                    reason: 'checkpoint-order',
                }
                return
            }
            lastCheckpointSeq = checkpoint.headSeq
            if (
                checkpoint.headSeq === 0 &&
                checkpoint.headHash !== RUNTIME_AUDIT_GENESIS_HASH
            ) {
                firstBroken = { seq: 0, reason: 'checkpoint-head' }
                return
            }
        }
    }

    if (legacyStart) {
        let expectedSeq = 1
        let expectedPrev = RUNTIME_AUDIT_GENESIS_HASH
        for (const event of ordered) {
            if (firstBroken !== undefined) break
            checked += 1
            if (event.seq !== expectedSeq) {
                firstBroken = { seq: event.seq, reason: 'seq-gap' }
            } else if (event.prevHash !== expectedPrev) {
                firstBroken = { seq: event.seq, reason: 'prev-link' }
            } else if (runtimeAuditEventHash(event) !== event.hash) {
                firstBroken = { seq: event.seq, reason: 'hash-mismatch' }
            } else {
                expectedSeq = event.seq + 1
                expectedPrev = event.hash
            }
        }
        if (firstBroken === undefined) {
            validateStructure()
        }
        if (firstBroken === undefined) {
            for (const checkpoint of sortedCheckpoints) {
                if (checkpoint.headSeq === 0) continue
                const event = bySeq.get(checkpoint.headSeq)
                if (event?.hash !== checkpoint.headHash) {
                    firstBroken = {
                        seq: checkpoint.headSeq,
                        reason: 'checkpoint-head',
                    }
                    break
                }
            }
        }
    } else {
        validateStructure()
        if (firstBroken === undefined && ordered.length === 0) {
            // Every event was pruned up to the newest checkpoint. Structural
            // validation above already proved its digest and ordering; the
            // newest checkpoint is the retained head.
            const latest = sortedCheckpoints.at(-1)
            if (latest !== undefined) {
                headSeq = latest.headSeq
                headHash = latest.headHash
            }
        }
        if (firstBroken === undefined && first !== undefined) {
            const firstSeq = first.seq
            for (const checkpoint of sortedCheckpoints) {
                if (checkpoint.headSeq === 0) continue
                const event = bySeq.get(checkpoint.headSeq)
                if (event !== undefined) {
                    if (event.hash !== checkpoint.headHash) {
                        firstBroken = {
                            seq: checkpoint.headSeq,
                            reason: 'checkpoint-head',
                        }
                        break
                    }
                } else if (checkpoint.headSeq >= firstSeq) {
                    firstBroken = {
                        seq: checkpoint.headSeq,
                        reason: 'checkpoint-head',
                    }
                    break
                }
            }
            if (firstBroken === undefined) {
                const anchor = sortedCheckpoints
                    .filter((checkpoint) => checkpoint.headSeq < firstSeq)
                    .at(-1)
                if (anchor === undefined) {
                    firstBroken = { seq: firstSeq, reason: 'anchor-missing' }
                } else if (
                    sortedCheckpoints.some(
                        (checkpoint) =>
                            checkpoint.headSeq === anchor.headSeq &&
                            checkpoint.headSeq > 0 &&
                            checkpoint.headHash !== anchor.headHash
                    )
                ) {
                    firstBroken = {
                        seq: anchor.headSeq,
                        reason: 'checkpoint-head',
                    }
                } else if (anchor.headSeq !== firstSeq - 1) {
                    firstBroken = { seq: firstSeq, reason: 'seq-gap' }
                } else if (anchor.headHash !== first.prevHash) {
                    firstBroken = { seq: firstSeq, reason: 'anchor-mismatch' }
                }
            }
            if (firstBroken === undefined) {
                let expectedSeq = first.seq
                let expectedPrev = first.prevHash
                for (const event of ordered) {
                    if (firstBroken !== undefined) break
                    checked += 1
                    if (event.seq !== expectedSeq) {
                        firstBroken = { seq: event.seq, reason: 'seq-gap' }
                    } else if (event.prevHash !== expectedPrev) {
                        firstBroken = { seq: event.seq, reason: 'prev-link' }
                    } else if (runtimeAuditEventHash(event) !== event.hash) {
                        firstBroken = {
                            seq: event.seq,
                            reason: 'hash-mismatch',
                        }
                    } else {
                        expectedSeq = event.seq + 1
                        expectedPrev = event.hash
                    }
                }
            }
        }
    }

    return {
        ok: firstBroken === undefined,
        checked,
        headSeq,
        headHash,
        ...(firstBroken === undefined ? {} : { firstBroken }),
    }
}

/** Canonical export field order, independent of how the row was materialised. */
export function runtimeAuditEventRecord(
    event: RuntimeAuditEvent
): RuntimeAuditEvent {
    return {
        seq: event.seq,
        occurredAt: event.occurredAt,
        workloadId: event.workloadId,
        serviceId: event.serviceId,
        deploymentId: event.deploymentId,
        projectId: event.projectId,
        environment: event.environment,
        nodeId: event.nodeId,
        action: event.action,
        procedure: event.procedure,
        method: event.method,
        pathname: event.pathname,
        scope: event.scope,
        decision: event.decision,
        status: event.status,
        errorCode: event.errorCode,
        targetHash: event.targetHash,
        requestId: event.requestId,
        traceparent: event.traceparent,
        prevHash: event.prevHash,
        hash: event.hash,
    }
}

/** JSONL export ordered by seq; one event per line, no trailing newline. */
export function runtimeAuditEventsToJsonl(
    events: readonly RuntimeAuditEvent[]
): string {
    return [...events]
        .sort((left, right) => left.seq - right.seq)
        .map((event) => JSON.stringify(runtimeAuditEventRecord(event)))
        .join('\n')
}

/** Size of one event's exported JSONL line, in UTF-8 bytes. */
export function runtimeAuditEventBytes(event: RuntimeAuditEvent): number {
    return Buffer.byteLength(
        JSON.stringify(runtimeAuditEventRecord(event)),
        'utf8'
    )
}

/** Ordered JSONL export with the SHA-256 hex content hash over its UTF-8 bytes. */
export function runtimeAuditEventsToExport(
    events: readonly RuntimeAuditEvent[]
): RuntimeAuditExportDocument {
    const ordered = [...events].sort((left, right) => left.seq - right.seq)
    const jsonl = runtimeAuditEventsToJsonl(ordered)
    return {
        jsonl,
        contentHash: sha256(jsonl),
        eventCount: ordered.length,
        firstSeq: ordered[0]?.seq ?? null,
        lastSeq: ordered.at(-1)?.seq ?? null,
    }
}
