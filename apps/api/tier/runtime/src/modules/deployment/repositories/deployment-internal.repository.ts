import { count, desc, gte } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    deploymentStatusSchema,
    type DeploymentStatus,
} from '@deployer/contracts-entities'
import type {
    RuntimeDeploymentCountsByStatusOutput,
    RuntimeDeploymentQueueSummaryOutput,
    RuntimeDeploymentSloOutput,
    RuntimeRecentDeploymentsOutput,
} from '@deployer/runtime-contracts'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    deploymentDeadLetterJobs,
    deploymentQueueJobs,
} from '@deployer/schema/global/runtime/deployment-queue'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    type PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

/**
 * SLO window tunables, mirrored from the BFF's `platform-metrics.model`.
 *
 * The contract package must not own tunables: an operator retunes the BFF's
 * objective without publishing a new contract. These copies stay in sync by
 * hand, like the SQL they parameterise.
 */
const SLO_ONE_HOUR_SECONDS = 60 * 60
const SLO_SIX_HOURS_SECONDS = 6 * 60 * 60
const SLO_ONE_DAY_SECONDS = 24 * 60 * 60
const SLO_DEPLOYMENT_P95_THRESHOLD_MS = 15 * 60 * 1_000

/**
 * The pg driver answers `count(*)` and `percentile_cont` as strings, and a
 * missing aggregate as null. `Number(null)` is 0, which would turn "no samples"
 * into a real zero, so the null case stays explicit.
 */
