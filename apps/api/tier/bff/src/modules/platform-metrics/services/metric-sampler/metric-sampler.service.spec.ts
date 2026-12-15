import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { deploymentStatusSchema } from '@deployer/contracts-entities'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformMetricsClientsPort } from '../../domain/platform-metrics.clients.port'
import { OBSERVABILITY_ENV_DEFAULTS } from '../../observability/observability.env'
import {
    MetricStoreRepository,
    type FinishIngestInput,
    type MetricSampleWrite,
    type MetricStoreRepositoryShape,
} from '../../repositories/metric-store.repository'
import {
    PlatformMetricsRepository,
    type PlatformMetricsRepositoryShape,
} from '../../repositories/platform-metrics.repository'
import {
    MetricStoreService,
    type MetricStoreServiceShape,
} from '../metric-store/metric-store.service'

import {
    CONTAINER_CPU_METRIC,
    MetricSamplerService,
    PLATFORM_DEPLOYMENTS_METRIC,
    PLATFORM_INVENTORY_GROUPS_METRIC,
    PLATFORM_INVENTORY_PROJECTS_METRIC,
    PLATFORM_INVENTORY_SERVICES_METRIC,
    PLATFORM_QUEUE_DEAD_METRIC,
    PLATFORM_QUEUE_READY_METRIC,
    PLATFORM_QUEUE_RUNNING_METRIC,
} from './metric-sampler.service'

const NOW = Date.parse('2026-06-01T12:00:00.000Z')

const ENV = {
    traceQueryUrl: null,
    sampleIntervalMs: OBSERVABILITY_ENV_DEFAULTS.sampleIntervalMs,
    rawRetentionHours: 48,
    rollupBucketSeconds: 300,
    rollupRetentionDays: 30,
    traceTimeoutMs: OBSERVABILITY_ENV_DEFAULTS.traceTimeoutMs,
}

function zeroByStatus() {
    return Object.fromEntries(
        deploymentStatusSchema.options.map((status) => [status, 0])
    ) as Record<(typeof deploymentStatusSchema.options)[number], number>
}

function fakePlatform(): PlatformMetricsRepositoryShape {
    return {
        deploymentsByStatus: () =>
            Effect.succeed({ byStatus: zeroByStatus(), total: 0 }),
        recentDeployments: () => Effect.succeed([]),
        queueCounts: () =>
            Effect.succeed({ queued: 0, claimed: 0, running: 0, dead: 0 }),
        inventoryCounts: () =>
            Effect.succeed({ services: 0, projects: 0, groups: 0 }),
        serviceProbeSlo: () => Effect.succeed([]),
        projectDeploymentSlo: () => Effect.succeed([]),
    }
}

function fakeStore(): {
    store: MetricStoreServiceShape
    writes: MetricSampleWrite[][]
} {
    const writes: MetricSampleWrite[][] = []
    const store: MetricStoreServiceShape = {
        querySeries: () => Effect.die('not used'),
        catalog: () => Effect.die('not used'),
        status: () => Effect.die('not used'),
        recordSamples: (rows) => {
            writes.push([...rows])
            return Effect.succeed(rows.length)
        },
        maintain: () => Effect.succeed(undefined),
    }
    return { store, writes }
}

function fakeRepository(claim: boolean): {
    repository: MetricStoreRepositoryShape
    finished: FinishIngestInput[]
} {
    const finished: FinishIngestInput[] = []
    const repository: MetricStoreRepositoryShape = {
        insertSamples: () => Effect.succeed(0),
        queryRawSeries: () => Effect.succeed([]),
        queryRollupSeries: () => Effect.succeed([]),
        oldestSampleAt: () => Effect.succeed(null),
        newestSampleAt: () => Effect.succeed(null),
        oldestRollupAt: () => Effect.succeed(null),
        readRetentionPolicies: () => Effect.succeed([]),
        listCatalog: () => Effect.succeed([]),
        listServices: () => Effect.succeed([]),
        upsertRollups: () => Effect.succeed(undefined),
        pruneSamples: () => Effect.succeed(undefined),
        pruneRollups: () => Effect.succeed(undefined),
        readIngestState: () => Effect.succeed(null),
        claimIngestLease: () => Effect.succeed(claim),
        finishIngest: (input) => {
            finished.push(input)
            return Effect.succeed(undefined)
        },
        readsForEvaluator: () => Effect.succeed([]),
        listDashboards: () => Effect.succeed([]),
        createDashboard: () => Effect.die('not used'),
        updateDashboard: () => Effect.die('not used'),
        deleteDashboard: () => Effect.die('not used'),
    }
    return { repository, finished }
}

