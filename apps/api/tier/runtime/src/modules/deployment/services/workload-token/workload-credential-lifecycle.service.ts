import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    WorkloadCredentialLifecycleConflictError,
    WorkloadCredentialLifecycleNotFoundError,
    WorkloadCredentialTargetError,
} from './workload-credential-lifecycle.errors'
import {
    MultiNodeWorkloadCredentialGateway,
    type MultiNodeWorkloadCredentialGatewayShape,
} from './workload-credential-lifecycle.gateway'
import {
    buildNodeCredentialSnapshot,
    normalizeTargetNodeIds,
    type WorkloadCredentialLifecycleProjection,
} from './workload-credential-lifecycle.policy'
import {
    WorkloadCredentialLifecycleRepository,
    type IssuedLifecycleCredentialRecord,
    type RevokedLifecycleCredentialRecord,
    type RotatedLifecycleCredentialRecord,
    type WorkloadCredentialLifecycleRepositoryShape,
} from './workload-credential-lifecycle.repository'
import {
    buildWorkloadToken,
    DEFAULT_WORKLOAD_TOKEN_SCOPES,
    isWorkloadTokenEnvironmentId,
    WorkloadTokenIdentityError,
    WorkloadTokenMintError,
} from './workload-token'
import {
    WorkloadCredentialStoreError,
    WorkloadCredentialSyncError,
} from './workload-token.errors'
import {
    MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS,
    type WorkloadCredentialSyncSnapshot,
} from './workload-token.policy'

export type IssueLifecycleWorkloadCredentialInput = {
    readonly deploymentId: string
    readonly serviceId: string
    readonly projectId: string | null
    readonly environment: string
    readonly environmentId?: string | null
    readonly createdBy?: string | null
    readonly actor?: string | null
    readonly overlapMs?: number
    readonly rotationReason?: string | null
    readonly auditRequestId?: string | null
    readonly targetNodeIds?: readonly string[]
    readonly placementNodeIds?: readonly string[]
}

export type IssuedLifecycleWorkloadCredential = {
    readonly token: string
    readonly credential: WorkloadCredentialLifecycleProjection
    readonly snapshot: WorkloadCredentialSyncSnapshot
    readonly snapshots: readonly WorkloadCredentialSyncSnapshot[]
}

export type RenewLifecycleWorkloadCredentialInput = {
    readonly credentialId: string
    readonly actor?: string | null
    readonly reason?: string | null
    readonly auditRequestId?: string | null
    readonly overlapMs?: number
    readonly targetNodeIds?: readonly string[]
}

export type RenewedLifecycleWorkloadCredential = {
    readonly token: string
    readonly credential: WorkloadCredentialLifecycleProjection
    readonly priorCredential: WorkloadCredentialLifecycleProjection
    readonly snapshots: readonly WorkloadCredentialSyncSnapshot[]
}

export type RevokeLifecycleWorkloadCredentialInput = {
    readonly credentialId: string
    readonly actor?: string | null
    readonly reason?: string | null
    readonly auditRequestId?: string | null
}

export type RevokedLifecycleWorkloadCredential = {
    readonly credential: WorkloadCredentialLifecycleProjection
    readonly snapshots: readonly WorkloadCredentialSyncSnapshot[]
}

export type WorkloadCredentialLifecycleServiceShape = {
    issueForDeployment(
        input: IssueLifecycleWorkloadCredentialInput
    ): Promise<IssuedLifecycleWorkloadCredential>
    renewCredential(
        input: RenewLifecycleWorkloadCredentialInput
    ): Promise<RenewedLifecycleWorkloadCredential>
    revokeCredential(
        input: RevokeLifecycleWorkloadCredentialInput
    ): Promise<RevokedLifecycleWorkloadCredential>
}

export type WorkloadCredentialLifecycleServiceOptions = {
    readonly host: Pick<EffectHostShape, 'run'>
    readonly repository?: WorkloadCredentialLifecycleRepositoryShape
    readonly gateway?: MultiNodeWorkloadCredentialGatewayShape
    readonly now?: () => number
    readonly newCredentialId?: () => string
    readonly overlapMs?: number
}

function errorReason(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) return error.message
    if (
        typeof error === 'object' &&
        error !== null &&
        'reason' in error &&
        typeof error.reason === 'string' &&
        error.reason.length > 0
    ) {
        return error.reason
    }
    return 'the node agent is unavailable'
}

