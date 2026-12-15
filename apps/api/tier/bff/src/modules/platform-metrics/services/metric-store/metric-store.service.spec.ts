import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { RetentionPolicyRow } from '@deployer/schema/global/platform/retention'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { OBSERVABILITY_ENV_DEFAULTS } from '../../observability/observability.env'
import {
    MetricStoreRepository,
    type MetricStoreRepositoryShape,
    type MetricSeriesBucket,
    type RollupWindow,
    type SeriesQuery,
} from '../../repositories/metric-store.repository'

import { MetricStoreService } from './metric-store.service'

const NOW = Date.parse('2026-06-01T12:00:00.000Z')
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

const ENV = {
    traceQueryUrl: null,
    sampleIntervalMs: OBSERVABILITY_ENV_DEFAULTS.sampleIntervalMs,
    rawRetentionHours: 48,
    rollupBucketSeconds: 300,
    rollupRetentionDays: 30,
    traceTimeoutMs: OBSERVABILITY_ENV_DEFAULTS.traceTimeoutMs,
}

function bucket(at: Date, value = 1): MetricSeriesBucket {
    return {
        at,
        min: value,
        max: value,
        avg: value,
        sum: value,
        samples: 1,
    }
}

function bucketsFrom(fromMs: number, count: number, stepMs = 60_000) {
    return Array.from({ length: count }, (_, index) =>
        bucket(new Date(fromMs + index * stepMs), index)
    )
}

type Recorder = {
    raw: SeriesQuery[]
    rollup: SeriesQuery[]
    upserts: RollupWindow[]
    prunedSamples: Date[]
    prunedRollups: Date[]
}

const policyRow = (
    scope: 'metric_samples' | 'metric_rollups',
    patch: Partial<RetentionPolicyRow> = {}
): RetentionPolicyRow => ({
    id: '11111111-1111-4111-8111-111111111111',
    scope,
    enabled: true,
    retentionDays: scope === 'metric_rollups' ? 30 : 2,
    retentionHours: scope === 'metric_samples' ? 48 : null,
    maxRows: null,
    updatedBy: null,
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
    ...patch,
})

function fakeRepository(
    options: {
        raw?: readonly MetricSeriesBucket[]
        rollup?: readonly MetricSeriesBucket[]
        oldestSample?: Date | null
        oldestRollup?: Date | null
        policies?: readonly RetentionPolicyRow[]
    } = {}
): { repository: MetricStoreRepositoryShape; calls: Recorder } {
    const calls: Recorder = {
        raw: [],
        rollup: [],
        upserts: [],
        prunedSamples: [],
        prunedRollups: [],
    }
    const repository: MetricStoreRepositoryShape = {
        insertSamples: () => Effect.succeed(0),
        queryRawSeries: (input) => {
            calls.raw.push(input)
            return Effect.succeed(options.raw ?? [])
        },
        queryRollupSeries: (input) => {
            calls.rollup.push(input)
            return Effect.succeed(options.rollup ?? [])
        },
        oldestSampleAt: () => Effect.succeed(options.oldestSample ?? null),
        newestSampleAt: () => Effect.succeed(null),
        oldestRollupAt: () => Effect.succeed(options.oldestRollup ?? null),
        readRetentionPolicies: () => Effect.succeed(options.policies ?? []),
        listCatalog: () =>
            Effect.succeed([
                {
                    name: 'platform.deployments',
                    kind: 'gauge' as const,
                    seriesCount: 2,
                    oldestAt: new Date(NOW - HOUR),
                    newestAt: new Date(NOW),
                },
            ]),
        listServices: () => Effect.succeed([{ id: 'svc-1', name: 'api' }]),
        upsertRollups: (input) => {
            calls.upserts.push(input)
            return Effect.succeed(undefined)
        },
        pruneSamples: (before) => {
            calls.prunedSamples.push(before)
            return Effect.succeed(undefined)
        },
        pruneRollups: (before) => {
            calls.prunedRollups.push(before)
            return Effect.succeed(undefined)
        },
        readIngestState: () => Effect.succeed(null),
        claimIngestLease: () => Effect.succeed(true),
        finishIngest: () => Effect.succeed(undefined),
        readsForEvaluator: () => Effect.succeed([]),
        listDashboards: () => Effect.succeed([]),
        createDashboard: () => Effect.die('not used'),
        updateDashboard: () => Effect.succeed(null),
        deleteDashboard: () => Effect.succeed(false),
    }
    return { repository, calls }
}

