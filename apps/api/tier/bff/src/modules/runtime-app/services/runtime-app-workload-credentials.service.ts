import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    RuntimeAppWorkloadCredential,
    RuntimeAppWorkloadCredentialEvent,
    RuntimeAppWorkloadCredentialInspect,
    RuntimeAppWorkloadCredentialList,
    RuntimeAppWorkloadCredentialListQuery,
    RuntimeAppWorkloadCredentialMutationResult,
    RuntimeAppWorkloadCredentialNodeSync,
    RuntimeAppWorkloadCredentialRevokeInput,
    RuntimeAppWorkloadCredentialRotateInput,
} from '@deployer/bff-contracts/modules/runtime-app/workload-credentials'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppWorkloadCredentialsRepository,
    type RuntimeAppWorkloadCredentialEventRecord,
    type RuntimeAppWorkloadCredentialNodeSyncRecord,
    type RuntimeAppWorkloadCredentialRecord,
    type RuntimeAppWorkloadCredentialsRepositoryShape,
} from '../repositories/runtime-app-workload-credentials.repository'
import {
    RuntimeAppWorkloadCredentialInvalidError,
    RuntimeAppWorkloadCredentialNotFoundError,
    RuntimeAppWorkloadCredentialSyncError,
    RuntimeAppWorkloadCredentialUnavailableError,
} from '../runtime-app-workload-credentials.errors'

import {
    buildBffWorkloadToken,
    hashBffWorkloadToken,
} from './runtime-app-workload-credential-token'
import {
    RuntimeAppWorkloadCredentialNodeGateway,
    type RuntimeAppWorkloadCredentialNodeGatewayShape,
    type RuntimeAppWorkloadCredentialSnapshot,
} from './runtime-app-workload-credentials.gateway'

export type RuntimeAppWorkloadCredentialsAuditEvent = {
    readonly actorUserId: string
    readonly organizationId: string
    readonly action:
        | 'runtimeAppWorkloadCredential.rotate'
        | 'runtimeAppWorkloadCredential.revoke'
    readonly credentialId: string
    readonly nodeIds: readonly string[]
    readonly reason: string | null
    readonly requestId: string | null
}

export type RuntimeAppWorkloadCredentialsServiceOptions = {
    readonly now?: () => number
    readonly newCredentialId?: () => string
    readonly overlapMs?: number
    /** Optional platform audit sink; the credential event ledger is always written. */
    readonly recordPlatformAudit?: (
        event: RuntimeAppWorkloadCredentialsAuditEvent
    ) => void | Promise<void>
}

export type RuntimeAppWorkloadCredentialsServiceShape = {
    readonly list: (
        query: RuntimeAppWorkloadCredentialListQuery
    ) => Effect.Effect<
        RuntimeAppWorkloadCredentialList,
        unknown,
        | RuntimeAppWorkloadCredentialsRepository
        | RuntimeAppWorkloadCredentialNodeGateway
        | DatabasePort
        | PlatformSecret
    >
    readonly inspect: (
        credentialId: string
    ) => Effect.Effect<
        RuntimeAppWorkloadCredentialInspect,
        unknown,
        | RuntimeAppWorkloadCredentialsRepository
        | RuntimeAppWorkloadCredentialNodeGateway
        | DatabasePort
        | PlatformSecret
    >
    readonly rotate: (
        actorUserId: string,
        credentialId: string,
        input: RuntimeAppWorkloadCredentialRotateInput
    ) => Effect.Effect<
        RuntimeAppWorkloadCredentialMutationResult,
        unknown,
        | RuntimeAppWorkloadCredentialsRepository
        | RuntimeAppWorkloadCredentialNodeGateway
        | DatabasePort
        | PlatformSecret
    >
    readonly revoke: (
        actorUserId: string,
        credentialId: string,
        input: RuntimeAppWorkloadCredentialRevokeInput
    ) => Effect.Effect<
        RuntimeAppWorkloadCredentialMutationResult,
        unknown,
        | RuntimeAppWorkloadCredentialsRepository
        | RuntimeAppWorkloadCredentialNodeGateway
        | DatabasePort
        | PlatformSecret
    >
}

