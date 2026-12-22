import { Context, Effect, Option, Result } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type {
    WorkloadCredentialSyncInput,
    WorkloadCredentialSyncOutput,
} from '@deployer/node-agent-contracts/node/workload-credentials'

import {
    AgentStore,
    type AgentStoreError,
    type StoredWorkloadCredential,
} from '../../../local/agent-store/agent-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

/** The sync snapshot names another node (or another node's credential). */
export class WorkloadCredentialSyncRefused extends domainError(
    'WorkloadCredentialSyncRefused',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type WorkloadCredentialSyncShape = {
    readonly sync: (
        input: WorkloadCredentialSyncInput
    ) => Effect.Effect<
        WorkloadCredentialSyncOutput,
        WorkloadCredentialSyncRefused | AgentStoreError,
        AgentStore | NodeIdentity
    >
}

export class WorkloadCredentialSync extends Context.Service<
    WorkloadCredentialSync,
    WorkloadCredentialSyncShape
>()('node-agent/WorkloadCredentialSync') {
    static readonly live = class WorkloadCredentialSyncImpl implements WorkloadCredentialSyncShape {
        sync(
            input: WorkloadCredentialSyncInput
        ): ReturnType<WorkloadCredentialSyncShape['sync']> {
            return Effect.gen(function* () {
                const identity = yield* NodeIdentity
                const store = yield* AgentStore
                const nodeState = yield* Effect.serviceOption(NodeState)
                let platformNodeId: string | null = null
                if (Option.isSome(nodeState)) {
                    const stateResult = yield* Effect.result(
                        nodeState.value.state()
                    )
                    if (Result.isSuccess(stateResult)) {
                        const configured = stateResult.success.config?.nodeId
                        if (
                            typeof configured === 'string' &&
                            configured.length > 0
                        ) {
                            platformNodeId = configured
                        }
                    }
                }
                const localNodeIds = new Set<string>([
                    identity.nodeId,
                    ...(platformNodeId === null ? [] : [platformNodeId]),
                ])
                if (!localNodeIds.has(input.nodeId)) {
                    return yield* Effect.fail(
                        new WorkloadCredentialSyncRefused({
                            reason: 'The credential snapshot is bound to a different node',
                        })
                    )
                }
                if (
                    input.credentials.some(
                        (credential) => credential.nodeId !== input.nodeId
                    )
                ) {
                    return yield* Effect.fail(
                        new WorkloadCredentialSyncRefused({
                            reason: 'A credential in the snapshot is bound to a different node',
                        })
                    )
                }
                const credentials: readonly StoredWorkloadCredential[] =
                    input.credentials.map((credential) => ({
                        credentialId: credential.credentialId,
                        tokenHash: credential.tokenHash,
                        organizationId: credential.organizationId,
                        projectId: credential.projectId,
                        workloadId: credential.workloadId,
                        serviceId: credential.serviceId,
                        deploymentId: credential.deploymentId,
                        environment: credential.environment,
                        nodeId: credential.nodeId,
                        scopes: [...credential.scopes],
                        status: credential.status,
                        generation: credential.generation,
                        issuedAt: credential.issuedAt,
                        expiresAt: credential.expiresAt,
                        rotatedFrom: credential.rotatedFrom,
                        overlapExpiresAt: credential.overlapExpiresAt,
                        revokedAt: credential.revokedAt,
                    }))
                yield* store.replaceWorkloadCredentials(
                    credentials,
                    input.syncedAt
                )
                return {
                    nodeId: input.nodeId,
                    syncedAt: input.syncedAt,
                    synced: credentials.length,
                }
            })
        }
    }
}
