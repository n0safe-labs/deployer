import { Context, Effect } from 'effect'

import type {
    MeteringFigures,
    MeteringGroupRow,
    MeteringQuotaRow,
    MeteringQuotaUpdateInput,
    MeteringQuotaUpdated,
    MeteringScreen,
    MeteringSource,
    UsageRange,
    UsageSeries,
} from '@deployer/bff-contracts'
import type { ProjectPlanId } from '@deployer/contracts-entities'
import { analyticsContract } from '@deployer/identity-contracts'
import { projectContract } from '@deployer/project-contracts'
import {
    meteringContract as runtimeMeteringContract,
    type MeteringBucket,
} from '@deployer/runtime-contracts'

import { attempt, newOutcomes } from '../../settings/read-outcome'
import { MeteringClientsPort } from '../metering.clients.port'

type ProjectRow = {
    id: string
    name: string
    ownerId: string
    planId: ProjectPlanId
    plan: {
        id: ProjectPlanId
        name: string
        entitlements: {
            seats: number
            projects: number
            services: number
            concurrency: number
            deploysPerMonth: number
            storageBytes: number
        }
    }
    usage: {
        deploymentsThisMonth: number
        liveDeployments: number
    }
    settings: Record<string, unknown> | null
    archivedAt: string | null
    _count: { services: number; members: number }
}

function toCpuHours(coreSeconds: number): number {
    return coreSeconds / 3600
}

function toMemoryGibHours(byteSeconds: number): number {
    return byteSeconds / (1024 ** 3 * 3600)
}

function round(value: number, places = 6): number {
    if (!Number.isFinite(value)) return 0
    const factor = 10 ** places
    return Math.round(value * factor) / factor
}

type ProjectUsage = {
    cpuCoreSeconds: number
    memoryByteSeconds: number
    egressBytes: number
    storageBytes: number | null
    runningReplicas: number | null
}

function emptyUsage(): ProjectUsage {
    return {
        cpuCoreSeconds: 0,
        memoryByteSeconds: 0,
        egressBytes: 0,
        storageBytes: null,
        runningReplicas: null,
    }
}

function addBucket(usage: ProjectUsage, bucket: MeteringBucket): void {
    usage.cpuCoreSeconds += bucket.cpuCoreSeconds
    usage.memoryByteSeconds += bucket.memoryByteSeconds
    usage.egressBytes += bucket.networkTxBytes
    if (bucket.storageBytesMax !== null) {
        usage.storageBytes =
            usage.storageBytes === null
                ? bucket.storageBytesMax
                : Math.max(usage.storageBytes, bucket.storageBytesMax)
    }
    usage.runningReplicas =
        usage.runningReplicas === null
            ? bucket.runningReplicasMax
            : Math.max(usage.runningReplicas, bucket.runningReplicasMax)
}

function latestRollupTime(bucket: MeteringBucket): number {
    return new Date(bucket.bucketEnd).getTime()
}

function seriesFor(
    buckets: readonly MeteringBucket[],
    select: (bucket: MeteringBucket) => number
): UsageSeries | null {
    if (buckets.length === 0) return null
    const byTime = new Map<number, number>()
    for (const bucket of buckets) {
        const at = new Date(bucket.bucketStart).getTime()
        byTime.set(at, (byTime.get(at) ?? 0) + select(bucket))
    }
    const times = [...byTime.keys()].sort((a, b) => a - b)
    return {
        times: times.map((time) => new Date(time).toISOString()),
        values: times.map((time) => byTime.get(time) ?? 0),
    }
}

/**
 * Metering & quotas — the measured consumption screen and the per-project limit
 * editor.
 *
 * The runtime owns the samples; the project service owns the project settings
 * and the service-count quota. This composer joins them and keeps the honesty
 * rule: when the runtime reports `sampleCount: 0`, every measured figure is
 * null (not zero), and a failed leg is named in `notChecked`.
 */