/**
 * Multi-node workload credential lifecycle service.
 *
 * - Resolves an explicit sorted target node set (explicit input, placement,
 *   or local single-node fallback) and refuses empty/unknown targets typed.
 * - Mints tokens whose claims carry `nodes` (sorted target set) plus the
 *   primary `node` for compatibility.
 * - Persists hash + metadata, retires prior active rows with a <=72h overlap
 *   on renewal/rotation, then pushes one node-local projection snapshot to
 *   each target's admin socket.
 * - Any sync failure is persisted as a `workload_credential_node_syncs`
 *   failed row plus a `workload_credential_events` `sync_failed` event, and
 *   the operation fails with a typed `WorkloadCredentialSyncError` naming the
 *   node and admin socket.
 */
export class WorkloadCredentialLifecycleService implements WorkloadCredentialLifecycleServiceShape {
    private readonly host: Pick<EffectHostShape, 'run'>
    private readonly repository: WorkloadCredentialLifecycleRepositoryShape
    private readonly gateway: MultiNodeWorkloadCredentialGatewayShape
    private readonly now: () => number
    private readonly newCredentialId: () => string
    private readonly overlapMs: number

    constructor(options: WorkloadCredentialLifecycleServiceOptions) {
        this.host = options.host
        this.repository =
            options.repository ?? new WorkloadCredentialLifecycleRepository()
        this.gateway =
            options.gateway ?? new MultiNodeWorkloadCredentialGateway()
        this.now = options.now ?? (() => Date.now())
        this.newCredentialId = options.newCredentialId ?? (() => randomUUID())
        this.overlapMs = Math.min(
            options.overlapMs ?? MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS,
            MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
        )
    }

    async issueForDeployment(
        input: IssueLifecycleWorkloadCredentialInput
    ): Promise<IssuedLifecycleWorkloadCredential> {
        if (input.projectId === null || input.projectId.trim().length === 0) {
            throw new WorkloadCredentialStoreError({
                operation: 'resolveProject',
                reason: 'the deployment has no project',
            })
        }
        const projectId = input.projectId
        const environment = input.environment
        const environmentId = input.environmentId ?? null
        if (environmentId === null || environmentId.trim().length === 0) {
            throw new WorkloadTokenIdentityError(
                'Cannot mint a workload runtime token: the deployment has no environment id. ' +
                    'Refusing to start a workload without its scoped runtime identity.'
            )
        }
        if (!isWorkloadTokenEnvironmentId(environmentId)) {
            throw new WorkloadTokenIdentityError(
                'Cannot mint a workload runtime token: the deployment environment id is not a valid UUID. ' +
                    'Refusing to start a workload without its scoped runtime identity.'
            )
        }
        const workloadId = `${input.serviceId}:${environment}`
        const targetNodeIds = await this.resolveTargets({
            deploymentId: input.deploymentId,
            explicitTargetNodeIds: input.targetNodeIds,
            placementNodeIds: input.placementNodeIds,
        })
        const nowMs = this.now()
        const credentialId = this.newCredentialId()
        const secret = await this.loadPlatformSecret()

        let issued: IssuedLifecycleCredentialRecord
        try {
            issued = await this.host.run(
                this.repository.issue({
                    credentialId,
                    projectId,
                    serviceId: input.serviceId,
                    deploymentId: input.deploymentId,
                    environment,
                    environmentId,
                    workloadId,
                    targetNodeIds,
                    nowMs,
                    overlapMs: input.overlapMs ?? this.overlapMs,
                    createdBy: input.actor ?? input.createdBy ?? null,
                    rotationReason: input.rotationReason ?? null,
                    auditRequestId: input.auditRequestId ?? null,
                    mint: ({ generation, organizationId, scopes }) =>
                        buildWorkloadToken(
                            secret,
                            {
                                credentialId,
                                generation,
                                organizationId,
                                projectId,
                                environment,
                                environmentId,
                                serviceId: input.serviceId,
                                workloadId,
                                deploymentId: input.deploymentId,
                                nodeId: targetNodeIds[0] ?? '',
                                nodeIds: targetNodeIds,
                                scopes: scopes ?? DEFAULT_WORKLOAD_TOKEN_SCOPES,
                            },
                            Math.floor(nowMs / 1_000)
                        ),
                })
            )
        } catch (error) {
            if (
                error instanceof WorkloadCredentialStoreError ||
                error instanceof WorkloadCredentialTargetError ||
                error instanceof WorkloadCredentialSyncError
            ) {
                throw error
            }
            throw new WorkloadCredentialStoreError({
                operation: 'issue',
                reason: errorReason(error),
            })
        }

        await this.recordEvent({
            credentialId: issued.credential.credentialId,
            organizationId: issued.credential.organizationId,
            projectId: issued.credential.projectId,
            deploymentId: issued.credential.deploymentId,
            serviceId: issued.credential.serviceId,
            eventType: issued.priorCredential === null ? 'issued' : 'rotated',
            actor: input.actor ?? input.createdBy ?? null,
            reason: input.rotationReason ?? null,
            generation: issued.credential.generation,
            metadata: {
                targetNodeIds,
                rotatedFrom: issued.credential.rotatedFrom,
            },
            auditRequestId: input.auditRequestId ?? null,
            occurredAt: nowMs,
        })

        const snapshots = await this.syncTargets(
            issued.credential,
            issued.credentials,
            targetNodeIds,
            {
                actor: input.actor ?? input.createdBy ?? null,
                reason: input.rotationReason ?? null,
                auditRequestId: input.auditRequestId ?? null,
                nowMs: this.now(),
            }
        )
        const primary =
            snapshots[0] ??
            buildNodeCredentialSnapshot(
                issued.credentials,
                issued.credential.nodeId,
                nowMs
            )
        return {
            token: issued.token,
            credential: issued.credential,
            snapshot: primary,
            snapshots,
        }
    }