function service(
    env: typeof ENV = ENV
): InstanceType<typeof MetricStoreService.live> {
    return new MetricStoreService.live({ env, now: () => new Date(NOW) })
}

function run<A, E>(
    repository: MetricStoreRepositoryShape,
    effect: Effect.Effect<A, E, MetricStoreRepository | DatabasePort>
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(MetricStoreRepository, repository),
            Effect.provideService(DatabasePort, {} as never)
        )
    )
}

describe('MetricStoreService.querySeries', () => {
    it('reports none for an empty answer and never synthesizes a point', async () => {
        const { repository, calls } = fakeRepository({
            oldestSample: new Date(NOW - 50 * HOUR),
        })
        const result = await run(
            repository,
            service().querySeries({
                metric: 'container.cpu',
                serviceId: null,
                from: new Date(NOW - HOUR).toISOString(),
                to: new Date(NOW).toISOString(),
                stepSeconds: 60,
            })
        )
        expect(calls.raw).toHaveLength(1)
        expect(calls.rollup).toHaveLength(0)
        expect(result.points).toEqual([])
        expect(result.coverage).toBe('none')
        expect(result.source).toBe('raw')
        expect(result.expectedBuckets).toBe(60)
        expect(result.returnedBuckets).toBe(0)
        expect(result.retentionFrom).toBe(
            new Date(NOW - 50 * HOUR).toISOString()
        )
    })

    it('omits an absent bucket instead of filling a zero', async () => {
        const { repository } = fakeRepository({
            raw: [bucket(new Date(NOW - 60_000), 42)],
        })
        const result = await run(
            repository,
            service().querySeries({
                metric: 'container.cpu',
                serviceId: null,
                from: new Date(NOW - HOUR).toISOString(),
                to: new Date(NOW).toISOString(),
                stepSeconds: 60,
            })
        )
        expect(result.points).toHaveLength(1)
        expect(result.points[0]?.avg).toBe(42)
        expect(result.coverage).toBe('partial')
    })

    it('is complete when the expected buckets all returned', async () => {
        const from = NOW - HOUR
        const { repository } = fakeRepository({
            raw: bucketsFrom(from, 60),
        })
        const result = await run(
            repository,
            service().querySeries({
                metric: 'container.cpu',
                serviceId: null,
                from: new Date(from).toISOString(),
                to: new Date(NOW).toISOString(),
                stepSeconds: 60,
            })
        )
        expect(result.returnedBuckets).toBe(60)
        expect(result.coverage).toBe('complete')
    })

    it('clamps the window to raw retention and reports partial', async () => {
        const { repository, calls } = fakeRepository({
            oldestSample: new Date(NOW - 50 * HOUR),
            raw: bucketsFrom(NOW - 48 * HOUR, 10, 60_000),
        })
        const result = await run(
            repository,
            service().querySeries({
                metric: 'container.cpu',
                serviceId: 'svc-1',
                from: new Date(NOW - 72 * HOUR).toISOString(),
                to: new Date(NOW).toISOString(),
                stepSeconds: 60,
            })
        )
        const cutoff = new Date(NOW - 48 * HOUR)
        expect(calls.raw[0]?.from).toEqual(cutoff)
        expect(result.from).toBe(cutoff.toISOString())
        expect(result.coverage).toBe('partial')
        expect(result.expectedBuckets).toBe(72 * 60)
    })

    it('uses rollups for a window older than raw retention', async () => {
        const { repository, calls } = fakeRepository({
            oldestRollup: new Date(NOW - 30 * DAY),
            rollup: [bucket(new Date(NOW - 9 * DAY), 3)],
        })
        const result = await run(
            repository,
            service().querySeries({
                metric: 'platform.deployments',
                serviceId: null,
                from: new Date(NOW - 10 * DAY).toISOString(),
                to: new Date(NOW - 9 * DAY).toISOString(),
                stepSeconds: 300,
            })
        )
        expect(calls.rollup).toHaveLength(1)
        expect(calls.raw).toHaveLength(0)
        expect(result.source).toBe('rollup')
        expect(result.points).toHaveLength(1)
    })

    it('uses rollups when the requested step is at least the rollup bucket', async () => {
        const { repository, calls } = fakeRepository({
            oldestRollup: new Date(NOW - 30 * DAY),
        })
        const result = await run(
            repository,
            service().querySeries({
                metric: 'container.cpu',
                serviceId: null,
                from: new Date(NOW - HOUR).toISOString(),
                to: new Date(NOW).toISOString(),
                stepSeconds: 600,
            })
        )
        expect(calls.rollup).toHaveLength(1)
        expect(calls.raw).toHaveLength(0)
        expect(result.expectedBuckets).toBe(6)
    })

    it('chooses a step when the caller did not pin one', async () => {
        const { repository } = fakeRepository()
        const result = await run(
            repository,
            service().querySeries({
                metric: 'container.cpu',
                serviceId: null,
                from: new Date(NOW - HOUR).toISOString(),
                to: new Date(NOW).toISOString(),
                stepSeconds: null,
            })
        )
        expect(result.stepSeconds).toBe(12)
        expect(result.expectedBuckets).toBe(300)
    })

    it('answers an inverted window with none, without querying', async () => {
        const { repository, calls } = fakeRepository()
        const result = await run(
            repository,
            service().querySeries({
                metric: 'container.cpu',
                serviceId: null,
                from: new Date(NOW).toISOString(),
                to: new Date(NOW - HOUR).toISOString(),
                stepSeconds: 60,
            })
        )
        expect(calls.raw).toHaveLength(0)
        expect(result.coverage).toBe('none')
        expect(result.source).toBe('none')
    })
})