const MAX_OVERLAP_MS = 72 * 60 * 60 * 1_000

const iso = (value: number | null): string | null =>
    value === null ? null : new Date(value).toISOString()

export function toWorkloadCredentialView(
    record: RuntimeAppWorkloadCredentialRecord
): RuntimeAppWorkloadCredential {
    return {
        credentialId: record.credentialId,
        organizationId: record.organizationId,
        projectId: record.projectId,
        workloadId: record.workloadId,
        serviceId: record.serviceId,
        deploymentId: record.deploymentId,
        environment: record.environment,
        nodeId: record.nodeId,
        targetNodeIds: [...record.targetNodeIds],
        scopes: [...record.scopes],
        status: record.status,
        generation: record.generation,
        tokenHashPrefix: record.tokenHash.slice(0, 12),
        issuedAt: new Date(record.issuedAt).toISOString(),
        expiresAt: new Date(record.expiresAt).toISOString(),
        rotatedFrom: record.rotatedFrom,
        overlapExpiresAt: iso(record.overlapExpiresAt),
        revokedAt: iso(record.revokedAt),
        renewedAt: iso(record.renewedAt),
        rotationReason: record.rotationReason,
        revokedBy: record.revokedBy,
        revokeReason: record.revokeReason,
        auditRequestId: record.auditRequestId,
    }
}

const toEventView = (
    record: RuntimeAppWorkloadCredentialEventRecord
): RuntimeAppWorkloadCredentialEvent => ({
    id: record.id,
    credentialId: record.credentialId,
    organizationId: record.organizationId,
    nodeId: record.nodeId,
    eventType: record.eventType,
    actor: record.actor,
    reason: record.reason,
    generation: record.generation,
    metadata: record.metadata,
    auditRequestId: record.auditRequestId,
    occurredAt: new Date(record.occurredAt).toISOString(),
})

const toSyncView = (
    record: RuntimeAppWorkloadCredentialNodeSyncRecord
): RuntimeAppWorkloadCredentialNodeSync => ({
    id: record.id,
    credentialId: record.credentialId,
    organizationId: record.organizationId,
    nodeId: record.nodeId,
    targetNodeId: record.targetNodeId,
    status: record.status,
    generation: record.generation,
    syncedAt: iso(record.syncedAt),
    error: record.error,
    attempt: record.attempt,
    createdAt: new Date(record.createdAt).toISOString(),
    updatedAt: new Date(record.updatedAt).toISOString(),
})

function buildNodeSnapshot(
    credentials: readonly RuntimeAppWorkloadCredentialRecord[],
    nodeId: string,
    syncedAt: number
): RuntimeAppWorkloadCredentialSnapshot {
    return {
        nodeId,
        syncedAt,
        credentials: credentials
            .filter((credential) => credential.targetNodeIds.includes(nodeId))
            .map((credential) => ({
                credentialId: credential.credentialId,
                tokenHash: credential.tokenHash,
                organizationId: credential.organizationId,
                projectId: credential.projectId,
                workloadId: credential.workloadId,
                serviceId: credential.serviceId,
                deploymentId: credential.deploymentId,
                environment: credential.environment,
                nodeId,
                scopes: [...credential.scopes],
                status: credential.status,
                generation: credential.generation,
                issuedAt: credential.issuedAt,
                expiresAt: credential.expiresAt,
                rotatedFrom: credential.rotatedFrom,
                overlapExpiresAt: credential.overlapExpiresAt,
                revokedAt: credential.revokedAt,
            }))
            .sort(
                (left, right) =>
                    left.issuedAt - right.issuedAt ||
                    left.credentialId.localeCompare(right.credentialId)
            ),
    }
}

const normalizeTargets = (ids: readonly string[]): readonly string[] =>
    [
        ...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)),
    ].sort()