    async renewCredential(
        input: RenewLifecycleWorkloadCredentialInput
    ): Promise<RenewedLifecycleWorkloadCredential> {
        const current = await this.host.run(
            this.repository.findById(input.credentialId)
        )
        if (current === null) {
            throw new WorkloadCredentialLifecycleNotFoundError({
                credentialId: input.credentialId,
            })
        }
        if (current.status === 'revoked') {
            throw new WorkloadCredentialLifecycleConflictError({
                credentialId: input.credentialId,
                reason: 'the credential is revoked',
            })
        }
        const targetNodeIds = await this.resolveTargets({
            explicitTargetNodeIds: input.targetNodeIds ?? current.targetNodeIds,
        })
        const environmentId = current.environmentId
        if (
            environmentId === null ||
            !isWorkloadTokenEnvironmentId(environmentId)
        ) {
            throw new WorkloadTokenIdentityError(
                'Cannot renew a workload runtime token: the credential has no valid environment id.'
            )
        }
        const nowMs = this.now()
        const newCredentialId = this.newCredentialId()
        const secret = await this.loadPlatformSecret()

        let rotated: RotatedLifecycleCredentialRecord
        try {
            rotated = await this.host.run(
                this.repository.rotate({
                    sourceCredentialId: current.credentialId,
                    newCredentialId,
                    nowMs,
                    overlapMs: input.overlapMs ?? this.overlapMs,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                    auditRequestId: input.auditRequestId ?? null,
                    targetNodeIds,
                    mint: ({
                        generation,
                        organizationId,
                        credential,
                        scopes,
                    }) =>
                        buildWorkloadToken(
                            secret,
                            {
                                credentialId: newCredentialId,
                                generation,
                                organizationId,
                                projectId: credential.projectId,
                                environment: credential.environment,
                                environmentId,
                                serviceId: credential.serviceId,
                                workloadId: credential.workloadId,
                                deploymentId: credential.deploymentId,
                                nodeId: targetNodeIds[0] ?? credential.nodeId,
                                nodeIds: targetNodeIds,
                                scopes: scopes ?? DEFAULT_WORKLOAD_TOKEN_SCOPES,
                            },
                            Math.floor(nowMs / 1_000)
                        ),
                })
            )
        } catch (error) {
            if (
                error instanceof WorkloadCredentialStoreError ||
                error instanceof WorkloadCredentialLifecycleNotFoundError ||
                error instanceof WorkloadCredentialLifecycleConflictError ||
                error instanceof WorkloadCredentialTargetError ||
                error instanceof WorkloadCredentialSyncError
            ) {
                throw error
            }
            throw new WorkloadCredentialStoreError({
                operation: 'rotate',
                reason: errorReason(error),
            })
        }

        await this.recordEvent({
            credentialId: rotated.credential.credentialId,
            organizationId: rotated.credential.organizationId,
            projectId: rotated.credential.projectId,
            deploymentId: rotated.credential.deploymentId,
            serviceId: rotated.credential.serviceId,
            eventType: 'renewed',
            actor: input.actor ?? null,
            reason: input.reason ?? null,
            generation: rotated.credential.generation,
            metadata: {
                priorCredentialId: rotated.priorCredential.credentialId,
                targetNodeIds,
            },
            auditRequestId: input.auditRequestId ?? null,
            occurredAt: nowMs,
        })

        const snapshots = await this.syncTargets(
            rotated.credential,
            rotated.credentials,
            targetNodeIds,
            {
                actor: input.actor ?? null,
                reason: input.reason ?? null,
                auditRequestId: input.auditRequestId ?? null,
                nowMs: this.now(),
            }
        )
        return {
            token: rotated.token,
            credential: rotated.credential,
            priorCredential: rotated.priorCredential,
            snapshots,
        }
    }