class MeteringServiceImpl {
    screen(range: UsageRange) {
        return Effect.gen(function* () {
            const clients = yield* MeteringClientsPort
            const runtime = clients.bindEffect(
                'runtime',
                runtimeMeteringContract
            )
            const projects = clients.bindEffect('project', projectContract)
            const analytics = clients.bindEffect('identity', analyticsContract)
            const outcomes = newOutcomes<MeteringSource>()

            const [read, projectPage, projectMetrics, serviceMetrics] =
                yield* Effect.all(
                    [
                        attempt(
                            outcomes,
                            'runtime',
                            runtime.get({ query: { range } })
                        ),
                        attempt(
                            outcomes,
                            'projects',
                            projects.list({
                                query: { limit: 100, offset: 0 },
                            })
                        ),
                        attempt(
                            outcomes,
                            'releases',
                            analytics.getDeploymentMetrics({
                                query: {
                                    timeRange: range,
                                    granularity: 'day',
                                    groupBy: 'project',
                                },
                            })
                        ),
                        attempt(
                            outcomes,
                            'releases',
                            analytics.getDeploymentMetrics({
                                query: {
                                    timeRange: range,
                                    granularity: 'day',
                                    groupBy: 'service',
                                },
                            })
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

            const projectReleases = new Map(
                (projectMetrics?.breakdown ?? []).map((entry) => [
                    entry.key,
                    entry,
                ])
            )
            const serviceReleases = new Map(
                (serviceMetrics?.breakdown ?? []).map((entry) => [
                    entry.key,
                    entry,
                ])
            )

            const buckets: readonly MeteringBucket[] = read?.buckets ?? []
            const measured = read !== null && read.sampleCount > 0
            const figures: MeteringFigures = {
                cpuHours: measured ? read.totals.cpuHours : null,
                memoryGibHours: measured ? read.totals.memoryGibHours : null,
                egressBytes: measured ? read.totals.egressBytes : null,
                storageBytes: measured ? read.totals.storageBytes : null,
                runningReplicas: measured ? read.totals.runningReplicas : null,
                // The registry reclaim ledger is independent of container
                // samples: a GC run can record bytes before the first sample.
                reclaimedBytes:
                    read === null ? null : read.totals.reclaimedBytes,
            }

            const projectsById = new Map<string, ProjectRow>(
                (projectPage?.data ?? []).map((project) => [
                    project.id,
                    project as ProjectRow,
                ])
            )
            // The plan's `projects` cap is per OWNER, so the screen needs the
            // owner's live count, not the page count.
            const projectsByOwner = new Map<string, number>()
            for (const project of projectPage?.data ?? []) {
                const row = project as ProjectRow
                if (row.archivedAt !== null) continue
                projectsByOwner.set(
                    row.ownerId,
                    (projectsByOwner.get(row.ownerId) ?? 0) + 1
                )
            }

            const byService = new Map<
                string,
                { bucket: MeteringBucket; usage: ProjectUsage }
            >()
            const byProject = new Map<string, ProjectUsage>()
            for (const bucket of buckets) {
                const serviceKey = `${bucket.serviceId}|${bucket.environment}`
                const existing = byService.get(serviceKey)
                if (existing === undefined) {
                    const usage = emptyUsage()
                    addBucket(usage, bucket)
                    byService.set(serviceKey, { bucket, usage })
                } else {
                    addBucket(existing.usage, bucket)
                    if (
                        latestRollupTime(bucket) >
                        latestRollupTime(existing.bucket)
                    ) {
                        existing.bucket = bucket
                    }
                }
                const projectUsage =
                    byProject.get(bucket.projectId) ?? emptyUsage()
                addBucket(projectUsage, bucket)
                byProject.set(bucket.projectId, projectUsage)
            }

            const groups: MeteringGroupRow[] = [...byService.values()].map(
                ({ bucket, usage }) => {
                    const project = projectsById.get(bucket.projectId)
                    const serviceName = bucket.serviceName
                    const release =
                        serviceName === null
                            ? undefined
                            : serviceReleases.get(serviceName)
                    return {
                        projectId: bucket.projectId,
                        projectName:
                            project?.name ?? bucket.projectName ?? null,
                        serviceId: bucket.serviceId,
                        serviceName,
                        environment: bucket.environment,
                        cpuHours: round(toCpuHours(usage.cpuCoreSeconds)),
                        memoryGibHours: round(
                            toMemoryGibHours(usage.memoryByteSeconds)
                        ),
                        egressBytes: round(usage.egressBytes, 0),
                        storageBytes: usage.storageBytes,
                        runningReplicas: usage.runningReplicas,
                        releases: release?.deploymentsCount ?? null,
                        rollbacks: release?.rollbackCount ?? null,
                    }
                }
            )

            const quotas: MeteringQuotaRow[] = (projectPage?.data ?? []).map(
                (project) => {
                    const row = project as ProjectRow
                    const settings = row.settings ?? {}
                    const usage = byProject.get(row.id) ?? emptyUsage()
                    const release = projectReleases.get(row.name)
                    return {
                        projectId: row.id,
                        projectName: row.name,
                        planId: row.planId,
                        planName: row.plan.name,
                        entitlements: row.plan.entitlements,
                        usage: {
                            seats: row._count.members,
                            projects: projectsByOwner.get(row.ownerId) ?? 1,
                            services: row._count.services,
                            liveDeployments: row.usage.liveDeployments,
                            deploymentsThisMonth:
                                row.usage.deploymentsThisMonth,
                            storageBytes: usage.storageBytes,
                        },
                        maxCpuLimit: stringOrNull(settings.maxCpuLimit),
                        maxMemoryLimit: stringOrNull(settings.maxMemoryLimit),
                        maxReplicasPerService: numberOrNull(
                            settings.maxReplicasPerService
                        ),
                        maxStorageBytes: numberOrNull(settings.maxStorageBytes),
                        maxServicesPerProject:
                            numberOrNull(settings.maxServicesPerProject) ?? 20,
                        currentServices: row._count.services,
                        cpuHours: round(toCpuHours(usage.cpuCoreSeconds)),
                        memoryGibHours: round(
                            toMemoryGibHours(usage.memoryByteSeconds)
                        ),
                        storageBytes: usage.storageBytes,
                        releases: release?.deploymentsCount ?? null,
                    }
                }
            )

            const screen: MeteringScreen = {
                range,
                resolution: read?.resolution ?? 'day',
                figures,
                series: {
                    cpu: measured
                        ? seriesFor(
                              buckets,
                              (bucket) => bucket.cpuCoreSeconds / 3600
                          )
                        : null,
                    memory: measured
                        ? seriesFor(buckets, (bucket) =>
                              toMemoryGibHours(bucket.memoryByteSeconds)
                          )
                        : null,
                    egress: measured
                        ? seriesFor(buckets, (bucket) => bucket.networkTxBytes)
                        : null,
                },
                groups,
                quotas,
                notChecked: [...new Set(outcomes.notChecked)].sort(),
                denied: [...new Set(outcomes.denied)].sort(),
                generatedAt: new Date().toISOString(),
            }
            return screen
        })
    }

    updateQuota(input: MeteringQuotaUpdateInput) {
        return Effect.gen(function* () {
            const clients = yield* MeteringClientsPort
            const projects = clients.bindEffect('project', projectContract)
            if (input.planId !== undefined) {
                yield* projects.setPlan({
                    params: { id: input.projectId },
                    body: { planId: input.planId },
                })
            }
            const body = {
                ...(input.maxCpuLimit === undefined
                    ? {}
                    : { maxCpuLimit: input.maxCpuLimit }),
                ...(input.maxMemoryLimit === undefined
                    ? {}
                    : { maxMemoryLimit: input.maxMemoryLimit }),
                ...(input.maxReplicasPerService === undefined
                    ? {}
                    : {
                          maxReplicasPerService: input.maxReplicasPerService,
                      }),
                ...(input.maxServicesPerProject === undefined
                    ? {}
                    : {
                          maxServicesPerProject: input.maxServicesPerProject,
                      }),
                ...(input.maxStorageBytes === undefined
                    ? {}
                    : { maxStorageBytes: input.maxStorageBytes }),
            }
            const saved = yield* projects.updateResourceConfig({
                params: { id: input.projectId },
                body,
            })
            const project = yield* projects.findById({
                params: { id: input.projectId },
            })
            const updated: MeteringQuotaUpdated = {
                projectId: input.projectId,
                planId: project?.planId ?? input.planId ?? 'free',
                maxCpuLimit: saved.maxCpuLimit ?? null,
                maxMemoryLimit: saved.maxMemoryLimit ?? null,
                maxReplicasPerService: saved.maxReplicasPerService ?? null,
                maxStorageBytes: saved.maxStorageBytes ?? null,
                maxServicesPerProject: saved.maxServicesPerProject,
            }
            return updated
        })
    }
}

function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function numberOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export type MeteringServiceShape = MeteringServiceImpl

export class MeteringService extends Context.Service<
    MeteringService,
    MeteringServiceShape
>()('bff/MeteringService') {
    static readonly live = MeteringServiceImpl
}
