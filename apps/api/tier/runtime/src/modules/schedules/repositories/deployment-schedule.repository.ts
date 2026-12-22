import { and, asc, desc, eq, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { services } from '@deployer/schema/global/project/deployment'
import {
    deploymentScheduleStates,
    type DeploymentScheduleOutcome,
} from '@deployer/schema/global/runtime/deployment-schedule-state'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'

/** One service whose saved provider config says "deploy on a schedule". */
export type DueDeploymentSchedule = {
    readonly serviceId: string
    readonly projectId: string
    readonly createdAt: Date
    readonly providerConfig: Record<string, unknown> | null
    /** The service's lifecycle state when the query carried it; absent on legacy fakes. */
    readonly serviceState?: string | null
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

export type DeploymentScheduleRepositoryRequirements =
    RuntimeDb | RuntimeDatabasePort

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
        DbError,
        DeploymentScheduleRepositoryRequirements
    >
    /** Upsert the one cursor row for a service; `row_version` moves on every write. */
    readonly recordOutcome: (
        input: DeploymentScheduleOutcomeInput
    ) => Effect.Effect<
        DeploymentScheduleState,
        DbError,
        DeploymentScheduleRepositoryRequirements
    >
    /** Recent cursors, newest decision first, for diagnostics and tests. */
    readonly listStates: (
        limit: number
    ) => Effect.Effect<
        DeploymentScheduleState[],
        DbError,
        DeploymentScheduleRepositoryRequirements
    >
}

export class DeploymentScheduleRepositoryImpl implements DeploymentScheduleRepositoryShape {
    private use<A>(
        run: (db: GlobalDatabase) => Promise<A>
    ): Effect.Effect<A, DbError, DeploymentScheduleRepositoryRequirements> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(run)
        })
    }

    dueSchedules(
        now: Date
    ): ReturnType<DeploymentScheduleRepositoryShape['dueSchedules']> {
        return this.use(async (db) => {
            const rows = await db
                .select({
                    serviceId: services.id,
                    projectId: services.projectId,
                    createdAt: services.createdAt,
                    providerConfig: services.providerConfig,
                    serviceState: services.state,
                    lastSlot: deploymentScheduleStates.lastSlot,
                    lastRunAt: deploymentScheduleStates.lastRunAt,
                    nextRunAt: deploymentScheduleStates.nextRunAt,
                })
                .from(services)
                .leftJoin(
                    deploymentScheduleStates,
                    eq(deploymentScheduleStates.serviceId, services.id)
                )
                .where(
                    and(
                        eq(services.isActive, true),
                        eq(services.state, 'active'),
                        sql`${services.providerConfig}->>'releaseMode' = 'schedule'`,
                        lte(services.createdAt, now)
                    )
                )
                .orderBy(
                    asc(
                        sql`coalesce(${deploymentScheduleStates.nextRunAt}, ${services.createdAt})`
                    ),
                    asc(services.id)
                )
            return rows.map((row) => ({
                serviceId: row.serviceId,
                projectId: row.projectId,
                createdAt: row.createdAt,
                providerConfig: row.providerConfig ?? null,
                serviceState: row.serviceState,
                lastSlot: row.lastSlot,
                lastRunAt: row.lastRunAt,
                nextRunAt: row.nextRunAt,
            }))
        })
    }

    recordOutcome(
        input: DeploymentScheduleOutcomeInput
    ): ReturnType<DeploymentScheduleRepositoryShape['recordOutcome']> {
        return this.use(async (db) => {
            const [row] = await db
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
                throw new Error('deployment schedule state wrote no row')
            }
            return toState(row)
        })
    }

    listStates(
        limit: number
    ): ReturnType<DeploymentScheduleRepositoryShape['listStates']> {
        return this.use(async (db) => {
            const rows = await db
                .select()
                .from(deploymentScheduleStates)
                .orderBy(desc(deploymentScheduleStates.updatedAt))
                .limit(limit)
            return rows.map(toState)
        })
    }
}

export class DeploymentScheduleRepository extends Context.Service<
    DeploymentScheduleRepository,
    DeploymentScheduleRepositoryShape
>()('runtime/DeploymentScheduleRepository') {
    static readonly live = DeploymentScheduleRepositoryImpl
}
