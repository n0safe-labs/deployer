import { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Cause, Effect } from 'effect'
import { SqlError, UnknownError } from 'effect/sql/SqlError'
import { describe, expect, it } from 'vitest'

import { listServiceMigrations } from '@deployer/schema'

import { MigrationFailedError } from './global-migrations'
import {
    ServiceMigrationsMissingError,
    appliedServiceMigrations,
    applyServiceMigrations,
    expectedServiceMigrations,
    withMigrationLock,
} from './service-migrations'

import type { SQL } from 'drizzle-orm'
import type { migrate as migrateEffect } from 'drizzle-orm/effect-postgres/migrator'
import type { GlobalDatabase } from '../global/global-database/global-database.service'

const dialect = new PgDialect()

type Migrate = typeof migrateEffect
type RecordedQuery = {
    readonly text: string
    readonly params: readonly unknown[]
}
type FakeTransaction = {
    readonly execute: (query: SQL) => Effect.Effect<unknown, unknown>
}

function migrateOf(
    run: (
        db: unknown,
        config: { migrationsFolder: string }
    ) => Effect.Effect<undefined, unknown>
): Migrate {
    return ((db: unknown, config: { migrationsFolder: string }) =>
        run(db, config)) as unknown as Migrate
}

function driverError(code: string, message: string) {
    return Object.assign(new Error(message), { code })
}

/** A database whose transaction records BEGIN/statement/COMMIT/ROLLBACK in order. */
function fakeTransactionDatabase(failOn?: RegExp) {
    const log: RecordedQuery[] = []
    const tx: FakeTransaction = {
        execute: (query) => {
            const rendered = dialect.sqlToQuery(query)
            log.push({ text: rendered.sql, params: rendered.params })
            if (failOn?.test(rendered.sql) === true) {
                return Effect.fail(
                    Object.assign(
                        new Error(
                            'canceling statement due to lock timeout'
                        ),
                        { code: '55P03' }
                    )
                )
            }
            return Effect.succeed([])
        },
    }
    const db = {
        transaction: <A, E, R>(
            work: (tx: FakeTransaction) => Effect.Effect<A, E, R>
        ) =>
            Effect.suspend(() => {
                log.push({ text: 'BEGIN', params: [] })
                return Effect.gen(function* () {
                    const result = yield* work(tx)
                    log.push({ text: 'COMMIT', params: [] })
                    return result
                }).pipe(
                    Effect.catch((error: unknown) =>
                        Effect.gen(function* () {
                            log.push({ text: 'ROLLBACK', params: [] })
                            return yield* Effect.fail(error)
                        })
                    )
                )
            }),
    }
    return {
        database: { db } as unknown as { readonly db: GlobalDatabase },
        log,
    }
}