describe('MetricStoreService.catalog and status', () => {
    it('maps the catalog and a live lease', async () => {
        const { repository } = fakeRepository()
        const catalog = await run(repository, service().catalog())
        expect(catalog.metrics[0]).toEqual({
            name: 'platform.deployments',
            kind: 'gauge',
            seriesCount: 2,
            oldestAt: new Date(NOW - HOUR).toISOString(),
            newestAt: new Date(NOW).toISOString(),
        })
        expect(catalog.services).toEqual([{ id: 'svc-1', name: 'api' }])
        expect(catalog.generatedAt).toBe(new Date(NOW).toISOString())
    })

    it('surfaces the ingest error verbatim and reports a held lease', async () => {
        const repository: MetricStoreRepositoryShape = {
            ...fakeRepository().repository,
            readIngestState: () =>
                Effect.succeed({
                    lastStartedAt: new Date(NOW - 30_000),
                    lastFinishedAt: new Date(NOW - 20_000),
                    lastSuccessAt: new Date(NOW - 20_000),
                    lastError: 'container metrics unavailable: HTTP 403',
                    sampledContainers: 0,
                    writtenSamples: 6,
                    leaseOwner: 'bff-1:42',
                    leaseExpiresAt: new Date(NOW + 30_000),
                }),
        }
        const status = await run(repository, service().status())
        expect(status.running).toBe(true)
        expect(status.lastError).toBe('container metrics unavailable: HTTP 403')
        expect(status.writtenSamples).toBe(6)
        expect(status.rawRetentionHours).toBe(48)
        expect(status.rollupBucketSeconds).toBe(300)
        expect(status.rollupRetentionDays).toBe(30)
    })
})