function sampler() {
    return new MetricSamplerService.live({
        env: ENV,
        now: () => new Date(NOW),
        hostname: 'bff-test',
        pid: 7,
    })
}

describe('MetricSamplerService.sampleOnce', () => {
    it('writes the DB baseline and records the container refusal', async () => {
        const { repository, finished } = fakeRepository(true)
        const { store, writes } = fakeStore()
        const clients = {
            effectFor: () => {
                throw new Error('runtime requires a caller')
            },
        } as unknown as Context.Service.Shape<typeof PlatformMetricsClientsPort>

        await Effect.runPromise(
            sampler()
                .sampleOnce()
                .pipe(
                    Effect.provideService(MetricStoreRepository, repository),
                    Effect.provideService(MetricStoreService, store),
                    Effect.provideService(
                        PlatformMetricsRepository,
                        fakePlatform()
                    ),
                    Effect.provideService(PlatformMetricsClientsPort, clients),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )

        expect(writes).toHaveLength(1)
        const rows = writes[0] ?? []
        const byMetric = (metric: string) =>
            rows.filter((row) => row.metric === metric)

        // A count of 0 is a measured value; every deployment status is written.
        expect(byMetric(PLATFORM_DEPLOYMENTS_METRIC)).toHaveLength(
            deploymentStatusSchema.options.length
        )
        expect(byMetric(PLATFORM_DEPLOYMENTS_METRIC)[0]?.labels).toHaveProperty(
            'status'
        )
        expect(byMetric(PLATFORM_QUEUE_READY_METRIC)[0]?.value).toBe(0)
        expect(byMetric(PLATFORM_QUEUE_RUNNING_METRIC)[0]?.value).toBe(0)
        expect(byMetric(PLATFORM_QUEUE_DEAD_METRIC)[0]?.value).toBe(0)
        expect(byMetric(PLATFORM_INVENTORY_SERVICES_METRIC)[0]?.value).toBe(0)
        expect(byMetric(PLATFORM_INVENTORY_PROJECTS_METRIC)[0]?.value).toBe(0)
        expect(byMetric(PLATFORM_INVENTORY_GROUPS_METRIC)[0]?.value).toBe(0)
        expect(rows.every((row) => row.source === 'system')).toBe(true)
        expect(rows.every((row) => row.serviceId === null)).toBe(true)
        expect(rows[0]?.seriesKey).toMatch(/^[0-9a-f]{64}$/)

        expect(finished).toHaveLength(1)
        expect(finished[0]?.success).toBe(true)
        expect(finished[0]?.writtenSamples).toBe(rows.length)
        expect(finished[0]?.sampledContainers).toBe(0)
        expect(finished[0]?.error).toContain('container metrics unavailable')
        expect(finished[0]?.error).toContain('runtime requires a caller')
    })

    it('skips the tick without the lease', async () => {
        const { repository, finished } = fakeRepository(false)
        const { store, writes } = fakeStore()
        const clients = {
            effectFor: () => {
                throw new Error('never reached')
            },
        } as unknown as Context.Service.Shape<typeof PlatformMetricsClientsPort>

        await Effect.runPromise(
            sampler()
                .sampleOnce()
                .pipe(
                    Effect.provideService(MetricStoreRepository, repository),
                    Effect.provideService(MetricStoreService, store),
                    Effect.provideService(
                        PlatformMetricsRepository,
                        fakePlatform()
                    ),
                    Effect.provideService(PlatformMetricsClientsPort, clients),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )

        expect(writes).toHaveLength(0)
        expect(finished).toHaveLength(0)
    })
})

describe('container metric naming', () => {
    it('names the container series the sampler emits', () => {
        expect(CONTAINER_CPU_METRIC).toBe('container.cpu')
    })
})
