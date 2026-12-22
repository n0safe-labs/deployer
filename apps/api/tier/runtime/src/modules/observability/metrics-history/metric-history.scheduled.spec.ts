import { PgDialect } from 'drizzle-orm/pg-core'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { MetricHistoryRepository } from './metric-history.repository'
import {
    METRIC_HISTORY_LEASE_HELD_REASON,
    resolveMetricHistoryConfig,
} from './metric-history.model'
import { MetricHistoryService } from './metric-history.service'
import { MetricHistoryWorker } from '../metric-history.worker'

const NOW = new Date('2026-12-15T12:00:00.000Z')

class FakeRepo {
    state = {
        id: 'metric-history',
        leaseOwner: null as string | null,
        leaseExpiresAt: null as Date | null,
        checkpoint: null as Record<string, unknown> | null,
        lastStartedAt: null as Date | null,
        lastFinishedAt: null as Date | null,
        lastSuccessAt: null as Date | null,
        lastError: null as string | null,
        updatedAt: new Date(0),
    }
    runs: Array<Record<string, unknown>> = []
    collectSamples = vi.fn(async () => 2)
    recomputeRollups = vi.fn(async () => 1)
    prune = vi.fn(async () => ({ raw: 1, rollups: 1 }))
    readRollupBuckets = vi.fn(async () => [])
    readRawBuckets = vi.fn(async () => [])
    claimCalls: Array<{ owner: string; now: Date; leaseMs: number }> = []
    releaseCalls: Array<{ owner: string; now: Date }> = []
    beginCalls: Array<{ owner: string; startedAt: Date }> = []
    finishCalls: Array<Record<string, unknown>> = []
    checkpointCalls: Array<Record<string, unknown>> = []

    async claimLease(input: { owner: string; now: Date; leaseMs: number }) {
        this.claimCalls.push(input)
        if (
            this.state.leaseOwner !== null &&
            this.state.leaseExpiresAt !== null &&
            this.state.leaseExpiresAt.getTime() > input.now.getTime()
        ) {
            return false
        }
        this.state.leaseOwner = input.owner
        this.state.leaseExpiresAt = new Date(
            input.now.getTime() + input.leaseMs
        )
        return true
    }

    async releaseLease(input: { owner: string; now: Date }) {
        this.releaseCalls.push(input)
        if (this.state.leaseOwner !== input.owner) return false
        this.state.leaseOwner = null
        this.state.leaseExpiresAt = null
        return true
    }

    async beginRun(input: { owner: string; startedAt: Date }) {
        this.beginCalls.push(input)
        this.state.lastStartedAt = input.startedAt
        return true
    }

    async getState() {
        return { ...this.state }
    }

    async saveCheckpoint(input: {
        owner: string
        checkpoint: Record<string, unknown>
        now: Date
    }) {
        this.checkpointCalls.push(input)
        this.state.checkpoint = input.checkpoint
        return true
    }

    async finishRun(
        input: Record<string, unknown> & { finishedAt: Date; status: string }
    ) {
        this.finishCalls.push(input)
        const run = {
            id: `run-${String(this.runs.length + 1)}`,
            ...input,
            createdAt: input.finishedAt,
        }
        this.runs.push(run)
        this.state.lastFinishedAt = input.finishedAt as Date
        if (input.status === 'succeeded') {
            this.state.lastSuccessAt = input.finishedAt
            this.state.lastError = null
        } else {
            this.state.lastError =
                (input.error as string | null | undefined) ??
                (input.status as string)
        }
        return run
    }
}

function serviceWith(repo: FakeRepo, options: Record<string, unknown> = {}) {
    return new MetricHistoryService.live(repo as never, {
        now: () => NOW,
        workerId: 'worker-1',
        env: {},
        ...options,
    })
}