function numberOrZero(value: unknown): number {
    if (value === null || value === undefined) return 0
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

/** Postgres `percentile_cont(0.95)` over the samples; null when there are none. */
function percentile95(values: readonly number[]): number | null {
    if (values.length === 0) return null
    const sorted = [...values].sort((left, right) => left - right)
    if (sorted.length === 1) return sorted[0] ?? null
    const position = 0.95 * (sorted.length - 1)
    const lower = Math.floor(position)
    const upper = Math.ceil(position)
    const low = sorted[lower] ?? 0
    const high = sorted[upper] ?? low
    return low + (high - low) * (position - lower)
}

type SloDeploymentRow = {
    readonly status: DeploymentStatus
    readonly createdAt: Date
    readonly deployCompletedAt: Date | null
}

function sloWindowForRows(
    rows: readonly SloDeploymentRow[],
    start: Date
) {
    const inWindow = rows.filter(
        (row) => row.createdAt.getTime() >= start.getTime()
    )
    const successful = inWindow.filter((row) => row.status === 'success')
    const durations = successful.flatMap((row) =>
        row.deployCompletedAt === null
            ? []
            : [
                  row.deployCompletedAt.getTime() -
                      row.createdAt.getTime(),
              ]
    )
    return {
        samples: inWindow.filter(
            (row) => row.status === 'success' || row.status === 'failed'
        ).length,
        good: successful.length,
        latencyGood: durations.filter(
            (duration) => duration <= SLO_DEPLOYMENT_P95_THRESHOLD_MS
        ).length,
        p95Ms: percentile95(durations),
    }
}

/** The four window starts, relative to the caller's clock. */
function sloWindowStarts(now: Date) {
    const ago = (seconds: number) => new Date(now.getTime() - seconds * 1_000)
    return {
        oneHour: ago(SLO_ONE_HOUR_SECONDS),
        sixHours: ago(SLO_SIX_HOURS_SECONDS),
        day: ago(SLO_ONE_DAY_SECONDS),
        month: ago(30 * SLO_ONE_DAY_SECONDS),
    }
}

function sloWindowsForRows(
    rows: readonly SloDeploymentRow[],
    starts: ReturnType<typeof sloWindowStarts>
) {
    return {
        oneHour: sloWindowForRows(rows, starts.oneHour),
        sixHours: sloWindowForRows(rows, starts.sixHours),
        day: sloWindowForRows(rows, starts.day),
        month: sloWindowForRows(rows, starts.month),
    }
}

export type DeploymentInternalRepositoryShape = {
    readonly deploymentCountsByStatus: () => Effect.Effect<
        RuntimeDeploymentCountsByStatusOutput,
        StorageFailure,
        DatabasePort
    >
    readonly recentDeployments: (
        limit: number
    ) => Effect.Effect<
        RuntimeRecentDeploymentsOutput,
        StorageFailure,
        DatabasePort
    >
    readonly deploymentQueueSummary: () => Effect.Effect<
        RuntimeDeploymentQueueSummaryOutput,
        StorageFailure,
        DatabasePort
    >
    readonly deploymentSlo: (
        now: Date
    ) => Effect.Effect<
        RuntimeDeploymentSloOutput,
        StorageFailure,
        DatabasePort
    >
}

export class DeploymentInternalRepositoryImpl
    implements DeploymentInternalRepositoryShape
{
    /** Optional by design so unit doubles can omit cross-owner peer reads. */
    constructor(private readonly peer?: PeerReads) {}

    deploymentCountsByStatus(): ReturnType<
        DeploymentInternalRepositoryShape['deploymentCountsByStatus']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            status: deployments.status,
                            value: count(),
                        })
                        .from(deployments)
                        .groupBy(deployments.status)
                    const byStatus = Object.fromEntries(
                        deploymentStatusSchema.options.map((status) => [
                            status,
                            0,
                        ])
                    ) as Record<DeploymentStatus, number>
                    let total = 0
                    for (const row of rows) {
                        const value = numberOrZero(row.value)
                        byStatus[row.status] = value
                        total += value
                    }
                    return { byStatus, total }
                })
            )
        })
    }

    recentDeployments(
        limit: number
    ): ReturnType<DeploymentInternalRepositoryShape['recentDeployments']> {
        return Effect.gen({ self: this }, function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select({
                        id: deployments.id,
                        serviceId: deployments.serviceId,
                        status: deployments.status,
                        createdAt: deployments.createdAt,
                        metadata: deployments.metadata,
                    })
                    .from(deployments)
                    .orderBy(desc(deployments.createdAt))
                    .limit(Math.max(1, Math.trunc(limit)))
            )
            if (rows.length === 0) return { rows: [] }
            const peer = yield* requirePeerReads(this.peer)
            const serviceIds = [
                ...new Set(rows.map((row) => row.serviceId)),
            ]
            const serviceNames = new Map<string, string>()
            for (let offset = 0; offset < serviceIds.length; offset += 500) {
                const chunk = serviceIds.slice(offset, offset + 500)
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.serviceRefs({ ids: chunk, limit: 500 })
                )
                for (const service of services) {
                    serviceNames.set(service.id, service.name)
                }
            }
            return {
                rows: rows.map((row) => ({
                    id: row.id,
                    serviceId: row.serviceId,
                    serviceName: serviceNames.get(row.serviceId) ?? null,
                    status: row.status,
                    createdAt: row.createdAt,
                    metadata: row.metadata ?? null,
                })),
            }
        })
    }

    deploymentQueueSummary(): ReturnType<
        DeploymentInternalRepositoryShape['deploymentQueueSummary']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [statusRows, deadRows] = yield* Effect.all([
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
                        statusRows.map((row) => [
                            row.status,
                            numberOrZero(row.value),
                        ])
                    )
                    return {
                        queued: byStatus.get('queued') ?? 0,
                        claimed: byStatus.get('claimed') ?? 0,
                        running: byStatus.get('running') ?? 0,
                        dead: numberOrZero(deadRows[0]?.value),
                    }
                })
            )
        })
    }

    deploymentSlo(
        now: Date
    ): ReturnType<DeploymentInternalRepositoryShape['deploymentSlo']> {
        return Effect.gen({ self: this }, function* () {
            const database = yield* DatabasePort
            const starts = sloWindowStarts(now)
            const rows = yield* storage(database, (db) =>
                db
                    .select({
                        serviceId: deployments.serviceId,
                        status: deployments.status,
                        createdAt: deployments.createdAt,
                        deployCompletedAt: deployments.deployCompletedAt,
                    })
                    .from(deployments)
                    .where(gte(deployments.createdAt, starts.month))
            )
            if (rows.length === 0) return { rows: [] }
            const peer = yield* requirePeerReads(this.peer)
            const serviceIds = [
                ...new Set(rows.map((row) => row.serviceId)),
            ]
            const projectByService = new Map<string, string>()
            for (let offset = 0; offset < serviceIds.length; offset += 500) {
                const chunk = serviceIds.slice(offset, offset + 500)
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.serviceRefs({ ids: chunk, limit: 500 })
                )
                for (const service of services) {
                    projectByService.set(service.id, service.projectId)
                }
            }
            const rowsByProject = new Map<string, SloDeploymentRow[]>()
            for (const row of rows) {
                const projectId = projectByService.get(row.serviceId)
                if (projectId === undefined) continue
                const list = rowsByProject.get(projectId) ?? []
                list.push({
                    status: row.status,
                    createdAt: row.createdAt,
                    deployCompletedAt: row.deployCompletedAt,
                })
                rowsByProject.set(projectId, list)
            }
            if (rowsByProject.size === 0) return { rows: [] }
            const projectIds = [...rowsByProject.keys()]
            const projectNames = new Map<string, string>()
            for (let offset = 0; offset < projectIds.length; offset += 500) {
                const chunk = projectIds.slice(offset, offset + 500)
                const { projects } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.projectRefs({ ids: chunk, limit: 500 })
                )
                for (const project of projects) {
                    projectNames.set(project.id, project.name)
                }
            }
            return {
                rows: [...rowsByProject.entries()].flatMap(
                    ([projectId, projectRows]) => {
                        const projectName = projectNames.get(projectId)
                        if (projectName === undefined) return []
                        return [
                            {
                                projectId,
                                projectName,
                                windows: sloWindowsForRows(
                                    projectRows,
                                    starts
                                ),
                            },
                        ]
                    }
                ),
            }
        })
    }
}

export class DeploymentInternalRepository extends Context.Service<
    DeploymentInternalRepository,
    DeploymentInternalRepositoryShape
>()('runtime/DeploymentInternalRepository') {
    static readonly live = DeploymentInternalRepositoryImpl
}