describe('MetricStoreService.maintain', () => {
    it('rolls up the recent window and prunes both retentions', async () => {
        const { repository, calls } = fakeRepository()
        await run(repository, service().maintain(new Date(NOW)))
        expect(calls.upserts).toEqual([
            {
                bucketSeconds: 300,
                from: new Date(NOW - 2 * HOUR),
                to: new Date(NOW - 10 * 60_000),
            },
        ])
        expect(calls.prunedSamples).toEqual([new Date(NOW - 48 * HOUR)])
        expect(calls.prunedRollups).toEqual([new Date(NOW - 30 * DAY)])
    })

    it('uses stored policy over the environment and parks disabled scopes', async () => {
        const { repository, calls } = fakeRepository({
            policies: [
                policyRow('metric_samples', {
                    retentionHours: 6,
                    retentionDays: 365,
                }),
                policyRow('metric_rollups', { enabled: false }),
            ],
        })
        await run(
            repository,
            service({ ...ENV, rawRetentionHours: 240 }).maintain(new Date(NOW))
        )
        expect(calls.prunedSamples).toEqual([new Date(NOW - 6 * HOUR)])
        expect(calls.prunedRollups).toEqual([])
    })

    it('reports an invalid stored policy error and keeps the safe fallback', async () => {
        const { repository, calls } = fakeRepository({
            policies: [
                policyRow('metric_samples', { retentionHours: 999 }),
                policyRow('metric_rollups', { retentionDays: 0 }),
            ],
        })
        const status = await run(repository, service().status())
        expect(status.configurationError).toContain(
            'retention_policies.metric_samples'
        )
        expect(status.rawRetentionHours).toBe(48)
        expect(status.rollupRetentionDays).toBe(30)
        expect(status.rawRetentionSource).toBe('policy')
        await run(repository, service().maintain(new Date(NOW)))
        expect(calls.prunedSamples).toEqual([new Date(NOW - 48 * HOUR)])
        expect(calls.prunedRollups).toEqual([new Date(NOW - 30 * DAY)])
    })
})

describe('MetricStoreService retention policy source', () => {
    it('reports stored policy values and source in status', async () => {
        const { repository } = fakeRepository({
            policies: [
                policyRow('metric_samples', { retentionHours: 12 }),
                policyRow('metric_rollups', { retentionDays: 90 }),
            ],
        })
        const status = await run(repository, service().status())
        expect(status.rawRetentionHours).toBe(12)
        expect(status.rawRetentionSource).toBe('policy')
        expect(status.rollupRetentionDays).toBe(90)
        expect(status.rollupRetentionSource).toBe('policy')
        expect(status.configurationError).toBeNull()
    })

    it('reports environment and default sources when no row exists', async () => {
        const { repository } = fakeRepository()
        const fromEnv = await run(
            repository,
            service({
                ...ENV,
                rawRetentionHours: 24,
                rollupRetentionDays: 45,
            }).status()
        )
        expect(fromEnv.rawRetentionHours).toBe(24)
        expect(fromEnv.rawRetentionSource).toBe('environment')
        expect(fromEnv.rollupRetentionDays).toBe(45)
        expect(fromEnv.rollupRetentionSource).toBe('environment')

        const previousRaw = process.env.OBSERVABILITY_RAW_RETENTION_HOURS
        const previousRollup = process.env.OBSERVABILITY_ROLLUP_RETENTION_DAYS
        delete process.env.OBSERVABILITY_RAW_RETENTION_HOURS
        delete process.env.OBSERVABILITY_ROLLUP_RETENTION_DAYS
        try {
            const byDefault = await run(
                repository,
                new MetricStoreService.live({
                    now: () => new Date(NOW),
                }).status()
            )
            expect(byDefault.rawRetentionHours).toBe(48)
            expect(byDefault.rawRetentionSource).toBe('default')
            expect(byDefault.rollupRetentionDays).toBe(30)
            expect(byDefault.rollupRetentionSource).toBe('default')
        } finally {
            if (previousRaw === undefined) {
                delete process.env.OBSERVABILITY_RAW_RETENTION_HOURS
            } else {
                process.env.OBSERVABILITY_RAW_RETENTION_HOURS = previousRaw
            }
            if (previousRollup === undefined) {
                delete process.env.OBSERVABILITY_ROLLUP_RETENTION_DAYS
            } else {
                process.env.OBSERVABILITY_ROLLUP_RETENTION_DAYS = previousRollup
            }
        }
    })

    it('uses policy raw retention in querySeries instead of env', async () => {
        const { repository, calls } = fakeRepository({
            oldestSample: new Date(NOW - 5 * HOUR),
            policies: [policyRow('metric_samples', { retentionHours: 4 })],
        })
        await run(
            repository,
            service({ ...ENV, rawRetentionHours: 240 }).querySeries({
                metric: 'container.cpu',
                serviceId: null,
                from: new Date(NOW - 10 * HOUR).toISOString(),
                to: new Date(NOW).toISOString(),
                stepSeconds: 60,
            })
        )
        expect(calls.raw[0]?.from).toEqual(new Date(NOW - 4 * HOUR))
    })
})