    async revokeCredential(
        input: RevokeLifecycleWorkloadCredentialInput
    ): Promise<RevokedLifecycleWorkloadCredential> {
        const nowMs = this.now()
        let revoked: RevokedLifecycleCredentialRecord
        try {
            revoked = await this.host.run(
                this.repository.revoke({
                    credentialId: input.credentialId,
                    nowMs,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                    auditRequestId: input.auditRequestId ?? null,
                })
            )
        } catch (error) {
            if (
                error instanceof WorkloadCredentialStoreError ||
                error instanceof WorkloadCredentialLifecycleNotFoundError
            ) {
                throw error
            }
            throw new WorkloadCredentialStoreError({
                operation: 'revoke',
                reason: errorReason(error),
            })
        }

        await this.recordEvent({
            credentialId: revoked.credential.credentialId,
            organizationId: revoked.credential.organizationId,
            projectId: revoked.credential.projectId,
            deploymentId: revoked.credential.deploymentId,
            serviceId: revoked.credential.serviceId,
            eventType: 'revoked',
            actor: input.actor ?? null,
            reason: input.reason ?? null,
            generation: revoked.credential.generation,
            metadata: {
                targetNodeIds: revoked.credential.targetNodeIds,
            },
            auditRequestId: input.auditRequestId ?? null,
            occurredAt: nowMs,
        })

        const snapshots = await this.syncTargets(
            revoked.credential,
            revoked.credentials,
            revoked.credential.targetNodeIds,
            {
                actor: input.actor ?? null,
                reason: input.reason ?? null,
                auditRequestId: input.auditRequestId ?? null,
                nowMs: this.now(),
            }
        )
        return { credential: revoked.credential, snapshots }
    }

    private async resolveTargets(input: {
        readonly deploymentId?: string
        readonly explicitTargetNodeIds?: readonly string[]
        readonly placementNodeIds?: readonly string[]
    }): Promise<readonly string[]> {
        let resolved: readonly string[]
        try {
            resolved = await this.gateway.resolveTargetNodeIds({
                ...(input.deploymentId === undefined
                    ? {}
                    : { deploymentId: input.deploymentId }),
                ...(input.explicitTargetNodeIds === undefined
                    ? {}
                    : { explicitTargetNodeIds: input.explicitTargetNodeIds }),
                ...(input.placementNodeIds === undefined
                    ? {}
                    : { placementNodeIds: input.placementNodeIds }),
            })
        } catch (error) {
            if (
                error instanceof WorkloadCredentialSyncError ||
                error instanceof WorkloadCredentialTargetError
            ) {
                throw error
            }
            throw new WorkloadCredentialSyncError({
                reason: `could not resolve target nodes: ${errorReason(error)}`,
            })
        }
        const normalized = normalizeTargetNodeIds(resolved)
        if (normalized.length === 0) {
            throw new WorkloadCredentialTargetError({
                reason: 'no target nodes were resolved for the workload credential',
            })
        }
        return normalized
    }

    private async loadPlatformSecret(): Promise<string> {
        let secret: string | null
        try {
            secret = await this.host.run(
                Effect.gen(function* () {
                    const secrets = yield* PlatformSecret
                    return yield* secrets.get()
                })
            )
        } catch {
            throw new WorkloadTokenMintError()
        }
        if (secret === null || secret.length === 0) {
            throw new WorkloadTokenMintError()
        }
        return secret
    }

