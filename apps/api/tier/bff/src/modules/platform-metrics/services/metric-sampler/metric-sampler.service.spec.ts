import { Context, Effect, Logger } from 'effect'
import { Observable } from 'rxjs'
import { describe, expect, it } from 'vitest'

import {
    deploymentStatusSchema,
    type DockerRuntimeEvent,
} from '@deployer/contracts-entities'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { OBSERVABILITY_ENV_DEFAULTS } from '../../observability/observability.env'
import { PlatformMetricsClientsPort } from '../../domain/platform-metrics.clients.port'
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
    CONTAINER_CPU_METRIC,
    CONTAINER_MEMORY_METRIC,
    MetricSamplerService,
    PLATFORM_DEPLOYMENTS_METRIC,
    PLATFORM_INVENTORY_GROUPS_METRIC,
    PLATFORM_INVENTORY_PROJECTS_METRIC,
    PLATFORM_INVENTORY_SERVICES_METRIC,
    PLATFORM_QUEUE_DEAD_METRIC,
    PLATFORM_QUEUE_READY_METRIC,
    PLATFORM_QUEUE_RUNNING_METRIC,
    type MetricSamplerServiceOptions,
} from './metric-sampler.service'
import {
    MetricStoreService,
    type MetricStoreServiceShape,
} from '../metric-store/metric-store.service'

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

function sampler(options: MetricSamplerServiceOptions = {}) {
    return new MetricSamplerService.live({
        env: ENV,
        now: () => new Date(NOW),
        hostname: 'bff-test',
        pid: 7,
        ...options,
    })
}

function captureLogs() {
    const logs: { readonly level: string; readonly message: string }[] = []
    const logger = Logger.make<unknown, undefined>(({ logLevel, message }) => {
        const parts = Array.isArray(message) ? message : [message]
        logs.push({
            level: String(logLevel),
            message: parts.map(String).join(' '),
        })
    })
    return { logs, logger }
}

function metricEvent(
    containerId: string,
    containerName: string
): DockerRuntimeEvent {
    return {
        type: 'docker_event',
        source: 'container',
        action: 'metrics',
        actorId: null,
        actorAttributes: {},
        scope: null,
        from: null,
        eventId: null,
        nodeId: null,
        timestamp: '2026-06-01T12:00:00.000Z',
        timestampNano: null,
        raw: {},
        payload: {
            containerId,
            containerName,
            image: null,
            exitCode: null,
            signal: null,
            metrics: {
                at: '2026-06-01T12:00:00.000Z',
                cpu: 12,
                memory: 34,
                networkRxKb: 1,
                networkTxKb: 2,
                ioReadKb: 3,
                ioWriteKb: 4,
            },
            metricsSource: 'systeminformation',
        },
    }
}

function fakeDockerClients(
    events: Observable<DockerRuntimeEvent>,
    containers = [
        { id: 'c1', name: 'api-1', status: 'running', serviceId: 'svc-1' },
        { id: 'c2', name: 'api-2', status: 'running', serviceId: 'svc-1' },
    ]
) {
    return {
        bindEffect: () => ({
            containers: {
                list: () => Effect.succeed({ data: containers }),
            },
            runtime: {
                stream: () => Effect.succeed(events),
            },
        }),
    } as unknown as Context.Service.Shape<typeof PlatformMetricsClientsPort>
}

function provideAll<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    input: {
        repository: MetricStoreRepositoryShape
        store: MetricStoreServiceShape
        platform: PlatformMetricsRepositoryShape
        clients: Context.Service.Shape<typeof PlatformMetricsClientsPort>
        logger?: Logger.Logger<unknown, undefined>
    }
): Effect.Effect<A, E, never> {
    const provided = effect.pipe(
        Effect.provideService(MetricStoreRepository, input.repository),
        Effect.provideService(MetricStoreService, input.store),
        Effect.provideService(PlatformMetricsRepository, input.platform),
        Effect.provideService(PlatformMetricsClientsPort, input.clients),
        Effect.provideService(ServiceClients, {} as never),
        Effect.provideService(PlatformSecret, {} as never),
        Effect.provide(Logger.layer([
            input.logger ??
                Logger.make<unknown, undefined>(() => undefined),
        ]))
    )
    return provided as unknown as Effect.Effect<A, E, never>
}

