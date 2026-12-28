import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabaseHandle } from './database-handle'
import { DatabaseNotInitialized, DatabaseUnhealthy } from './errors'

import type { SQLiteBunDatabase } from 'drizzle-orm/bun-sqlite'

const failureOf = async (effect: Effect.Effect<unknown, unknown>) => {
    const exit = await Effect.runPromiseExit(effect)
    return Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
}

describe('DatabaseHandle', () => {
    it('fails with DatabaseNotInitialized naming its owner before a connection exists', async () => {
        const handle = new DatabaseHandle('GlobalDatabase')
        expect(await Effect.runPromise(handle.isInitialized)).toBe(false)
        const failure = await failureOf(handle.db)
        expect(failure).toBeInstanceOf(DatabaseNotInitialized)
        expect((failure as DatabaseNotInitialized).publicMessage()).toBe(
            'GlobalDatabase has not been initialized yet'
        )
    })

    it('hands back the connection once set', async () => {
        const handle = new DatabaseHandle('X')
        const connection = { run: vi.fn() } as unknown as SQLiteBunDatabase
        await Effect.runPromise(handle.init(connection))
        expect(await Effect.runPromise(handle.db)).toBe(connection)
        expect(handle.dbNow()).toBe(connection)
    })

    it('probes a bun:sqlite style handle with `run`', async () => {
        const run = vi.fn()
        const handle = new DatabaseHandle('L', { run } as never)
        expect(await Effect.runPromise(handle.healthy)).toBe(true)
        expect(run).toHaveBeenCalledWith('SELECT 1')
    })

    it('AWAITS a Postgres style `execute`, so an asynchronous failure is unhealthy', async () => {
        const handle = new DatabaseHandle('G', {
            execute: () => Promise.reject(new Error('connection refused')),
        } as never)
        expect(await Effect.runPromise(handle.healthy)).toBe(false)
        const failure = await failureOf(handle.probe)
        expect(failure).toBeInstanceOf(DatabaseUnhealthy)
        expect((failure as DatabaseUnhealthy).reason).toContain(
            'connection refused'
        )
    })

    it('runs an Effect-style `execute` and reports its failure as unhealthy', async () => {
        const execute = vi.fn(() =>
            Effect.fail(new Error('effect connection refused'))
        )
        const handle = new DatabaseHandle('G', { execute } as never)
        expect(await Effect.runPromise(handle.healthy)).toBe(false)
        const failure = await failureOf(handle.probe)
        expect(failure).toBeInstanceOf(DatabaseUnhealthy)
        expect((failure as DatabaseUnhealthy).reason).toContain(
            'effect connection refused'
        )
        expect(execute).toHaveBeenCalled()
    })

    it('succeeds when Effect-style `execute` succeeds', async () => {
        const handle = new DatabaseHandle('G', {
            execute: () => Effect.succeed({ rows: [] }),
        } as never)
        expect(await Effect.runPromise(handle.healthy)).toBe(true)
        await expect(Effect.runPromise(handle.probe)).resolves.toBeUndefined()
    })

    it('reports an execute that throws synchronously as unhealthy', async () => {
        const handle = new DatabaseHandle('G', {
            execute: () => {
                throw new Error('sync execute failure')
            },
        } as never)
        const failure = await failureOf(handle.probe)
        expect(failure).toBeInstanceOf(DatabaseUnhealthy)
        expect((failure as DatabaseUnhealthy).reason).toContain(
            'sync execute failure'
        )
    })

    it('reports unhealthy for an unsupported handle and for no handle', async () => {
        expect(
            await Effect.runPromise(
                new DatabaseHandle('A', {} as never).healthy
            )
        ).toBe(false)
        expect(await Effect.runPromise(new DatabaseHandle('B').healthy)).toBe(
            false
        )
    })
})