class RuntimeAppWorkloadCredentialsServiceImpl implements RuntimeAppWorkloadCredentialsServiceShape {
    constructor(
        private readonly options: RuntimeAppWorkloadCredentialsServiceOptions = {}
    ) {}

    list(
        query: RuntimeAppWorkloadCredentialListQuery
    ): ReturnType<RuntimeAppWorkloadCredentialsServiceShape['list']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppWorkloadCredentialsRepository
            const records = yield* repository.list(organizationId, query)
            return { credentials: records.map(toWorkloadCredentialView) }
        })
    }

    inspect(
        credentialId: string
    ): ReturnType<RuntimeAppWorkloadCredentialsServiceShape['inspect']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppWorkloadCredentialsRepository
            const record = yield* repository.findForOrganization(
                organizationId,
                credentialId
            )
            if (record === null) {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialNotFoundError({
                        credentialId,
                    })
                )
            }
            const events = yield* repository.listEvents(
                organizationId,
                credentialId
            )
            const nodeSyncs = yield* repository.listNodeSyncs(
                organizationId,
                credentialId
            )
            return {
                credential: toWorkloadCredentialView(record),
                events: events.map(toEventView),
                nodeSyncs: nodeSyncs.map(toSyncView),
            }
        })
    }

    rotate(
        actorUserId: string,
        credentialId: string,
        input: RuntimeAppWorkloadCredentialRotateInput
    ): ReturnType<RuntimeAppWorkloadCredentialsServiceShape['rotate']> {
        const options = this.options
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppWorkloadCredentialsRepository
            const gateway = yield* RuntimeAppWorkloadCredentialNodeGateway
            const current = yield* repository.findForOrganization(
                organizationId,
                credentialId
            )
            if (current === null) {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialNotFoundError({
                        credentialId,
                    })
                )
            }
            if (current.status === 'revoked') {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialInvalidError({
                        reason: 'A revoked workload credential cannot be rotated.',
                    })
                )
            }
            if (
                current.environmentId === null ||
                current.environmentId.length === 0
            ) {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialUnavailableError({
                        reason: `credential '${credentialId}' has no recorded environment id to re-mint its claims`,
                    })
                )
            }
            const targetNodeIds = normalizeTargets(
                input.targetNodeIds ?? current.targetNodeIds
            )
            if (targetNodeIds.length === 0) {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialInvalidError({
                        reason: 'The target node set for rotation is empty.',
                    })
                )
            }
            const credentials = yield* repository.listForWorkload(
                organizationId,
                current.workloadId
            )
            const generation =
                credentials.reduce(
                    (max, credential) => Math.max(max, credential.generation),
                    0
                ) + 1
            const secret = yield* loadPlatformSecret()
            const nowMs = options.now?.() ?? Date.now()
            const newCredentialId = options.newCredentialId?.() ?? randomUUID()
            let tokenHash: string
            try {
                const minted = buildBffWorkloadToken(
                    secret,
                    {
                        credentialId: newCredentialId,
                        generation,
                        organizationId: current.organizationId,
                        projectId: current.projectId,
                        environment: current.environment,
                        environmentId: current.environmentId,
                        serviceId: current.serviceId,
                        workloadId: current.workloadId,
                        deploymentId: current.deploymentId,
                        targetNodeIds,
                        scopes: current.scopes,
                    },
                    Math.floor(nowMs / 1_000)
                )
                tokenHash = hashBffWorkloadToken(minted.token)
            } catch (error) {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialUnavailableError({
                        reason:
                            error instanceof Error && error.message.length > 0
                                ? error.message
                                : 'the workload token could not be minted',
                    })
                )
            }
            const overlapMs = Math.min(
                input.overlapSeconds === undefined
                    ? (options.overlapMs ?? MAX_OVERLAP_MS)
                    : input.overlapSeconds * 1_000,
                MAX_OVERLAP_MS
            )
            const requestId = input.requestId ?? null
            const rotated = yield* repository.rotate({
                organizationId,
                credentialId,
                newCredentialId,
                tokenHash,
                generation,
                nowMs,
                overlapMs,
                targetNodeIds,
                actorUserId,
                reason: input.reason ?? null,
                requestId,
            })
            if (rotated === null) {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialNotFoundError({
                        credentialId,
                    })
                )
            }
            yield* recordAudit(options, {
                actorUserId,
                organizationId,
                action: 'runtimeAppWorkloadCredential.rotate',
                credentialId: newCredentialId,
                nodeIds: targetNodeIds,
                reason: input.reason ?? null,
                requestId,
            })
            yield* syncTargets({
                repository,
                gateway,
                credential: rotated.credential,
                credentials: rotated.credentials,
                targetNodeIds,
                actorUserId,
                reason: input.reason ?? null,
                requestId,
                nowMs: options.now?.() ?? Date.now(),
            })
            const nodeSyncs = yield* repository.listNodeSyncs(
                organizationId,
                newCredentialId
            )
            return {
                credential: toWorkloadCredentialView(rotated.credential),
                nodeSyncs: nodeSyncs.map(toSyncView),
            }
        })
    }

    revoke(
        actorUserId: string,
        credentialId: string,
        input: RuntimeAppWorkloadCredentialRevokeInput
    ): ReturnType<RuntimeAppWorkloadCredentialsServiceShape['revoke']> {
        const options = this.options
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* RuntimeAppWorkloadCredentialsRepository
            const gateway = yield* RuntimeAppWorkloadCredentialNodeGateway
            const current = yield* repository.findForOrganization(
                organizationId,
                credentialId
            )
            if (current === null) {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialNotFoundError({
                        credentialId,
                    })
                )
            }
            const nowMs = options.now?.() ?? Date.now()
            const requestId = input.requestId ?? null
            const revoked = yield* repository.revoke({
                organizationId,
                credentialId,
                nowMs,
                actorUserId,
                reason: input.reason,
                requestId,
            })
            if (revoked === null) {
                return yield* Effect.fail(
                    new RuntimeAppWorkloadCredentialNotFoundError({
                        credentialId,
                    })
                )
            }
            yield* recordAudit(options, {
                actorUserId,
                organizationId,
                action: 'runtimeAppWorkloadCredential.revoke',
                credentialId,
                nodeIds: revoked.credential.targetNodeIds,
                reason: input.reason,
                requestId,
            })
            yield* syncTargets({
                repository,
                gateway,
                credential: revoked.credential,
                credentials: revoked.credentials,
                targetNodeIds: revoked.credential.targetNodeIds,
                actorUserId,
                reason: input.reason,
                requestId,
                nowMs: options.now?.() ?? Date.now(),
            })
            const nodeSyncs = yield* repository.listNodeSyncs(
                organizationId,
                credentialId
            )
            return {
                credential: toWorkloadCredentialView(revoked.credential),
                nodeSyncs: nodeSyncs.map(toSyncView),
            }
        })
    }
}