describe('metric history scheduled tick', () => {
    it('claims the lease, runs collect/rollup/prune with env retention and persists checkpoint', async () => {
        const repo = new FakeRepo()
        const service = serviceWith(repo, {
            env: {
                OBSERVABILITY_METRIC_HISTORY_RAW_RETENTION_HOURS: '12',
                OBSERVABILITY_METRIC_HISTORY_ROLLUP_RETENTION_DAYS: '7',
                OBSERVABILITY_METRIC_HISTORY_BUCKET_SECONDS: '60',
                OBSERVABILITY_METRIC_HISTORY_BATCH_SIZE: '50',
                OBSERVABILITY_METRIC_HISTORY_LEASE_MS: '30000',
            },
        })
        const result = await Effect.runPromise(service.tick(NOW))
        expect(result).toMatchObject({
            status: 'succeeded',
            skipped: false,
            samples: 2,
            rollups: 1,
            prunedRaw: 1,
            prunedRollups: 1,
            error: null,
            runId: 'run-1',
        })
        expect(repo.claimCalls[0]).toEqual({
            owner: 'worker-1',
            now: NOW,
            leaseMs: 30000,
        })
        expect(repo.collectSamples).toHaveBeenCalledWith(
            expect.objectContaining({
                at: NOW,
                since: new Date(NOW.getTime() - 12 * 3_600_000),
                expiresAt: new Date(NOW.getTime() + 12 * 3_600_000),
                batchSize: 50,
            })
        )
        expect(repo.recomputeRollups).toHaveBeenCalledWith(
            expect.objectContaining({
                at: NOW,
                from: new Date(NOW.getTime() - 12 * 3_600_000),
                bucketSeconds: 60,
                expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
                batchSize: 50,
            })
        )
        expect(repo.prune).toHaveBeenCalledWith(
            expect.objectContaining({
                at: NOW,
                rawCutoff: new Date(NOW.getTime() - 12 * 3_600_000),
                rollupCutoff: new Date(NOW.getTime() - 7 * 86_400_000),
                batchSize: 50,
            })
        )
        expect(repo.checkpointCalls).toEqual([
            {
                owner: 'worker-1',
                checkpoint: {
                    lastObservedAt: NOW.toISOString(),
                    lastBucketStart: new Date(
                        Math.floor(NOW.getTime() / 60_000) * 60_000
                    ).toISOString(),
                },
                now: NOW,
            },
        ])
        expect(repo.finishCalls[0]).toMatchObject({
            status: 'succeeded',
            samples: 2,
            rollups: 1,
            prunedRaw: 1,
            prunedRollups: 1,
            error: null,
        })
        expect(repo.releaseCalls).toHaveLength(1)
        expect(repo.state.leaseOwner).toBeNull()
        expect(repo.state.lastSuccessAt?.getTime()).toBe(NOW.getTime())
    })

    it('skips honestly on a held lease without touching the run ledger or checkpoint', async () => {
        const repo = new FakeRepo()
        repo.state.leaseOwner = 'peer'
        repo.state.leaseExpiresAt = new Date(NOW.getTime() + 30_000)
        const service = serviceWith(repo)
        const result = await Effect.runPromise(service.tick(NOW))
        expect(result).toMatchObject({
            status: 'skipped',
            skipped: true,
            reason: METRIC_HISTORY_LEASE_HELD_REASON,
            runId: null,
            samples: 0,
            error: null,
        })
        expect(repo.collectSamples).not.toHaveBeenCalled()
        expect(repo.recomputeRollups).not.toHaveBeenCalled()
        expect(repo.prune).not.toHaveBeenCalled()
        expect(repo.beginCalls).toHaveLength(0)
        expect(repo.finishCalls).toHaveLength(0)
        expect(repo.checkpointCalls).toHaveLength(0)
        expect(repo.runs).toHaveLength(0)
        expect(repo.state.leaseOwner).toBe('peer')

        const legacy = await Effect.runPromise(service.collectOnce(NOW))
        expect(legacy).toEqual({
            skipped: true,
            status: 'skipped',
            reason: METRIC_HISTORY_LEASE_HELD_REASON,
            at: NOW.toISOString(),
        })
    })

    it('records partial/failed ledger outcomes honestly on step failure', async () => {
        const repo = new FakeRepo()
        repo.collectSamples.mockResolvedValueOnce(3)
        repo.recomputeRollups.mockRejectedValueOnce(new Error('rollup boom'))
        const service = serviceWith(repo)
        const partial = await Effect.runPromise(service.tick(NOW))
        expect(partial).toMatchObject({
            status: 'partial',
            samples: 3,
            rollups: 0,
            prunedRaw: 0,
            prunedRollups: 0,
            error: 'rollup boom',
        })
        expect(repo.prune).not.toHaveBeenCalled()
        expect(repo.checkpointCalls).toHaveLength(0)
        expect(repo.finishCalls[0]).toMatchObject({
            status: 'partial',
            samples: 3,
            rollups: 0,
            error: 'rollup boom',
        })
        expect(repo.state.lastSuccessAt).toBeNull()

        const repoFailed = new FakeRepo()
        repoFailed.collectSamples.mockRejectedValueOnce(new Error('db down'))
        const failed = await Effect.runPromise(
            serviceWith(repoFailed).tick(NOW)
        )
        expect(failed).toMatchObject({
            status: 'failed',
            samples: 0,
            rollups: 0,
            error: 'db down',
        })
        expect(repoFailed.recomputeRollups).not.toHaveBeenCalled()
        expect(repoFailed.prune).not.toHaveBeenCalled()
        expect(repoFailed.finishCalls[0]).toMatchObject({
            status: 'failed',
            error: 'db down',
        })
        expect(repoFailed.state.lastError).toBe('db down')
    })

    it('resumes from persisted checkpoint on the next tick', async () => {
        const repo = new FakeRepo()
        const checkpointAt = new Date(NOW.getTime() - 5 * 60_000)
        repo.state.checkpoint = {
            lastObservedAt: checkpointAt.toISOString(),
            lastBucketStart: checkpointAt.toISOString(),
        }
        const service = serviceWith(repo)
        await Effect.runPromise(service.tick(NOW))
        expect(repo.collectSamples).toHaveBeenCalledWith(
            expect.objectContaining({ since: checkpointAt })
        )
        expect(repo.recomputeRollups).toHaveBeenCalledWith(
            expect.objectContaining({ from: checkpointAt })
        )
        repo.collectSamples.mockClear()
        repo.recomputeRollups.mockClear()
        const next = new Date(NOW.getTime() + 60_000)
        await Effect.runPromise(service.tick(next))
        expect(repo.collectSamples).toHaveBeenCalledWith(
            expect.objectContaining({ since: NOW })
        )
        expect(repo.recomputeRollups).toHaveBeenCalledWith(
            expect.objectContaining({ from: NOW })
        )
    })
})

