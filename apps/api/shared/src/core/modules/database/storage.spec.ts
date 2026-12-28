import { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { Cause, Data, Effect, Exit } from 'effect'
import { ConnectionError, SqlError } from 'effect/sql/SqlError'
import { describe, expect, it } from 'vitest'

import {
    StorageFailure,
    databaseTransaction,
    storage,
} from './storage'

import type {
    GlobalDatabase,
    GlobalTransaction,
} from './global/global-database/global-database.service'

type FakeGlobalDatabase = {
    readonly select: () => Effect.Effect<unknown>
    readonly insert: () => Effect.Effect<unknown>
    readonly update: () => Effect.Effect<unknown>
    readonly delete: () => Effect.Effect<unknown>
}

const failureOf = async <A, E>(effect: Effect.Effect<A, E>) => {
    const exit = await Effect.runPromiseExit(effect)
    return Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
}

function fakeDatabase() {
    const txOutcome = { committed: 0, rolledBack: 0 }
    const tx = { marker: 'transaction' }
    const db = {
        select: () => Effect.succeed([{ id: 'select' }]),
        insert: () => Effect.succeed({ rowCount: 1 }),
        update: () => Effect.succeed({ rowCount: 2 }),
        delete: () => Effect.succeed({ rowCount: 3 }),
        transaction: <A, E, R>(
            run: (transaction: unknown) => Effect.Effect<A, E, R>
        ) =>
            Effect.suspend(() => run(tx)).pipe(
                Effect.onExit((exit) =>
                    Effect.sync(() => {
                        if (Exit.isSuccess(exit)) txOutcome.committed += 1
                        else txOutcome.rolledBack += 1
                    })
                )
            ),
    }
    return {
        database: { db: db as unknown as GlobalDatabase },
        fake: db as unknown as FakeGlobalDatabase,
        tx,
        txOutcome,
    }
}

describe('storage', () => {
    it('runs Effect-based select/insert/update/delete callbacks', async () => {
        const { database, fake } = fakeDatabase()

        await expect(
            Effect.runPromise(storage(database, () => fake.select()))
        ).resolves.toEqual([{ id: 'select' }])
        await expect(
            Effect.runPromise(storage(database, () => fake.insert()))
        ).resolves.toEqual({ rowCount: 1 })
        await expect(
            Effect.runPromise(storage(database, () => fake.update()))
        ).resolves.toEqual({ rowCount: 2 })
        await expect(
            Effect.runPromise(storage(database, () => fake.delete()))
        ).resolves.toEqual({ rowCount: 3 })
    })

    it('maps a failed Effect to StorageFailure preserving the original cause', async () => {
        const { database } = fakeDatabase()
        const original = new Error('connection lost')
        const failure = await failureOf(
            storage(database, () => Effect.fail(original))
        )

        expect(failure).toBeInstanceOf(StorageFailure)
        expect((failure as StorageFailure).cause).toBe(original)
    })

    it('maps an EffectDrizzleQueryError to StorageFailure preserving the original cause', async () => {
        const { database } = fakeDatabase()
        const original = new Error('bad sql')
        const drizzleError = new EffectDrizzleQueryError({
            query: 'SELECT 1',
            params: undefined,
            cause: original,
        })
        const failure = await failureOf(
            storage(database, () => Effect.fail(drizzleError))
        )

        expect(failure).toBeInstanceOf(StorageFailure)
        expect((failure as StorageFailure).cause).toBe(drizzleError)
    })

    it('does not double-wrap an existing StorageFailure', async () => {
        const { database } = fakeDatabase()
        const inner = new StorageFailure({ cause: new Error('boom') })
        const failure = await failureOf(
            storage(database, () => Effect.fail(inner))
        )

        expect(failure).toBe(inner)
    })

    it('catches a synchronous throw from the database getter', async () => {
        const thrown = new Error('database not initialized')
        const database = {
            get db(): GlobalDatabase {
                throw thrown
            },
        }
        const failure = await failureOf(storage(database, () => Effect.void))

        expect(failure).toBeInstanceOf(StorageFailure)
        expect((failure as StorageFailure).cause).toBe(thrown)
    })
})

class DomainFailure extends Data.TaggedError('DomainFailure')<{
    readonly reason: string
}> {}

describe('databaseTransaction', () => {
    it('commits when the callback succeeds and passes the transaction handle', async () => {
        const { database, tx, txOutcome } = fakeDatabase()
        const seen: GlobalTransaction[] = []

        const result = await Effect.runPromise(
            databaseTransaction(database, (transaction) => {
                seen.push(transaction)
                return Effect.succeed('ok')
            })
        )

        expect(result).toBe('ok')
        expect(seen).toEqual([tx as unknown as GlobalTransaction])
        expect(txOutcome).toEqual({ committed: 1, rolledBack: 0 })
    })

    it('rolls back and preserves typed domain failures', async () => {
        const { database, txOutcome } = fakeDatabase()
        const domainFailure = new DomainFailure({ reason: 'forbidden' })

        const failure = await failureOf(
            databaseTransaction(database, () => Effect.fail(domainFailure))
        )

        expect(failure).toBe(domainFailure)
        expect(txOutcome).toEqual({ committed: 0, rolledBack: 1 })
    })

    it('rolls back when the transaction is interrupted', async () => {
        const { database, txOutcome } = fakeDatabase()

        const exit = await Effect.runPromiseExit(
            databaseTransaction(database, () => Effect.interrupt)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        expect(txOutcome).toEqual({ committed: 0, rolledBack: 1 })
    })

    it('maps database errors to StorageFailure preserving the original cause', async () => {
        const { database, txOutcome } = fakeDatabase()
        const original = new Error('syntax error')
        const drizzleError = new EffectDrizzleQueryError({
            query: 'SELECT * FROM missing',
            params: undefined,
            cause: original,
        })
        const failure = await failureOf(
            databaseTransaction(database, () => Effect.fail(drizzleError))
        )

        expect(failure).toBeInstanceOf(StorageFailure)
        expect((failure as StorageFailure).cause).toBe(drizzleError)
        expect(txOutcome).toEqual({ committed: 0, rolledBack: 1 })
    })

    it('maps SqlError to StorageFailure', async () => {
        const { database } = fakeDatabase()
        const sqlError = new SqlError({
            reason: new ConnectionError({
                cause: new Error('gone'),
                message: 'gone',
                operation: 'query',
            }),
        })
        const failure = await failureOf(
            databaseTransaction(database, () => Effect.fail(sqlError))
        )

        expect(failure).toBeInstanceOf(StorageFailure)
        expect((failure as StorageFailure).cause).toBe(sqlError)
    })

    it('does not double-wrap an existing StorageFailure', async () => {
        const { database } = fakeDatabase()
        const inner = new StorageFailure({ cause: new Error('boom') })
        const failure = await failureOf(
            databaseTransaction(database, () => Effect.fail(inner))
        )

        expect(failure).toBe(inner)
    })

    it('catches a synchronous throw from the database getter', async () => {
        const thrown = new Error('database not initialized')
        const database = {
            get db(): GlobalDatabase {
                throw thrown
            },
        }
        const failure = await failureOf(
            databaseTransaction(database, () => Effect.void)
        )

        expect(failure).toBeInstanceOf(StorageFailure)
        expect((failure as StorageFailure).cause).toBe(thrown)
    })
})
