import { count, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    deploymentStatusSchema,
    type DeploymentStatus,
} from '@deployer/contracts-entities'
import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import { groups } from '@deployer/nest-schema/global/project/group'
import { deployments } from '@deployer/nest-schema/global/runtime/deployment'
import {
    deploymentDeadLetterJobs,
    deploymentQueueJobs,
} from '@deployer/nest-schema/global/runtime/deployment-queue'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type {
    RawDeploymentCounts,
    RawInventoryCounts,
    RawQueueCounts,
    RawRecentDeployment,
} from '../platform-metrics.model'

/**
 * The platform-wide counts the summary needs.
 *
 * ── WHY THE BFF READS THESE ROWS ────────────────────────────────────────────
 * The project and runtime services scope a list to the caller's membership,
 * which is right for a ledger and wrong for a platform metric: a viewer with
 * no project would make a populated platform report `services: 0`. These are
 * read-only `count(*)` queries over the global tables — they do not reimplement
 * a service's rules, and they never write.
 *
 * ── WHY ONE METHOD PER FAMILY ───────────────────────────────────────────────
 * A dead table must not blank every other count. Each family is its own
 * `StorageFailure`, so the composer can name exactly what was not checked.
 * Each method runs a bounded set of queries: no per-row reads.
 */
class PlatformMetricsRepositoryImpl implements PlatformMetricsRepositoryShape {
    deploymentsByStatus(): ReturnType<
        PlatformMetricsRepositoryShape['deploymentsByStatus']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        status: deployments.status,
                        value: count(),
                    })
                    .from(deployments)
                    .groupBy(deployments.status)
                const byStatus = Object.fromEntries(
                    deploymentStatusSchema.options.map((status) => [status, 0])
                ) as Record<DeploymentStatus, number>
                for (const row of rows) byStatus[row.status] = row.value
                return {
                    byStatus,
                    total: rows.reduce((total, row) => total + row.value, 0),
                }
            })
        })
    }

    recentDeployments(
        limit: number
    ): ReturnType<PlatformMetricsRepositoryShape['recentDeployments']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        id: deployments.id,
                        serviceId: deployments.serviceId,
                        serviceName: services.name,
                        status: deployments.status,
                        createdAt: deployments.createdAt,
                        metadata: deployments.metadata,
                    })
                    .from(deployments)
                    .leftJoin(services, eq(services.id, deployments.serviceId))
                    .orderBy(desc(deployments.createdAt))
                    .limit(Math.max(1, Math.trunc(limit)))
                return rows.map((row): RawRecentDeployment => ({
                    id: row.id,
                    serviceId: row.serviceId,
                    serviceName: row.serviceName,
                    status: row.status,
                    createdAt: row.createdAt.toISOString(),
                    metadata: row.metadata,
                }))
            })
        })
    }

    queueCounts(): ReturnType<PlatformMetricsRepositoryShape['queueCounts']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [statusRows, deadRows] = await Promise.all([
                    db
                        .select({
                            status: deploymentQueueJobs.status,
                            value: count(),
                        })
                        .from(deploymentQueueJobs)
                        .groupBy(deploymentQueueJobs.status),
                    db
                        .select({ value: count() })
                        .from(deploymentDeadLetterJobs),
                ])
                const byStatus = new Map(
                    statusRows.map((row) => [row.status, row.value])
                )
                return {
                    queued: byStatus.get('queued') ?? 0,
                    claimed: byStatus.get('claimed') ?? 0,
                    running: byStatus.get('running') ?? 0,
                    dead: deadRows[0]?.value ?? 0,
                }
            })
        })
    }

    inventoryCounts(): ReturnType<
        PlatformMetricsRepositoryShape['inventoryCounts']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [serviceRows, projectRows, groupRows] = await Promise.all(
                    [
                        db.select({ value: count() }).from(services),
                        db.select({ value: count() }).from(projects),
                        db.select({ value: count() }).from(groups),
                    ]
                )
                return {
                    services: serviceRows[0]?.value ?? 0,
                    projects: projectRows[0]?.value ?? 0,
                    groups: groupRows[0]?.value ?? 0,
                }
            })
        })
    }
}

export type PlatformMetricsRepositoryShape = {
    readonly deploymentsByStatus: () => Effect.Effect<
        RawDeploymentCounts,
        StorageFailure,
        DatabasePort
    >
    readonly recentDeployments: (
        limit: number
    ) => Effect.Effect<
        readonly RawRecentDeployment[],
        StorageFailure,
        DatabasePort
    >
    readonly queueCounts: () => Effect.Effect<
        RawQueueCounts,
        StorageFailure,
        DatabasePort
    >
    readonly inventoryCounts: () => Effect.Effect<
        RawInventoryCounts,
        StorageFailure,
        DatabasePort
    >
}

/** A `Context.Service`, so the composer yields it and a spec provides its own rows. */
export class PlatformMetricsRepository extends Context.Service<
    PlatformMetricsRepository,
    PlatformMetricsRepositoryShape
>()('bff/PlatformMetricsRepository') {
    static readonly live = PlatformMetricsRepositoryImpl
}
