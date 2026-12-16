import {
    deploymentRetryPolicySchema,
    type DeploymentRetryPolicy,
    type DeploymentRetryPolicyUpdateInput,
} from '@deployer/contracts-entities'

import {
    DEPLOYMENT_RETRY_POLICIES,
    resolveDeploymentRetryPolicyFrom,
} from './deployment-queue-policy'

export type DeploymentRetryPolicyRecord = {
    readonly policy: DeploymentRetryPolicy
    readonly revision: number
    readonly updatedAt: string
    readonly updatedBy: string | null
}

export type DeploymentRetryPolicyUpdateOutcome =
    | { readonly ok: true; readonly record: DeploymentRetryPolicyRecord }
    | {
          readonly ok: false
          readonly reason: 'not_found'
      }
    | {
          readonly ok: false
          readonly reason: 'conflict'
          readonly current: DeploymentRetryPolicyRecord
      }

export type DeploymentRetryPolicyStoreShape = {
    readonly list: () => Promise<DeploymentRetryPolicyRecord[]>
    readonly update: (
        id: string,
        policy: DeploymentRetryPolicy,
        expectedRevision: number,
        updatedBy: string | null
    ) => Promise<DeploymentRetryPolicyUpdateOutcome>
}

/** The built-in catalogue with revision 1, used when a store has no rows yet. */
export function defaultDeploymentRetryPolicyRecords(): DeploymentRetryPolicyRecord[] {
    return DEPLOYMENT_RETRY_POLICIES.map((policy) => ({
        policy: { ...policy, revision: 1 },
        revision: 1,
        updatedAt: new Date(0).toISOString(),
        updatedBy: null,
    }))
}

/**
 * The runtime's retry-policy service: the persisted catalogue, selection for a
 * job type, and the version-guarded write. The queue repository binds the live
 * Drizzle store; specs bind an in-memory one.
 */
export class DeploymentRetryPolicyService {
    constructor(private readonly store: DeploymentRetryPolicyStoreShape) {}

    async list(): Promise<DeploymentRetryPolicyRecord[]> {
        const rows = await this.store.list()
        return rows.length === 0 ? defaultDeploymentRetryPolicyRecords() : rows
    }

    async resolveForJob(
        jobType: string | undefined
    ): Promise<DeploymentRetryPolicy> {
        const rows = await this.list()
        return resolveDeploymentRetryPolicyFrom(
            rows.map((row) => row.policy),
            jobType
        )
    }

    async update(
        id: string,
        input: DeploymentRetryPolicyUpdateInput,
        updatedBy: string | null
    ): Promise<DeploymentRetryPolicyUpdateOutcome> {
        const { expectedRevision, ...rest } = input
        const policy = deploymentRetryPolicySchema.parse({
            ...rest,
            id,
            metadata: rest.metadata ?? null,
        })
        const outcome = await this.store.update(
            id,
            policy,
            expectedRevision,
            updatedBy
        )
        if (outcome.ok) {
            return {
                ok: true,
                record: {
                    ...outcome.record,
                    policy: {
                        ...outcome.record.policy,
                        revision: outcome.record.revision,
                    },
                },
            }
        }
        return outcome
    }
}
