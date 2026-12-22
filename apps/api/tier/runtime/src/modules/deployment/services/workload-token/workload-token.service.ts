import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    WorkloadCredentialNotFoundError,
    WorkloadCredentialStoreError,
    WorkloadCredentialSyncError,
} from './workload-token.errors'
import {
    AdminNodeAgentWorkloadCredentialGateway,
    type WorkloadCredentialGateway,
} from './workload-token.gateway'
import {
    WorkloadTokenRepository,
    type IssuedWorkloadCredentialRecord,
    type RevokedWorkloadCredentialRecord,
    type WorkloadCredentialRepositoryShape,
} from './workload-token.repository'
import {
    buildWorkloadToken,
    DEFAULT_WORKLOAD_TOKEN_SCOPES,
    isWorkloadTokenEnvironmentId,
    type WorkloadTokenScope,
    WorkloadTokenIdentityError,
    WorkloadTokenMintError,
} from './workload-token'
import {
    MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS,
    type WorkloadCredentialProjection,
    type WorkloadCredentialSyncSnapshot,
} from './workload-token.policy'

export type IssueWorkloadCredentialInput = {
    readonly deploymentId: string
    readonly serviceId: string
    readonly projectId: string | null
    readonly environment: string
    readonly environmentId?: string | null
    readonly createdBy?: string | null
    readonly overlapMs?: number
}

export type IssuedWorkloadCredential = {
    readonly token: string
    /** Persisted projection (hash + metadata, never the token plaintext). */
    readonly credential: WorkloadCredentialProjection
    readonly snapshot: WorkloadCredentialSyncSnapshot
}

export type RevokeWorkloadCredentialInput = {
    readonly credentialId: string
}

export type RevokedWorkloadCredential = {
    readonly credential: WorkloadCredentialProjection
    readonly snapshot: WorkloadCredentialSyncSnapshot
}

export type WorkloadTokenServiceShape = {
    issueForDeployment(
        input: IssueWorkloadCredentialInput
    ): Promise<IssuedWorkloadCredential>
    revokeCredential(
        input: RevokeWorkloadCredentialInput
    ): Promise<RevokedWorkloadCredential>
}

export type WorkloadTokenServiceOptions = {
    readonly host: Pick<EffectHostShape, 'run'>
    readonly repository?: WorkloadCredentialRepositoryShape
    readonly gateway?: WorkloadCredentialGateway
    readonly now?: () => number
    readonly newCredentialId?: () => string
    readonly overlapMs?: number
}

function safeReason(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) return error.message
    return 'the node agent is unavailable'
}

/**
 * Credential lifecycle: mint, rotate (retiring prior active credentials for
 * the same workload with a bounded overlap), persist transactionally in
 * Postgres, then push the hash-only projection snapshot to the local node
 * agent over its ADMIN socket. Revocation persists and syncs immediately.
 */
export class WorkloadTokenService implements WorkloadTokenServiceShape {
    private readonly host: Pick<EffectHostShape, 'run'>
    private readonly repository: WorkloadCredentialRepositoryShape
    private readonly gateway: WorkloadCredentialGateway
    private readonly now: () => number
    private readonly newCredentialId: () => string
    private readonly overlapMs: number

    constructor(options: WorkloadTokenServiceOptions) {
        this.host = options.host
        this.repository = options.repository ?? new WorkloadTokenRepository()
        this.gateway =
            options.gateway ?? new AdminNodeAgentWorkloadCredentialGateway()
        this.now = options.now ?? (() => Date.now())
        this.newCredentialId = options.newCredentialId ?? (() => randomUUID())
        this.overlapMs = Math.min(
            options.overlapMs ?? MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS,
            MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
        )
    }

    async issueForDeployment(
        input: IssueWorkloadCredentialInput
    ): Promise<IssuedWorkloadCredential> {
        if (input.projectId === null || input.projectId.trim().length === 0) {
            throw new WorkloadCredentialStoreError({
                operation: 'resolveProject',
                reason: 'the deployment has no project',
            })
        }
        const projectId = input.projectId
        const environment = input.environment ?? ''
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
        const nowMs = this.now()
        const credentialId = this.newCredentialId()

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

        const nodeId = await this.resolveNodeId()
        let issued: IssuedWorkloadCredentialRecord
        try {
            issued = await this.host.run(
                this.repository.issue({
                    credentialId,
                    projectId,
                    serviceId: input.serviceId,
                    deploymentId: input.deploymentId,
                    environment,
                    workloadId,
                    nodeId,
                    nowMs,
                    overlapMs: this.overlapMs,
                    createdBy: input.createdBy ?? null,
                    mint: (mintInput: {
                        readonly generation: number
                        readonly organizationId: string
                        readonly scopes?: readonly WorkloadTokenScope[]
                    }) =>
                        buildWorkloadToken(
                            secret,
                            {
                                credentialId,
                                generation: mintInput.generation,
                                organizationId: mintInput.organizationId,
                                projectId,
                                environment,
                                environmentId,
                                serviceId: input.serviceId,
                                workloadId,
                                deploymentId: input.deploymentId,
                                nodeId,
                                scopes:
                                    mintInput.scopes ??
                                    DEFAULT_WORKLOAD_TOKEN_SCOPES,
                            },
                            Math.floor(nowMs / 1_000)
                        ),
                })
            )
        } catch (error) {
            if (error instanceof WorkloadCredentialStoreError) throw error
            throw new WorkloadCredentialStoreError({
                operation: 'issue',
                reason: safeReason(error),
            })
        }

        await this.pushSnapshot(issued.snapshot)
        return {
            token: issued.token,
            credential: issued.credential,
            snapshot: issued.snapshot,
        }
    }

    async revokeCredential(
        input: RevokeWorkloadCredentialInput
    ): Promise<RevokedWorkloadCredential> {
        let persisted: RevokedWorkloadCredentialRecord
        try {
            persisted = await this.host.run(
                this.repository.revoke({
                    credentialId: input.credentialId,
                    nowMs: this.now(),
                })
            )
        } catch (error) {
            if (
                error instanceof WorkloadCredentialStoreError ||
                error instanceof WorkloadCredentialNotFoundError
            ) {
                throw error
            }
            throw new WorkloadCredentialStoreError({
                operation: 'revoke',
                reason: safeReason(error),
            })
        }
        await this.pushSnapshot(persisted.snapshot)
        return {
            credential: persisted.credential,
            snapshot: persisted.snapshot,
        }
    }

    private async resolveNodeId(): Promise<string> {
        try {
            return await this.gateway.resolveNodeId()
        } catch (error) {
            if (error instanceof WorkloadCredentialSyncError) throw error
            throw new WorkloadCredentialSyncError({
                reason: `could not resolve node identity: ${safeReason(error)}`,
            })
        }
    }

    private async pushSnapshot(
        snapshot: WorkloadCredentialSyncSnapshot
    ): Promise<void> {
        try {
            await this.gateway.sync(snapshot)
        } catch (error) {
            if (error instanceof WorkloadCredentialSyncError) throw error
            throw new WorkloadCredentialSyncError({
                reason: safeReason(error),
            })
        }
    }
}

/** Default service used by the deployment workflow when none is injected. */
export function createDeploymentWorkloadTokenService(
    host: Pick<EffectHostShape, 'run'>
): WorkloadTokenServiceShape {
    return new WorkloadTokenService({ host })
}
