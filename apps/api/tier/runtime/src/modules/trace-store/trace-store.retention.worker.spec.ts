import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { TraceStoreRepository } from './trace-store.ports'
import {
    OTLP_TRACE_RETENTION_LEASE,
    TraceRetentionWorker,
    resolveTraceRetentionWorkerConfig,
} from './trace-store.retention.worker'
import type { TraceStoreRepositoryShape } from './trace-store.rules'
import { TraceStoreService } from './trace-store.service'

const NOW = new Date('2026-12-16T12:00:00.000Z')

function fakeLeader(options: {
    readonly acquired?: boolean
    readonly fail?: string
}) {
    return {
        tryAcquire: (lease: string) => {
            expect(lease).toBe(OTLP_TRACE_RETENTION_LEASE)
            return options.fail === undefined
                ? Effect.succeed(options.acquired ?? true)
                : Effect.fail(new Error(options.fail))
        },
    }
}

function repositoryOf(
    calls: Array<{ cutoff: Date; limit: number }>
): TraceStoreRepositoryShape {
    return {
        insertSpans: async () => 0,
        insertAudit: async () => undefined,
        pruneOlderThan: async (cutoff, limit) => {
            calls.push({ cutoff, limit })
            return { spans: 7, audits: 3 }
        },
    }
}

async function tickWorker(options: {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly leader?: ReturnType<typeof fakeLeader>
    readonly now?: Date
    readonly calls?: Array<{ cutoff: Date; limit: number }>
}) {
    const calls = options.calls ?? []
    const worker = new TraceRetentionWorker.live({
        env: { OTLP_TRACE_RETENTION_DAYS: '14', ...options.env },
        now: () => NOW,
    })
    const service = new TraceStoreService.live({
        now: () => NOW,
        env: { OTLP_TRACE_RETENTION_DAYS: '14' },
    })
    return Effect.runPromise(
        worker
            .tick(options.now === undefined ? undefined : { now: options.now })
            .pipe(
                Effect.provideService(TraceStoreService, service),
                Effect.provideService(
                    TraceStoreRepository,
                    repositoryOf(calls)
                ),
                Effect.provideService(
                    ControlPlaneLeaderService,
                    options.leader ?? (fakeLeader({}) as never)
                )
            )
    )
}

describe('TraceRetentionWorker', () => {
    it('resolves env config and defaults to enabled with 6h interval', () => {
        expect(resolveTraceRetentionWorkerConfig({})).toEqual({
            enabled: true,
            intervalMs: 21_600_000,
            retentionDays: 30,
        })
        expect(
            resolveTraceRetentionWorkerConfig({
                OTLP_TRACE_RETENTION_ENABLED: 'false',
                OTLP_TRACE_RETENTION_INTERVAL_MS: '60000',
                OTLP_TRACE_RETENTION_DAYS: '7',
            })
        ).toEqual({
            enabled: false,
            intervalMs: 60_000,
            retentionDays: 7,
        })
    })

    it('skips when disabled without touching the lease or store', async () => {
        const result = await tickWorker({
            env: { OTLP_TRACE_RETENTION_ENABLED: 'false' },
        })
        expect(result).toEqual({
            ran: false,
            skipped: true,
            reason: 'disabled',
            result: null,
            error: null,
        })
    })

    it('skips when another replica holds the retention lease', async () => {
        const calls: Array<{ cutoff: Date; limit: number }> = []
        const result = await tickWorker({
            leader: fakeLeader({ acquired: false }),
            calls,
        })
        expect(result).toMatchObject({
            ran: false,
            skipped: true,
            reason: 'lease_held',
            result: null,
        })
        expect(calls).toEqual([])
    })

    it('prunes with the configured retention window when lease acquired', async () => {
        const calls: Array<{ cutoff: Date; limit: number }> = []
        const result = await tickWorker({ calls })
        expect(result).toEqual({
            ran: true,
            skipped: false,
            reason: null,
            result: {
                cutoff: new Date(NOW.getTime() - 14 * 86_400_000),
                retentionDays: 14,
                spansDeleted: 7,
                auditsDeleted: 3,
            },
            error: null,
        })
        expect(calls).toEqual([
            {
                cutoff: new Date(NOW.getTime() - 14 * 86_400_000),
                limit: 5_000,
            },
        ])
    })

    it('returns an error result when the lease service fails', async () => {
        const result = await tickWorker({
            leader: fakeLeader({ fail: 'db unavailable' }),
        })
        expect(result).toEqual({
            ran: false,
            skipped: false,
            reason: null,
            result: null,
            error: 'db unavailable',
        })
    })

    it('returns an error result when the repository prune fails', async () => {
        const worker = new TraceRetentionWorker.live({
            env: {},
            now: () => NOW,
        })
        const result = await Effect.runPromise(
            worker.tick({ now: NOW }).pipe(
                Effect.provideService(
                    TraceStoreService,
                    new TraceStoreService.live({
                        now: () => NOW,
                        env: {},
                    })
                ),
                Effect.provideService(TraceStoreRepository, {
                    insertSpans: async () => 0,
                    insertAudit: async () => undefined,
                    pruneOlderThan: async () => {
                        throw new Error('prune failed')
                    },
                }),
                Effect.provideService(
                    ControlPlaneLeaderService,
                    fakeLeader({}) as never
                )
            )
        )
        expect(result.ran).toBe(false)
        expect(result.error).toBe('The persisted trace store is unavailable')
    })
})