describe('MetricSamplerService.sampleOnce', () => {
    it('writes the DB baseline and records the container refusal', async () => {
        const { repository, finished } = fakeRepository(true)
        const { store, writes } = fakeStore()
        const { logs, logger } = captureLogs()
        const clients = {
            bindEffect: () => {
                throw new Error('runtime requires a caller')
            },
        } as unknown as Context.Service.Shape<typeof PlatformMetricsClientsPort>

        await Effect.runPromise(
            provideAll(sampler().sampleOnce(), {
                repository,
                store,
                platform: fakePlatform(),
                clients,
                logger,
            })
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
        const warns = logs.filter((entry) => entry.level === 'Warn')
        expect(warns).toHaveLength(1)
        expect(warns[0]?.message).toContain(
            'metric sampler tick completed with errors'
        )
        expect(warns[0]?.message).toContain('source=container')
    })

    it('skips the tick without the lease', async () => {
        const { repository, finished } = fakeRepository(false)
        const { store, writes } = fakeStore()
        const clients = {
            bindEffect: () => {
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
                    Effect.provideService(ServiceClients, {} as never),
                    Effect.provideService(PlatformSecret, {} as never)
                )
        )

        expect(writes).toHaveLength(0)
        expect(finished).toHaveLength(0)
    })
})

describe('MetricSamplerService logging and bounded container sampling', () => {
    it('emits one aggregate warning and records both plugin failures without secrets', async () => {
        const { repository, finished } = fakeRepository(true)
        const { store } = fakeStore()
        const { logs, logger } = captureLogs()
        const platform = {
            ...fakePlatform(),
            deploymentsByStatus: () =>
                Effect.die(
                    new Error(
                        'platform db down postgresql://deployer:supersecret@postgres:5432/deployer'
                    )
                ),
        } as PlatformMetricsRepositoryShape
        const clients = {
            bindEffect: () => {
                throw new Error('runtime requires a caller')
            },
        } as unknown as Context.Service.Shape<typeof PlatformMetricsClientsPort>

        await Effect.runPromise(
            provideAll(sampler().sampleOnce(), {
                repository,
                store,
                platform,
                clients,
                logger,
            })
        )

        const warns = logs.filter((entry) => entry.level === 'Warn')
        expect(warns).toHaveLength(1)
        const message = warns[0]?.message ?? ''
        expect(message).toContain('metric sampler tick completed with errors')
        expect(message).toContain('source=platform,container')
        expect(message).toContain('summary=')
        expect(message).toContain('platform db down')
        expect(message).toContain('runtime requires a caller')
        expect(message).toContain('writtenSamples=')
        expect(message).toContain('sampledContainers=')
        expect(message).not.toContain('supersecret')
        expect(message).not.toContain('postgresql://deployer')

        expect(finished).toHaveLength(1)
        expect(finished[0]?.success).toBe(false)
        expect(finished[0]?.error).toContain('platform samples unavailable')
        expect(finished[0]?.error).toContain(
            'container metrics unavailable'
        )
        expect(finished[0]?.error).not.toContain('supersecret')
        expect(finished[0]?.writtenSamples).toBe(0)
        expect(finished[0]?.sampledContainers).toBe(0)
    })

    it('logs a live stream timeout and keeps its partial container rows', async () => {
        const { repository, finished } = fakeRepository(true)
        const { store, writes } = fakeStore()
        const { logs, logger } = captureLogs()
        const events = new Observable<DockerRuntimeEvent>((subscriber) => {
            subscriber.next(metricEvent('c1', 'api-1'))
        })
        const clients = fakeDockerClients(events)

        await Effect.runPromise(
            provideAll(sampler({ sampleWaitMs: 20 }).sampleOnce(), {
                repository,
                store,
                platform: fakePlatform(),
                clients,
                logger,
            })
        )

        const allRows = writes.flat()
        expect(
            allRows.filter((row) => row.metric === CONTAINER_CPU_METRIC)
        ).toHaveLength(1)
        expect(
            allRows.filter((row) => row.metric === CONTAINER_MEMORY_METRIC)
        ).toHaveLength(1)
        expect(finished).toHaveLength(1)
        expect(finished[0]?.sampledContainers).toBe(1)
        expect(finished[0]?.writtenSamples).toBe(allRows.length)
        expect(finished[0]?.error).toBeNull()
        const warns = logs.filter((entry) => entry.level === 'Warn')
        expect(warns).toHaveLength(1)
        expect(warns[0]?.message).toContain(
            'container metrics stream timed out'
        )
        expect(warns[0]?.message).toContain('sampled 1 of 2')
        expect(warns[0]?.message).toContain('partial samples')
    })

    it('logs a live stream that ends early and returns the rows it saw', async () => {
        const { repository, finished } = fakeRepository(true)
        const { store } = fakeStore()
        const { logs, logger } = captureLogs()
        const events = new Observable<DockerRuntimeEvent>((subscriber) => {
            subscriber.complete()
        })
        const clients = fakeDockerClients(events)

        await Effect.runPromise(
            provideAll(sampler({ sampleWaitMs: 20 }).sampleOnce(), {
                repository,
                store,
                platform: fakePlatform(),
                clients,
                logger,
            })
        )

        expect(finished[0]?.sampledContainers).toBe(0)
        const warns = logs.filter((entry) => entry.level === 'Warn')
        expect(warns).toHaveLength(1)
        expect(warns[0]?.message).toContain(
            'container metrics stream ended early'
        )
        expect(warns[0]?.message).toContain('sampled 0 of 2')
    })

    it('propagates an unexpected stream failure into one aggregate warning and the finish record', async () => {
        const { repository, finished } = fakeRepository(true)
        const { store, writes } = fakeStore()
        const { logs, logger } = captureLogs()
        const events = new Observable<DockerRuntimeEvent>((subscriber) => {
            subscriber.error(new Error('stream exploded'))
        })
        const clients = fakeDockerClients(events)

        await Effect.runPromise(
            provideAll(sampler({ sampleWaitMs: 20 }).sampleOnce(), {
                repository,
                store,
                platform: fakePlatform(),
                clients,
                logger,
            })
        )

        expect(writes.length).toBeGreaterThan(0)
        expect(finished).toHaveLength(1)
        expect(finished[0]?.success).toBe(true)
        expect(finished[0]?.error).toContain(
            'container metrics unavailable'
        )
        expect(finished[0]?.error).toContain('stream exploded')
        const warns = logs.filter((entry) => entry.level === 'Warn')
        expect(warns).toHaveLength(1)
        expect(warns[0]?.message).toContain('source=container')
        expect(warns[0]?.message).toContain('stream exploded')
    })
})

describe('container metric naming', () => {
    it('names the container series the sampler emits', () => {
        expect(CONTAINER_CPU_METRIC).toBe('container.cpu')
    })
})