describe('metric history worker', () => {
    function runWorker(
        service: MetricHistoryServiceShapeLike,
        options: Record<string, unknown> = {}
    ) {
        const worker = new MetricHistoryWorker.live({
            env: {},
            now: () => NOW,
            ...options,
        })
        const context = Context.make(MetricHistoryService, service as never)
        return (
            effect: Effect.Effect<unknown, unknown, MetricHistoryService>
        ) => Effect.runPromise(effect.pipe(Effect.provide(context)) as never)
    }

    type MetricHistoryServiceShapeLike = {
        tick: (at?: Date) => Effect.Effect<unknown, unknown>
    }

    it('no-ops when disabled and logs without ticking', async () => {
        const tick = vi.fn(() => Effect.succeed({}))
        const run = runWorker({ tick } as never, {
            env: { OBSERVABILITY_METRIC_HISTORY_ENABLED: 'false' },
        })
        const result = await run(
            new MetricHistoryWorker.live({
                env: { OBSERVABILITY_METRIC_HISTORY_ENABLED: 'false' },
            }).tick({ now: NOW })
        )
        expect(result).toEqual({
            ran: false,
            skipped: true,
            reason: 'disabled',
            result: null,
            error: null,
        })
        expect(tick).not.toHaveBeenCalled()
        await expect(
            run(
                new MetricHistoryWorker.live({
                    env: { OBSERVABILITY_METRIC_HISTORY_ENABLED: 'false' },
                }).run()
            )
        ).resolves.toBeUndefined()
    })

    it('delegates ticks and catches service failures without crashing', async () => {
        const repo = new FakeRepo()
        const service = serviceWith(repo)
        const worker = new MetricHistoryWorker.live({
            env: {},
            now: () => NOW,
        })
        const context = Context.make(MetricHistoryService, service as never)
        const result = await Effect.runPromise(
            worker.tick({ now: NOW }).pipe(Effect.provide(context)) as never
        )
        expect(result).toMatchObject({
            ran: true,
            skipped: false,
            error: null,
        })
        expect(repo.runs).toHaveLength(1)

        const failing = {
            tick: () => Effect.fail(new Error('boom')),
        }
        const failingContext = Context.make(
            MetricHistoryService,
            failing as never
        )
        const failed = await Effect.runPromise(
            worker
                .tick({ now: NOW })
                .pipe(Effect.provide(failingContext)) as never
        )
        expect(failed).toMatchObject({
            ran: false,
            skipped: false,
            error: 'boom',
            result: null,
        })
    })

    it('resolves env retention/batch/lease config with defaults and clamps', () => {
        expect(resolveMetricHistoryConfig({})).toEqual({
            enabled: true,
            intervalMs: 60_000,
            batchSize: 1_000,
            leaseMs: 60_000,
            rawRetentionHours: 48,
            rollupRetentionDays: 30,
            bucketSeconds: 300,
        })
        expect(
            resolveMetricHistoryConfig({
                OBSERVABILITY_METRIC_HISTORY_ENABLED: 'false',
                OBSERVABILITY_METRIC_HISTORY_INTERVAL_MS: '5000',
                OBSERVABILITY_METRIC_HISTORY_BATCH_SIZE: '99999',
                OBSERVABILITY_METRIC_HISTORY_LEASE_MS: '120000',
                OBSERVABILITY_METRIC_HISTORY_RAW_RETENTION_HOURS: '6',
                OBSERVABILITY_METRIC_HISTORY_ROLLUP_RETENTION_DAYS: '14',
                OBSERVABILITY_METRIC_HISTORY_BUCKET_SECONDS: '60',
            })
        ).toEqual({
            enabled: false,
            intervalMs: 5_000,
            batchSize: 10_000,
            leaseMs: 120_000,
            rawRetentionHours: 6,
            rollupRetentionDays: 14,
            bucketSeconds: 60,
        })
    })
})

