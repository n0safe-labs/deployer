import { logger as sharedLogger } from '@n0safe-labs/logger'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePoolMetricsService } from './database-pool-metrics.service'

import type { PgClient } from '@effect/sql-pg/PgClient'

type PoolStatsInput = {
    idle?: number
    used?: number
    acquiring?: number
    pending?: number
    min?: number
    max?: number
}

function fakePool(stats: PoolStatsInput): Pick<PgClient, 'poolStats'> {
    return {
        poolStats: Effect.succeed({
            idle: 0,
            used: 0,
            acquiring: 0,
            pending: 0,
            min: 0,
            max: 10,
            ...stats,
        }),
    } as unknown as Pick<PgClient, 'poolStats'>
}

function mutablePool(initial: PoolStatsInput) {
    let stats = {
        idle: initial.idle ?? 0,
        used: initial.used ?? 0,
        acquiring: initial.acquiring ?? 0,
        pending: initial.pending ?? 0,
        min: initial.min ?? 0,
        max: initial.max ?? 10,
    }
    const source = {
        get poolStats() {
            return Effect.succeed(stats)
        },
    } as unknown as Pick<PgClient, 'poolStats'>
    return {
        source,
        update(next: PoolStatsInput) {
            stats = {
                idle: next.idle ?? stats.idle,
                used: next.used ?? stats.used,
                acquiring: next.acquiring ?? stats.acquiring,
                pending: next.pending ?? stats.pending,
                min: next.min ?? stats.min,
                max: next.max ?? stats.max,
            }
        },
    }
}

function failingPool(
    poolStats: () => Effect.Effect<unknown, unknown>
): Pick<PgClient, 'poolStats'> {
    return {
        get poolStats() {
            return poolStats()
        },
    } as unknown as Pick<PgClient, 'poolStats'>
}

function logger() {
    return {
        warn: vi.fn<(message: string) => void>(),
        debug: vi.fn<(message: string) => void>(),
    }
}

