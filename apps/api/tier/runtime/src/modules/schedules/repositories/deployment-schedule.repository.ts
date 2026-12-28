import { desc, inArray, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    deploymentScheduleStates,
    type DeploymentScheduleOutcome,
} from '@deployer/schema/global/runtime/deployment-schedule-state'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

/** One service whose saved provider config says "deploy on a schedule". */
export type DueDeploymentSchedule = {
    readonly serviceId: string
    readonly projectId: string
    readonly createdAt: Date
    readonly providerConfig: Record<string, unknown> | null
    /** The cursor the last decision left behind; null until the first decision. */
    readonly lastSlot: string | null
    readonly lastRunAt: Date | null
    readonly nextRunAt: Date | null
}

export type DeploymentScheduleState = {
    readonly serviceId: string
    readonly lastSlot: string | null
    readonly lastRunAt: Date | null
    readonly lastDeploymentId: string | null
    readonly lastOutcome: DeploymentScheduleOutcome | null
    readonly lastReason: string | null
    readonly nextRunAt: Date | null
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type DeploymentScheduleOutcomeInput = {
    readonly serviceId: string
    /** The occurrence this outcome belongs to: `slotOf(dueAt)` or `slotOf(skippedAt)`. */
    readonly slot: string
    /** When the clock acted; becomes `last_run_at` and therefore the next anchor. */
    readonly ranAt: Date
    readonly deploymentId?: string | null
    readonly outcome: DeploymentScheduleOutcome
    readonly reason?: string | null
    /** The next occurrence the clock intends to act on; null when none is computable. */
    readonly nextRunAt: Date | null
}

export type DeploymentScheduleRepositoryRequirements = DatabasePort

const toState = (
    row: typeof deploymentScheduleStates.$inferSelect
): DeploymentScheduleState => ({
    serviceId: row.serviceId,
    lastSlot: row.lastSlot,
    lastRunAt: row.lastRunAt,
    lastDeploymentId: row.lastDeploymentId,
    lastOutcome: row.lastOutcome ?? null,
    lastReason: row.lastReason,
    nextRunAt: row.nextRunAt,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

export type DeploymentScheduleRepositoryShape = {
    /**
     * Every active service whose saved policy is schedule mode.
     *
     * The rows are CANDIDATES, not a due list: `provider_config` can change the cadence
     * without touching the state row, so the pure planner re-derives the occurrence from
     * `last_run_at ?? created_at` on every cycle. `now` bounds the scan to services that
     * exist, and orders the work oldest-first so a backlog drains deterministically.
     */
    readonly dueSchedules: (
        now: Date
    ) => Effect.Effect<
        DueDeploymentSchedule[],
        StorageFailure,
        DeploymentScheduleRepositoryRequirements
    >
    /** Upsert the one cursor row for a service; `row_version` moves on every write. */
    readonly recordOutcome: (
        input: DeploymentScheduleOutcomeInput
    ) => Effect.Effect<
        DeploymentScheduleState,
        StorageFailure,
        DeploymentScheduleRepositoryRequirements
    >
    /** Recent cursors, newest decision first, for diagnostics and tests. */
    readonly listStates: (
        limit: number
    ) => Effect.Effect<
        DeploymentScheduleState[],
        StorageFailure,
        DeploymentScheduleRepositoryRequirements
    >
}

export class DeploymentScheduleRepositoryImpl implements DeploymentScheduleRepositoryShape {
    constructor(private readonly peer?: PeerReads) {}

    private use<A, E>(
        run: (db: GlobalDatabase) => Effect.Effect<A, E>
    ): Effect.Effect<
        A,
        StorageFailure,
        DeploymentScheduleRepositoryRequirements
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, run)
        })
    }

    dueSchedules(
        now: Date
    ): ReturnType<DeploymentScheduleRepositoryShape['dueSchedules']> {
        const peerReads = this.peer
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceRefs({ activeOnly: true, limit: 500 })
            )
            const scheduled = services.filter((service) => {
                if (!service.isActive) return false
                if (service.createdAt.getTime() > now.getTime()) return false
                const config = service.providerConfig
                return config !== null && config.releaseMode === 'schedule'
            })
            if (scheduled.length === 0) return []
            const states = yield* this.use((db) =>
                db
                    .select({
                        serviceId: deploymentScheduleStates.serviceId,
                        lastSlot: deploymentScheduleStates.lastSlot,
                        lastRunAt: deploymentScheduleStates.lastRunAt,
                        nextRunAt: deploymentScheduleStates.nextRunAt,
                    })
                    .from(deploymentScheduleStates)
                    .where(
                        inArray(
                            deploymentScheduleStates.serviceId,
                            scheduled.map((service) => service.id)
                        )
                    )
            )
            const stateByService = new Map(
                states.map((state) => [state.serviceId, state])
            )
            return scheduled
                .map((service) => {
                    const state = stateByService.get(service.id)
                    return {
                        serviceId: service.id,
                        projectId: service.projectId,
                        createdAt: service.createdAt,
                        providerConfig: service.providerConfig ?? null,
                        lastSlot: state?.lastSlot ?? null,
                        lastRunAt: state?.lastRunAt ?? null,
                        nextRunAt: state?.nextRunAt ?? null,
                    }
                })
                .sort((left, right) => {
                    const leftAt = (
                        left.nextRunAt ?? left.createdAt
                    ).getTime()
                    const rightAt = (
                        right.nextRunAt ?? right.createdAt
                    ).getTime()
                    if (leftAt !== rightAt) return leftAt - rightAt
                    if (left.serviceId === right.serviceId) return 0
                    return left.serviceId < right.serviceId ? -1 : 1
                })
        })
    }

    recordOutcome(
        input: DeploymentScheduleOutcomeInput
    ): ReturnType<DeploymentScheduleRepositoryShape['recordOutcome']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(deploymentScheduleStates)
                    .values({
                        serviceId: input.serviceId,
                        lastSlot: input.slot,
                        lastRunAt: input.ranAt,
                        lastDeploymentId: input.deploymentId ?? null,
                        lastOutcome: input.outcome,
                        lastReason: input.reason ?? null,
                        nextRunAt: input.nextRunAt,
                    })
                    .onConflictDoUpdate({
                        target: deploymentScheduleStates.serviceId,
                        set: {
                            lastSlot: input.slot,
                            lastRunAt: input.ranAt,
                            lastDeploymentId: input.deploymentId ?? null,
                            lastOutcome: input.outcome,
                            lastReason: input.reason ?? null,
                            nextRunAt: input.nextRunAt,
                            rowVersion: sql`${deploymentScheduleStates.rowVersion} + 1`,
                            updatedAt: new Date(),
                        },
                    })
                    .returning()
                if (row === undefined) {
                    return yield* new StorageFailure({
                        cause: new Error(
                            'deployment schedule state wrote no row'
                        ),
                    })
                }
                return toState(row)
            })
        )
    }

    listStates(
        limit: number
    ): ReturnType<DeploymentScheduleRepositoryShape['listStates']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(deploymentScheduleStates)
                    .orderBy(desc(deploymentScheduleStates.updatedAt))
                    .limit(limit)
                return rows.map(toState)
            })
        )
    }
}

export class DeploymentScheduleRepository extends Context.Service<
    DeploymentScheduleRepository,
    DeploymentScheduleRepositoryShape
>()('runtime/DeploymentScheduleRepository') {
    static readonly live = DeploymentScheduleRepositoryImpl
}