describe('withMigrationLock', () => {
    it('holds the lock around the work and commits', async () => {
        const { database, log } = fakeTransactionDatabase()

        const result = await Effect.runPromise(
            withMigrationLock(database, () =>
                Effect.sync(() => {
                    log.push({ text: '<work>', params: [] })
                    return 'done'
                })
            )
        )

        expect(result).toBe('done')
        expect(log.map(({ text }) => text)).toEqual([
            'BEGIN',
            "SET LOCAL lock_timeout = '120000ms'",
            'SELECT pg_advisory_xact_lock($1, $2)',
            '<work>',
            'COMMIT',
        ])
        expect(log[2]?.params).toEqual([0x0001_5eee, 1])
    })

    it('rolls back and rethrows the original error when the work fails', async () => {
        const { database, log } = fakeTransactionDatabase()
        const boom = new Error('boom')

        const failure = await Effect.runPromise(
            withMigrationLock(database, () => Effect.fail(boom))
        ).catch((error: unknown) => error)

        expect(failure).toBe(boom)
        expect(log.at(-1)?.text).toBe('ROLLBACK')
        expect(log.map(({ text }) => text)).not.toContain('COMMIT')
    })

    it('never runs the work when the lock cannot be taken in time', async () => {
        const { database, log } = fakeTransactionDatabase(
            /pg_advisory_xact_lock/
        )
        let ran = false

        const failure = await Effect.runPromise(
            withMigrationLock(database, () =>
                Effect.sync(() => {
                    ran = true
                })
            )
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(Error)
        expect((failure as Error).message).toMatch(/lock timeout/)
        expect(ran).toBe(false)
        expect(log.at(-1)?.text).toBe('ROLLBACK')
        expect(log.map(({ text }) => text)).not.toContain('COMMIT')
    })

    it('uses a transaction-scoped lock only: nothing to unlock that could leak on a pooled connection', async () => {
        const { database, log } = fakeTransactionDatabase()

        await Effect.runPromise(withMigrationLock(database, () => Effect.void))

        const text = log.map((query) => query.text).join('\n')
        expect(text).not.toMatch(/pg_advisory_lock\(|pg_advisory_unlock/)
        expect(text).toMatch(/pg_advisory_xact_lock/)
    })
})

describe('applyServiceMigrations', () => {
    it('refuses a service with no migration, without touching the database', async () => {
        const { database, log } = fakeTransactionDatabase()

        const failure = await Effect.runPromise(
            applyServiceMigrations({ service: 'billing', db: database.db })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(ServiceMigrationsMissingError)
        expect(log).toEqual([])
    })

    it("applies the service's OWN folder, inside the lock", async () => {
        const { database, log } = fakeTransactionDatabase()
        const folders: string[] = []
        const migrate = migrateOf((_db, config) => {
            folders.push(config.migrationsFolder)
            log.push({ text: '<migrate>', params: [] })
            return Effect.succeed(undefined)
        })

        const outcome = await Effect.runPromise(
            applyServiceMigrations({
                service: 'health',
                db: database.db,
                migrate,
            })
        )

        expect(outcome).toBe('applied')
        expect(folders).toHaveLength(1)
        expect(folders[0]!.endsWith('migrations/services/health')).toBe(true)
        expect(log.map(({ text }) => text)).toEqual([
            'BEGIN',
            "SET LOCAL lock_timeout = '120000ms'",
            'SELECT pg_advisory_xact_lock($1, $2)',
            '<migrate>',
            'COMMIT',
        ])
    })

    it('reports already-applied for a duplicate-object SQLSTATE, like the global set', async () => {
        const { database, log } = fakeTransactionDatabase()
        const migrate = migrateOf(() =>
            Effect.fail(driverError('42P07', 'protocol "public" already exists'))
        )

        await expect(
            Effect.runPromise(
                applyServiceMigrations({
                    service: 'health',
                    db: database.db,
                    migrate,
                })
            )
        ).resolves.toBe('already-applied')
        expect(log.at(-1)?.text).toBe('COMMIT')
    })

    it('fails the boot with the service named on any other failure', async () => {
        const { database, log } = fakeTransactionDatabase()
        const original = driverError('42601', 'syntax error')
        const migrate = migrateOf(() => Effect.fail(original))

        const failure = await Effect.runPromise(
            applyServiceMigrations({
                service: 'health',
                db: database.db,
                migrate,
            })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBe('42601')
        expect((failure as MigrationFailedError).cause).toBe(original)
        expect((failure as MigrationFailedError).message).toMatch(
            /^Service \(health\) migrations failed \(SQLSTATE 42601\)/
        )
        expect(log.at(-1)?.text).toBe('ROLLBACK')
        expect(log.map(({ text }) => text)).not.toContain('COMMIT')
    })

    it('classifies a lock failure as MigrationFailedError with the service label', async () => {
        const { database, log } = fakeTransactionDatabase(
            /pg_advisory_xact_lock/
        )
        let ran = false
        const migrate = migrateOf(() => {
            ran = true
            return Effect.succeed(undefined)
        })

        const failure = await Effect.runPromise(
            applyServiceMigrations({
                service: 'health',
                db: database.db,
                migrate,
            })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBe('55P03')
        expect((failure as MigrationFailedError).message).toMatch(
            /^Service \(health\) migrations failed \(SQLSTATE 55P03\)/
        )
        expect(ran).toBe(false)
        expect(log.at(-1)?.text).toBe('ROLLBACK')
        expect(log.map(({ text }) => text)).not.toContain('COMMIT')
    })
})

describe('appliedServiceMigrations', () => {
    function fakeCountDatabase(response: readonly unknown[] | Error) {
        const queries: Array<{
            readonly text: string
            readonly params: readonly unknown[]
            readonly mode: unknown
        }> = []
        const db = {
            execute: (query: SQL, mode?: unknown) => {
                const rendered = dialect.sqlToQuery(query)
                queries.push({
                    text: rendered.sql,
                    params: rendered.params,
                    mode,
                })
                return response instanceof Error
                    ? Effect.fail(response)
                    : Effect.succeed(response)
            },
        }
        return { db: db as unknown as GlobalDatabase, queries }
    }

    it("counts the journal rows of the database's journal", async () => {
        const { db, queries } = fakeCountDatabase([{ applied: 3 }])

        await expect(
            Effect.runPromise(appliedServiceMigrations(db))
        ).resolves.toBe(3)
        expect(queries).toHaveLength(1)
        expect(queries[0]?.text).toMatch('drizzle.__drizzle_migrations')
        expect(queries[0]?.mode).toBe('objects')
    })

    it('coerces a numeric string, and treats a non-number or empty result as none applied', async () => {
        await expect(
            Effect.runPromise(
                appliedServiceMigrations(
                    fakeCountDatabase([{ applied: '2' }]).db
                )
            )
        ).resolves.toBe(2)
        await expect(
            Effect.runPromise(
                appliedServiceMigrations(
                    fakeCountDatabase([{ applied: 'n/a' }]).db
                )
            )
        ).resolves.toBe(0)
        await expect(
            Effect.runPromise(appliedServiceMigrations(fakeCountDatabase([]).db))
        ).resolves.toBe(0)
    })

    it('reads a missing journal as 0 applied: the database was never migrated', async () => {
        const missing = driverError('42P01', 'relation does not exist')

        await expect(
            Effect.runPromise(
                appliedServiceMigrations(fakeCountDatabase(missing).db)
            )
        ).resolves.toBe(0)
    })

    it('walks the wrapped Effect SQL error to read a missing journal as 0 applied', async () => {
        const wrapped = new EffectDrizzleQueryError({
            query: 'SELECT count(*)::int AS applied FROM drizzle.__drizzle_migrations',
            params: undefined,
            cause: Cause.fail(
                new SqlError({
                    reason: new UnknownError({
                        cause: driverError(
                            '42P01',
                            'relation "drizzle.__drizzle_migrations" does not exist'
                        ),
                        message: 'query failed',
                        operation: 'query',
                    }),
                })
            ),
        })

        await expect(
            Effect.runPromise(
                appliedServiceMigrations(fakeCountDatabase(wrapped).db)
            )
        ).resolves.toBe(0)
    })

    it('rethrows any other SQLSTATE instead of reporting an empty schema', async () => {
        const failure = driverError('42501', 'permission denied')

        const caught = await Effect.runPromise(
            appliedServiceMigrations(fakeCountDatabase(failure).db)
        ).catch((error: unknown) => error)

        expect(caught).toBe(failure)
    })
})

describe('expectedServiceMigrations', () => {
    it("is the size of the service's own folder", () => {
        const expected = expectedServiceMigrations({ service: 'health' })

        expect(expected).toBeGreaterThan(0)
        expect(expected).toBe(listServiceMigrations('health').length)
    })

    it('has none without a service, or for one with no migrations yet', () => {
        expect(expectedServiceMigrations({ service: undefined })).toBeUndefined()
        expect(expectedServiceMigrations({ service: 'billing' })).toBeUndefined()
    })
})