describe('DatabasePoolMetricsService', () => {
    it('reports total/idle/waiting/max for both pools from poolStats', async () => {
        const main = fakePool({
            idle: 2,
            used: 2,
            acquiring: 0,
            pending: 1,
            max: 10,
        })
        const background = fakePool({
            idle: 0,
            used: 2,
            acquiring: 0,
            pending: 0,
            max: 2,
        })
        const service = new DatabasePoolMetricsService.live(main, background)

        await Effect.runPromise(service.sampleOnce())

        expect(service.snapshot()).toEqual({
            main: { total: 4, idle: 2, waiting: 1, max: 10 },
            background: { total: 2, idle: 0, waiting: 0, max: 2 },
            connects: 0,
            removes: 0,
        })
    })

    it('counts acquiring connections in total and pending as waiting', async () => {
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                idle: 1,
                used: 2,
                acquiring: 3,
                pending: 4,
                max: 10,
            }),
            undefined
        )

        await Effect.runPromise(service.sampleOnce())

        expect(service.snapshot().main).toEqual({
            total: 6,
            idle: 1,
            waiting: 4,
            max: 10,
        })
    })

    it('keeps the connect/remove counters at zero', () => {
        const service = new DatabasePoolMetricsService.live(
            fakePool({}),
            fakePool({})
        )

        expect(service.snapshot()).toEqual({
            main: null,
            background: null,
            connects: 0,
            removes: 0,
        })
    })

    it('logs one merged warning for a waiting+saturated pool with all counters', async () => {
        const warn = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                used: 9,
                acquiring: 1,
                idle: 0,
                pending: 3,
                max: 10,
            }),
            fakePool({}),
            10_000,
            warn
        )

        await Effect.runPromise(service.sampleOnce())

        expect(warn.warn).toHaveBeenCalledTimes(1)
        const message = warn.warn.mock.calls[0]?.[0] ?? ''
        expect(message).toContain('[db-pool:main] saturated')
        expect(message).toContain('3 client(s) waiting')
        expect(message).toContain('total=10')
        expect(message).toContain('idle=0')
        expect(message).toContain('waiting=3')
        expect(message).toContain('max=10')
        expect(warn.debug).not.toHaveBeenCalled()
    })

    it('logs saturation even when nothing is waiting', async () => {
        const warn = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({}),
            fakePool({
                idle: 0,
                used: 2,
                acquiring: 0,
                pending: 0,
                max: 2,
            }),
            10_000,
            warn
        )

        await Effect.runPromise(service.sampleOnce())

        const messages = warn.warn.mock.calls.map(([message]) => message)
        expect(messages).toHaveLength(1)
        expect(messages[0]).toContain('[db-pool:background] saturated')
        expect(messages[0]).toContain('waiting=0')
        expect(messages[0]).toContain('max=2')
    })

    it('logs an at-max pool with idle connections at debug on transition only', async () => {
        const log = logger()
        const pool = mutablePool({
            idle: 9,
            used: 1,
            acquiring: 0,
            pending: 0,
            max: 10,
        })
        const service = new DatabasePoolMetricsService.live(
            pool.source,
            undefined,
            10_000,
            log
        )

        await Effect.runPromise(service.sampleOnce())
        expect(log.warn).not.toHaveBeenCalled()
        expect(log.debug).toHaveBeenCalledTimes(1)
        expect(log.debug.mock.calls[0]?.[0]).toContain(
            '[db-pool:main] at max size with idle connections'
        )

        // Repeated samples in the same state stay quiet (no periodic spam).
        await Effect.runPromise(service.sampleOnce())
        expect(log.debug).toHaveBeenCalledTimes(1)

        // Leaving and re-entering the state logs the transition again.
        pool.update({ idle: 5, used: 0 })
        await Effect.runPromise(service.sampleOnce())
        pool.update({ idle: 9, used: 1 })
        await Effect.runPromise(service.sampleOnce())
        expect(log.debug).toHaveBeenCalledTimes(2)
        expect(log.warn).not.toHaveBeenCalled()
    })

    it('warns once for a client waiting below the ceiling', async () => {
        const log = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                idle: 0,
                used: 5,
                acquiring: 0,
                pending: 1,
                max: 10,
            }),
            fakePool({}),
            10_000,
            log
        )

        await Effect.runPromise(service.sampleOnce())

        expect(log.warn).toHaveBeenCalledTimes(1)
        const message = log.warn.mock.calls[0]?.[0] ?? ''
        expect(message).toContain('[db-pool:main] 1 client(s) waiting')
        expect(message).toContain('total=5')
        expect(message).toContain('idle=0')
        expect(message).toContain('waiting=1')
        expect(message).toContain('max=10')
        expect(message).not.toContain('saturated')
        expect(log.debug).not.toHaveBeenCalled()
    })

    it('deduplicates repeated samples in one state and re-warns after a transition', async () => {
        const log = logger()
        const pool = mutablePool({
            idle: 0,
            used: 5,
            acquiring: 0,
            pending: 1,
            max: 10,
        })
        const service = new DatabasePoolMetricsService.live(
            pool.source,
            undefined,
            10_000,
            log
        )

        await Effect.runPromise(service.sampleOnce())
        await Effect.runPromise(service.sampleOnce())
        pool.update({ pending: 2 })
        await Effect.runPromise(service.sampleOnce())
        expect(log.warn).toHaveBeenCalledTimes(1)

        // Recovery is silent but leaves the waiting state...
        pool.update({ idle: 5, used: 0, pending: 0 })
        await Effect.runPromise(service.sampleOnce())
        expect(log.warn).toHaveBeenCalledTimes(1)
        expect(log.debug).not.toHaveBeenCalled()

        // ...so re-entering it warns again.
        pool.update({ idle: 0, used: 5, pending: 1 })
        await Effect.runPromise(service.sampleOnce())
        expect(log.warn).toHaveBeenCalledTimes(2)
    })

    it('stays silent for a healthy pool', async () => {
        const warn = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                idle: 1,
                used: 0,
                acquiring: 0,
                pending: 0,
                max: 10,
            }),
            fakePool({
                idle: 0,
                used: 0,
                acquiring: 0,
                pending: 0,
                max: 2,
            }),
            10_000,
            warn
        )

        await Effect.runPromise(service.sampleOnce())

        expect(warn.warn).not.toHaveBeenCalled()
        expect(warn.debug).not.toHaveBeenCalled()
    })

    it('stays completely silent across repeated samples of a stable healthy pool', async () => {
        const log = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                idle: 5,
                used: 3,
                acquiring: 0,
                pending: 0,
                max: 10,
            }),
            fakePool({
                idle: 1,
                used: 0,
                acquiring: 0,
                pending: 0,
                max: 2,
            }),
            10_000,
            log
        )

        for (let i = 0; i < 100; i += 1) {
            await Effect.runPromise(service.sampleOnce())
        }

        expect(log.warn).not.toHaveBeenCalled()
        expect(log.debug).not.toHaveBeenCalled()
    })

    it('keeps a single warning across repeated saturated samples', async () => {
        const log = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                idle: 0,
                used: 9,
                acquiring: 1,
                pending: 3,
                max: 10,
            }),
            undefined,
            10_000,
            log
        )

        for (let i = 0; i < 100; i += 1) {
            await Effect.runPromise(service.sampleOnce())
        }

        expect(log.warn).toHaveBeenCalledTimes(1)
        expect(log.warn.mock.calls[0]?.[0]).toContain('[db-pool:main] saturated')
        expect(log.debug).not.toHaveBeenCalled()
    })

    it('logs no periodic summary across healthy and at-max-idle transitions', async () => {
        const log = logger()
        const pool = mutablePool({
            idle: 5,
            used: 0,
            acquiring: 0,
            pending: 0,
            max: 10,
        })
        const service = new DatabasePoolMetricsService.live(
            pool.source,
            undefined,
            10_000,
            log
        )

        // healthy: silent
        await Effect.runPromise(service.sampleOnce())
        expect(log.warn).not.toHaveBeenCalled()
        expect(log.debug).not.toHaveBeenCalled()

        // healthy -> at-max-idle: one debug transition
        pool.update({ idle: 9, used: 1 })
        await Effect.runPromise(service.sampleOnce())
        expect(log.debug).toHaveBeenCalledTimes(1)

        // repeated at-max-idle samples: no periodic summary
        for (let i = 0; i < 20; i += 1) {
            await Effect.runPromise(service.sampleOnce())
        }
        expect(log.debug).toHaveBeenCalledTimes(1)

        // at-max-idle -> healthy: silent
        pool.update({ idle: 5, used: 0 })
        await Effect.runPromise(service.sampleOnce())
        expect(log.debug).toHaveBeenCalledTimes(1)

        // healthy -> at-max-idle: second transition
        pool.update({ idle: 9, used: 1 })
        await Effect.runPromise(service.sampleOnce())
        expect(log.debug).toHaveBeenCalledTimes(2)
        for (let i = 0; i < 20; i += 1) {
            await Effect.runPromise(service.sampleOnce())
        }
        expect(log.debug).toHaveBeenCalledTimes(2)
        expect(log.warn).not.toHaveBeenCalled()
    })

    it('uses the shared scoped logger by default', async () => {
        const log = logger()
        const scope = vi
            .spyOn(sharedLogger, 'scope')
            .mockReturnValue(log as never)
        try {
            const service = new DatabasePoolMetricsService.live(
                fakePool({
                    idle: 0,
                    used: 10,
                    acquiring: 0,
                    pending: 0,
                    max: 10,
                }),
                undefined,
                10_000
            )

            await Effect.runPromise(service.sampleOnce())

            expect(scope).toHaveBeenCalledWith('DatabasePoolMetrics')
            expect(log.warn).toHaveBeenCalledTimes(1)
            expect(log.warn.mock.calls[0]?.[0]).toContain(
                '[db-pool:main] saturated'
            )
        } finally {
            scope.mockRestore()
        }
    })

    it('never throws when a stats source fails or throws', async () => {
        const service = new DatabasePoolMetricsService.live(
            failingPool(() => Effect.fail(new Error('torn down'))),
            failingPool(() => {
                throw new Error('torn down')
            }),
            10_000,
            logger()
        )

        await expect(
            Effect.runPromise(service.sampleOnce())
        ).resolves.toBeUndefined()
        expect(service.snapshot()).toEqual({
            main: null,
            background: null,
            connects: 0,
            removes: 0,
        })
    })

    it('keeps the previous sample when a later stats read fails', async () => {
        let fail = false
        const pool = failingPool(() =>
            fail
                ? Effect.fail(new Error('torn down'))
                : Effect.succeed({
                      idle: 1,
                      used: 1,
                      acquiring: 0,
                      pending: 0,
                      min: 0,
                      max: 10,
                  })
        )
        const service = new DatabasePoolMetricsService.live(
            pool,
            undefined,
            10_000,
            logger()
        )

        await Effect.runPromise(service.sampleOnce())
        fail = true
        await Effect.runPromise(service.sampleOnce())

        expect(service.snapshot().main).toEqual({
            total: 2,
            idle: 1,
            waiting: 0,
            max: 10,
        })
    })
})
