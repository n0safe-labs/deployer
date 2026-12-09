import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { workloadEgressEnforcements } from '@deployer/nest-schema/global/runtime/egress-enforcement'

import {
    storage,
    type DatabasePort,
    type StorageFailure,
} from '../database/storage'

export type WorkloadEgressEnforcementState =
    | 'pending'
    | 'enforced'
    | 'failed'
    | 'unavailable'

export type WorkloadEgressEnforcementMode = 'platform' | 'static' | 'none'

export type WorkloadEgressEnforcementScope = 'tasks' | 'boundary' | 'none'

export type WorkloadEgressEnforcementRow =
    typeof workloadEgressEnforcements.$inferSelect

/** One final state the runtime observed from its node agent. */
export type WorkloadEgressEnforcementInput = {
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly nodeId: string
    readonly chain: string
    readonly mode: WorkloadEgressEnforcementMode
    readonly state: WorkloadEgressEnforcementState
    readonly scope: WorkloadEgressEnforcementScope
    readonly selector: Record<string, unknown> | null
    readonly detail: string | null
    readonly appliedAt: Date | null
}

export type WorkloadEgressEnforcementRepositoryShape = {
    /** Upsert the current state for (chain, node): a retry updates the row instead of piling up. */
    readonly record: (
        input: WorkloadEgressEnforcementInput
    ) => Effect.Effect<void, StorageFailure>
    /** Every node's last state for one chain; useful when a service spans nodes. */
    readonly listByChain: (
        chain: string
    ) => Effect.Effect<WorkloadEgressEnforcementRow[], StorageFailure>
}

/**
 * The data-access layer for `workload_egress_enforcements`.
 *
 * The connection is a constructor argument (the Effect port, not the Nest service that owns it),
 * so a write reads the CURRENT pool: the global database is a placeholder at boot.
 */
export class WorkloadEgressEnforcementRepository extends Context.Service<
    WorkloadEgressEnforcementRepository,
    WorkloadEgressEnforcementRepositoryShape
>()('shared/WorkloadEgressEnforcementRepository') {
    static readonly live = class WorkloadEgressEnforcementRepositoryImpl implements WorkloadEgressEnforcementRepositoryShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >
        ) {}

        record(
            input: WorkloadEgressEnforcementInput
        ): ReturnType<WorkloadEgressEnforcementRepositoryShape['record']> {
            const values = {
                deploymentId: input.deploymentId,
                serviceId: input.serviceId,
                projectId: input.projectId,
                nodeId: input.nodeId,
                chain: input.chain,
                mode: input.mode,
                state: input.state,
                scope: input.scope,
                selector: input.selector,
                detail: input.detail,
                appliedAt: input.appliedAt,
                updatedAt: new Date(),
            }
            return storage(this.database, (db) =>
                db
                    .insert(workloadEgressEnforcements)
                    .values(values)
                    .onConflictDoUpdate({
                        target: [
                            workloadEgressEnforcements.chain,
                            workloadEgressEnforcements.nodeId,
                        ],
                        set: values,
                    })
            ).pipe(Effect.asVoid)
        }

        listByChain(
            chain: string
        ): ReturnType<
            WorkloadEgressEnforcementRepositoryShape['listByChain']
        > {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(workloadEgressEnforcements)
                    .where(eq(workloadEgressEnforcements.chain, chain))
            )
        }
    }
}
