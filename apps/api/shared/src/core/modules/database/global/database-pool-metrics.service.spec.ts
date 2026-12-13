import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePoolMetricsService } from './database-pool-metrics.service'

import type { Pool } from 'pg'

type FakePool = {
    totalCount: number
    idleCount: number
    waitingCount: number
    options: { max?: number }
    on: (event: string, listener: () => void) => void
    listeners: Map<string, () => void>
}

function fakePool(
    overrides: Partial<Omit<FakePool, 'listeners' | 'on'>> = {}
): FakePool {
    const listeners = new Map<string, () => void>()
    return {
        totalCount: 0,
        idleCount: 0,
        waitingCount: 0,
        options: { max: 10 },
        ...overrides,
        listeners,
        on: (event, listener) => {
            listeners.set(event, listener)
        },
    }
}

function logger() {
    return {
        warn: vi.fn<(message: string) => void>(),
        debug: vi.fn<(message: string) => void>(),
    }
}

describe('DatabasePoolMetricsService', () => {
    it('reports total/idle/waiting/max for both pools', () => {
        const main = fakePool({
            totalCount: 4,
            idleCount: 2,
            waitingCount: 1,
            options: { max: 10 },
        })
        const background = fakePool({
            totalCount: 2,
            idleCount: 0,
            waitingCount: 0,
            options: { max: 2 },
        })
        const service = new DatabasePoolMetricsService.live(
            main as unknown as Pool,
            background as unknown as Pool
        )

        expect(service.snapshot()).toEqual({
            main: { total: 4, idle: 2, waiting: 1, max: 10 },
            background: { total: 2, idle: 0, waiting: 0, max: 2 },
            connects: 0,
            removes: 0,
        })
    })

    it('counts connect/remove events from both pools', () => {
        const main = fakePool()
        const background = fakePool()
        const service = new DatabasePoolMetricsService.live(
            main as unknown as Pool,
            background as unknown as Pool
        )

        main.listeners.get('connect')?.()
        main.listeners.get('connect')?.()
        background.listeners.get('connect')?.()
        main.listeners.get('remove')?.()

        expect(service.snapshot()).toMatchObject({
            connects: 3,
            removes: 1,
        })
    })

    it('logs a waiting pool with the counters', async () => {
        const warn = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                totalCount: 10,
                idleCount: 0,
                waitingCount: 3,
                options: { max: 10 },
            }) as unknown as Pool,
            fakePool() as unknown as Pool,
            10_000,
            warn
        )

        await Effect.runPromise(service.sampleOnce())

        const messages = warn.warn.mock.calls.map(([message]) => message)
        expect(
            messages.some((message) => message.includes('3 client(s) waiting'))
        ).toBe(true)
        expect(messages.some((message) => message.includes('saturated'))).toBe(
            true
        )
    })

    it('logs saturation even when nothing is waiting', async () => {
        const warn = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool() as unknown as Pool,
            fakePool({
                totalCount: 2,
                idleCount: 0,
                waitingCount: 0,
                options: { max: 2 },
            }) as unknown as Pool,
            10_000,
            warn
        )

        await Effect.runPromise(service.sampleOnce())

        const messages = warn.warn.mock.calls.map(([message]) => message)
        expect(messages).toHaveLength(1)
        expect(messages[0]).toContain('[db-pool:background] saturated')
    })

    it('logs an at-max pool with idle connections at debug, not warn', async () => {
        const log = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                totalCount: 10,
                idleCount: 9,
                waitingCount: 0,
                options: { max: 10 },
            }) as unknown as Pool,
            fakePool() as unknown as Pool,
            10_000,
            log
        )

        await Effect.runPromise(service.sampleOnce())

        expect(log.warn).not.toHaveBeenCalled()
        const messages = log.debug.mock.calls.map(([message]) => message)
        expect(
            messages.some((message) =>
                message.includes('at max size with idle connections')
            )
        ).toBe(true)
    })

    it('warns as soon as a client is waiting, below the ceiling too', async () => {
        const log = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                totalCount: 5,
                idleCount: 0,
                waitingCount: 1,
                options: { max: 10 },
            }) as unknown as Pool,
            fakePool() as unknown as Pool,
            10_000,
            log
        )

        await Effect.runPromise(service.sampleOnce())

        const messages = log.warn.mock.calls.map(([message]) => message)
        expect(
            messages.some((message) => message.includes('1 client(s) waiting'))
        ).toBe(true)
        expect(messages.some((message) => message.includes('saturated'))).toBe(
            false
        )
        expect(log.debug).not.toHaveBeenCalled()
    })

    it('stays silent for a healthy pool', async () => {
        const warn = logger()
        const service = new DatabasePoolMetricsService.live(
            fakePool({
                totalCount: 1,
                idleCount: 1,
                waitingCount: 0,
                options: { max: 10 },
            }) as unknown as Pool,
            fakePool({
                totalCount: 0,
                idleCount: 0,
                waitingCount: 0,
                options: { max: 2 },
            }) as unknown as Pool,
            10_000,
            warn
        )

        await Effect.runPromise(service.sampleOnce())

        expect(warn.warn).not.toHaveBeenCalled()
    })

    it('never throws when a counter accessor fails', async () => {
        const broken = {
            get totalCount(): number {
                throw new Error('torn down')
            },
            get idleCount(): number {
                throw new Error('torn down')
            },
            get waitingCount(): number {
                throw new Error('torn down')
            },
            get options(): { max: number } {
                throw new Error('torn down')
            },
            on: () => undefined,
        }
        const service = new DatabasePoolMetricsService.live(
            broken as unknown as Pool,
            undefined,
            10_000,
            logger()
        )

        expect(() => service.snapshot()).not.toThrow()
        await expect(
            Effect.runPromise(service.sampleOnce())
        ).resolves.toBeUndefined()
        expect(service.snapshot().main).toEqual({
            total: 0,
            idle: 0,
            waiting: 0,
            max: 0,
        })
    })
})
