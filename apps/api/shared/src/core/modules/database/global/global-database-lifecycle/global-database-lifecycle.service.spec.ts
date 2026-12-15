import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    BACKGROUND_POOL_SIZING,
    POOL_SIZING,
    resolveUrlPool,
} from '../global-database.module'

import { GlobalDatabasePoolLifecycle } from './global-database-lifecycle.service'

import type { Client, Pool } from 'pg'

function fakePool(end: () => Promise<void> = () => Promise.resolve()): Pool {
    return { end: vi.fn(end) } as unknown as Pool
}

/** The config the pool would hand a NEW connection; building it does not connect. */
function connectionOptions(pool: Pool): string | undefined {
    const ClientConstructor = pool.options.Client as unknown as new () => Client
    // `connectionParameters` is runtime state, not part of the public pg types.
    const client = new ClientConstructor() as unknown as {
        readonly connectionParameters?: { readonly options?: string }
    }
    return client.connectionParameters?.options
}

describe('GlobalDatabasePoolLifecycle', () => {
    it('closes BOTH the request pool and the background pool', async () => {
        const pool = fakePool()
        const backgroundPool = fakePool()

        await Effect.runPromise(
            new GlobalDatabasePoolLifecycle.live(
                pool,
                backgroundPool
            ).onModuleDestroy()
        )

        expect(pool.end).toHaveBeenCalledTimes(1)
        expect(backgroundPool.end).toHaveBeenCalledTimes(1)
    })

    it('reports both close failures without throwing', async () => {
        const pool = fakePool(() => Promise.reject(new Error('main down')))
        const backgroundPool = fakePool(() =>
            Promise.reject(new Error('background down'))
        )

        await expect(
            Effect.runPromise(
                new GlobalDatabasePoolLifecycle.live(
                    pool,
                    backgroundPool
                ).onModuleDestroy()
            )
        ).resolves.toBeUndefined()

        expect(pool.end).toHaveBeenCalledTimes(1)
        expect(backgroundPool.end).toHaveBeenCalledTimes(1)
    })

    it('is a no-op when neither pool was created', async () => {
        await expect(
            Effect.runPromise(
                new GlobalDatabasePoolLifecycle.live(
                    undefined
                ).onModuleDestroy()
            )
        ).resolves.toBeUndefined()
    })
})

describe('global database pool sizing', () => {
    const resolve = () => 'postgresql://user:pass@localhost:5432/deployer'

    it('builds the request pool with max 10 and a 15 s statement timeout', async () => {
        const pool = resolveUrlPool(resolve, POOL_SIZING)
        try {
            expect(pool.options.max).toBe(10)
            expect(pool.options.min).toBe(0)
            expect(pool.options.connectionTimeoutMillis).toBe(15_000)
            expect(pool.options.idleTimeoutMillis).toBe(300_000)
            expect(connectionOptions(pool)).toBe('-c statement_timeout=15000')
        } finally {
            await pool.end()
        }
    })

    it('builds the background pool with max 2, one warm connection and a 10 s statement timeout', async () => {
        const pool = resolveUrlPool(resolve, BACKGROUND_POOL_SIZING)
        try {
            expect(pool.options.max).toBe(2)
            expect(pool.options.min).toBe(1)
            expect(pool.options.connectionTimeoutMillis).toBe(5_000)
            expect(pool.options.idleTimeoutMillis).toBe(10_000)
            expect(connectionOptions(pool)).toBe('-c statement_timeout=10000')
        } finally {
            await pool.end()
        }
    })
})