const loadPlatformSecret = (): Effect.Effect<
    string,
    RuntimeAppWorkloadCredentialUnavailableError,
    PlatformSecret
> =>
    Effect.gen(function* () {
        const secrets = yield* PlatformSecret
        const secret = yield* secrets.get().pipe(
            Effect.mapError(
                () =>
                    new RuntimeAppWorkloadCredentialUnavailableError({
                        reason: 'the platform secret could not be read',
                    })
            )
        )
        if (secret === null || secret.length === 0) {
            return yield* Effect.fail(
                new RuntimeAppWorkloadCredentialUnavailableError({
                    reason: 'the platform secret is missing, so no credential token can be minted',
                })
            )
        }
        return secret
    })

const recordAudit = (
    options: RuntimeAppWorkloadCredentialsServiceOptions,
    event: RuntimeAppWorkloadCredentialsAuditEvent
): Effect.Effect<void> => {
    if (options.recordPlatformAudit === undefined) return Effect.void
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            await options.recordPlatformAudit?.(event)
            signal.throwIfAborted()
        },
        catch: () => undefined,
    }).pipe(Effect.catch(() => Effect.void))
}

const syncTargets = (input: {
    readonly repository: RuntimeAppWorkloadCredentialsRepositoryShape
    readonly gateway: RuntimeAppWorkloadCredentialNodeGatewayShape
    readonly credential: RuntimeAppWorkloadCredentialRecord
    readonly credentials: readonly RuntimeAppWorkloadCredentialRecord[]
    readonly targetNodeIds: readonly string[]
    readonly actorUserId: string
    readonly reason: string | null
    readonly requestId: string | null
    readonly nowMs: number
}): Effect.Effect<void, unknown, DatabasePort> =>
    Effect.gen(function* () {
        let firstFailure: RuntimeAppWorkloadCredentialSyncError | null = null
        for (const nodeId of normalizeTargets(input.targetNodeIds)) {
            const snapshot = buildNodeSnapshot(
                input.credentials,
                nodeId,
                input.nowMs
            )
            const attempt = yield* input.gateway
                .syncNode(nodeId, snapshot)
                .pipe(
                    Effect.match({
                        onSuccess: () => ({ ok: true as const }),
                        onFailure: (error) => ({ ok: false as const, error }),
                    })
                )
            if (attempt.ok) {
                yield* input.repository
                    .recordNodeSync({
                        credentialId: input.credential.credentialId,
                        organizationId: input.credential.organizationId,
                        nodeId,
                        targetNodeId: nodeId,
                        status: 'synced',
                        generation: input.credential.generation,
                        syncedAt: input.nowMs,
                        error: null,
                        nowMs: input.nowMs,
                    })
                    .pipe(Effect.catch(() => Effect.void))
                yield* input.repository
                    .recordEvent({
                        credentialId: input.credential.credentialId,
                        organizationId: input.credential.organizationId,
                        projectId: input.credential.projectId,
                        deploymentId: input.credential.deploymentId,
                        serviceId: input.credential.serviceId,
                        nodeId,
                        eventType: 'synced',
                        actor: input.actorUserId,
                        reason: input.reason,
                        generation: input.credential.generation,
                        metadata: { targetNodeId: nodeId },
                        auditRequestId: input.requestId,
                        occurredAt: input.nowMs,
                    })
                    .pipe(Effect.catch(() => Effect.void))
                continue
            }
            const failure = attempt.error
            const errorText = failure.message
            yield* input.repository
                .recordNodeSync({
                    credentialId: input.credential.credentialId,
                    organizationId: input.credential.organizationId,
                    nodeId,
                    targetNodeId: nodeId,
                    status: 'failed',
                    generation: input.credential.generation,
                    syncedAt: null,
                    error: errorText,
                    nowMs: input.nowMs,
                })
                .pipe(Effect.catch(() => Effect.void))
            yield* input.repository
                .recordEvent({
                    credentialId: input.credential.credentialId,
                    organizationId: input.credential.organizationId,
                    projectId: input.credential.projectId,
                    deploymentId: input.credential.deploymentId,
                    serviceId: input.credential.serviceId,
                    nodeId,
                    eventType: 'sync_failed',
                    actor: input.actorUserId,
                    reason: errorText,
                    generation: input.credential.generation,
                    metadata: {
                        targetNodeId: nodeId,
                        adminSocket: failure.adminSocket,
                    },
                    auditRequestId: input.requestId,
                    occurredAt: input.nowMs,
                })
                .pipe(Effect.catch(() => Effect.void))
            firstFailure ??= failure
        }
        if (firstFailure !== null) {
            return yield* Effect.fail(firstFailure)
        }
    })

export class RuntimeAppWorkloadCredentialsService extends Context.Service<
    RuntimeAppWorkloadCredentialsService,
    RuntimeAppWorkloadCredentialsServiceShape
>()('bff/RuntimeAppWorkloadCredentialsService') {
    static readonly live = RuntimeAppWorkloadCredentialsServiceImpl
}