describe('metric history repository bounded SQL', () => {
    it('bounds prune batches and keeps raw/rollup cutoff and expiresAt predicates', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn(async (query: unknown) => {
                captured.push(query)
                return { rowCount: 1, rows: [] }
            }),
        }
        const repository = new MetricHistoryRepository({ db } as never)
        const rawCutoff = new Date(NOW.getTime() - 48 * 3_600_000)
        const rollupCutoff = new Date(NOW.getTime() - 30 * 86_400_000)
        const pruned = await repository.prune({
            at: NOW,
            rawCutoff,
            rollupCutoff,
            batchSize: 25,
        })
        expect(pruned).toEqual({ raw: 1, rollups: 1 })
        const dialect = new PgDialect()
        const rawSql = dialect.sqlToQuery(captured[0] as never)
        const rollupSql = dialect.sqlToQuery(captured[1] as never)
        expect(rawSql.sql).toContain('service_metric_samples')
        expect(rawSql.sql).toContain('observed_at <')
        expect(rawSql.sql).toContain('expires_at <')
        expect(rawSql.sql).toContain('LIMIT')
        expect(rawSql.params).toContain(rawCutoff)
        expect(rawSql.params).toContain(NOW)
        expect(rawSql.params).toContain(25)
        expect(rollupSql.sql).toContain('service_metric_rollups')
        expect(rollupSql.sql).toContain('bucket_start <')
        expect(rollupSql.sql).toContain('expires_at <')
        expect(rollupSql.params).toContain(rollupCutoff)
    })

    it('bounds recompute raw rows via CTE limit while preserving idempotent upsert', async () => {
        const captured: unknown[] = []
        const db = {
            execute: vi.fn(async (query: unknown) => {
                captured.push(query)
                return { rowCount: 1, rows: [] }
            }),
        }
        const repository = new MetricHistoryRepository({ db } as never)
        await repository.recomputeRollups({
            at: NOW,
            from: new Date(NOW.getTime() - 3_600_000),
            bucketSeconds: 300,
            expiresAt: new Date(NOW.getTime() + 86_400_000),
            batchSize: 40,
        })
        const compiled = new PgDialect().sqlToQuery(captured[0] as never)
        expect(compiled.sql).toContain('WITH windowed_samples AS')
        expect(compiled.sql).toContain('FROM windowed_samples AS sms')
        expect(compiled.sql).toContain(
            'ON CONFLICT (series_key, bucket_seconds, bucket_start) DO UPDATE'
        )
        expect(compiled.params).toContain(40)
        expect(compiled.params).toContain(300)
    })
})