    private async syncTargets(
        credential: WorkloadCredentialLifecycleProjection,
        credentials: readonly WorkloadCredentialLifecycleProjection[],
        targetNodeIds: readonly string[],
        context: {
            readonly actor: string | null
            readonly reason: string | null
            readonly auditRequestId: string | null
            readonly nowMs: number
        }
    ): Promise<readonly WorkloadCredentialSyncSnapshot[]> {
        const snapshots: WorkloadCredentialSyncSnapshot[] = []
        let firstFailure: WorkloadCredentialSyncError | null = null
        for (const nodeId of normalizeTargetNodeIds(targetNodeIds)) {
            const snapshot = buildNodeCredentialSnapshot(
                credentials,
                nodeId,
                context.nowMs
            )
            snapshots.push(snapshot)
            try {
                await this.gateway.syncNode(nodeId, snapshot)
                await this.recordSync(
                    credential,
                    nodeId,
                    'synced',
                    null,
                    context.nowMs
                )
                await this.recordEvent({
                    credentialId: credential.credentialId,
                    organizationId: credential.organizationId,
                    projectId: credential.projectId,
                    deploymentId: credential.deploymentId,
                    serviceId: credential.serviceId,
                    nodeId,
                    eventType: 'synced',
                    actor: context.actor,
                    reason: context.reason,
                    generation: credential.generation,
                    metadata: { targetNodeId: nodeId },
                    auditRequestId: context.auditRequestId,
                    occurredAt: context.nowMs,
                })
            } catch (error) {
                const reason = errorReason(error)
                await this.recordSync(
                    credential,
                    nodeId,
                    'failed',
                    reason,
                    context.nowMs
                )
                await this.recordEvent({
                    credentialId: credential.credentialId,
                    organizationId: credential.organizationId,
                    projectId: credential.projectId,
                    deploymentId: credential.deploymentId,
                    serviceId: credential.serviceId,
                    nodeId,
                    eventType: 'sync_failed',
                    actor: context.actor,
                    reason,
                    generation: credential.generation,
                    metadata: { targetNodeId: nodeId, error: reason },
                    auditRequestId: context.auditRequestId,
                    occurredAt: context.nowMs,
                })
                firstFailure ??= error instanceof WorkloadCredentialSyncError
                            ? new WorkloadCredentialSyncError({
                                  reason: error.reason.includes(
                                      `node ${nodeId}`
                                  )
                                      ? error.reason
                                      : `node ${nodeId}: ${error.reason}`,
                              })
                            : new WorkloadCredentialSyncError({
                                  reason: `node ${nodeId}: ${reason}`,
                              });
            }
        }
        if (firstFailure !== null) throw firstFailure
        return snapshots
    }

    private async recordSync(
        credential: WorkloadCredentialLifecycleProjection,
        nodeId: string,
        status: 'synced' | 'failed',
        error: string | null,
        nowMs: number
    ): Promise<void> {
        try {
            await this.host.run(
                this.repository.recordNodeSync({
                    credentialId: credential.credentialId,
                    organizationId: credential.organizationId,
                    nodeId,
                    targetNodeId: nodeId,
                    status,
                    generation: credential.generation,
                    syncedAt: status === 'synced' ? nowMs : null,
                    error,
                    nowMs,
                })
            )
        } catch {
            // Sync state persistence must not hide the original sync failure;
            // the caller still receives the typed error above.
        }
    }

    private async recordEvent(input: {
        readonly credentialId: string
        readonly organizationId: string
        readonly projectId: string | null
        readonly deploymentId: string | null
        readonly serviceId: string | null
        readonly nodeId?: string | null
        readonly eventType:
            | 'issued'
            | 'rotated'
            | 'renewed'
            | 'revoked'
            | 'synced'
            | 'sync_failed'
        readonly actor: string | null
        readonly reason: string | null
        readonly generation: number
        readonly metadata: Record<string, unknown> | null
        readonly auditRequestId: string | null
        readonly occurredAt: number
    }): Promise<void> {
        try {
            await this.host.run(
                this.repository.recordEvent({
                    ...input,
                    nodeId: input.nodeId ?? null,
                })
            )
        } catch {
            // Audit ledger failures are surfaced through sync/store failures;
            // never turn a successful lifecycle write into a failed deployment
            // because a secondary ledger append failed.
        }
    }
}

export type CreateDeploymentWorkloadCredentialLifecycleServiceOptions = {
    /** Injectable multi-node admin-socket gateway; default resolves local node identity. */
    readonly gateway?: MultiNodeWorkloadCredentialGatewayShape
    /** Resolve deployment placement/selector node ids when no explicit target is passed. */
    readonly resolvePlacement?: (
        deploymentId: string
    ) => Promise<readonly string[] | null | undefined>
}

export function createDeploymentWorkloadCredentialLifecycleService(
    host: Pick<EffectHostShape, 'run'>,
    options: CreateDeploymentWorkloadCredentialLifecycleServiceOptions = {}
): WorkloadCredentialLifecycleServiceShape {
    const gateway =
        options.gateway ??
        (options.resolvePlacement === undefined
            ? undefined
            : new MultiNodeWorkloadCredentialGateway({
                  resolvePlacement: options.resolvePlacement,
              }))
    return new WorkloadCredentialLifecycleService({
        host,
        ...(gateway === undefined ? {} : { gateway }),
    })
}
