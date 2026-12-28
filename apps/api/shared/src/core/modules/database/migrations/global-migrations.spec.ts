import { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { Cause, Effect } from 'effect'
import { SqlError, UnknownError } from 'effect/sql/SqlError'
import { describe, expect, it } from 'vitest'

import {
    applyGlobalMigrations,
    MigrationFailedError,
    type GlobalMigrationOutcome,
} from './global-migrations'

import type { GlobalDatabase } from '../global/global-database/global-database.service'
import type { migrate as migrateEffect } from 'drizzle-orm/effect-postgres/migrator'

type Migrate = typeof migrateEffect

const db = {} as GlobalDatabase
const migrationsFolder = '/tmp/migrations'

/** A `pg`-shaped driver error: the SQLSTATE is the only structured field. */
function driverError(code: string, message: string) {
    return Object.assign(new Error(message), { code })
}

/** The Effect SQL error that wraps a pg driver error in drizzle-orm 1.0. */
function sqlError(code: string, message: string) {
    return new SqlError({
        reason: new UnknownError({
            cause: driverError(code, message),
            message: 'query failed',
            operation: 'query',
        }),
    })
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

async function failureOf(
    effect: Effect.Effect<GlobalMigrationOutcome, MigrationFailedError>
): Promise<unknown> {
    return Effect.runPromise(effect).then(
        () => {
            throw new Error('expected the migration effect to fail')
        },
        (error: unknown) => error
    )
}

describe('applyGlobalMigrations', () => {
    it('reports a clean run as applied', async () => {
        const calls: Array<{ db: unknown; config: unknown }> = []
        const migrate = migrateOf((passedDb, config) => {
            calls.push({ db: passedDb, config })
            return Effect.succeed(undefined)
        })

        await expect(
            Effect.runPromise(
                applyGlobalMigrations(db, { migrationsFolder, migrate })
            )
        ).resolves.toBe('applied')
        expect(calls).toHaveLength(1)
        expect(calls[0]?.config).toEqual({ migrationsFolder })
        expect(calls[0]?.db).toBeDefined()
    })

    it('treats a duplicate-object SQLSTATE as already applied', async () => {
        const migrate = migrateOf(() =>
            Effect.fail(driverError('42P07', 'relation "users" already exists'))
        )

        // The MESSAGE says "already exists", but the decision is the code; a message
        // that says something else would give the same answer.
        await expect(
            Effect.runPromise(
                applyGlobalMigrations(db, { migrationsFolder, migrate })
            )
        ).resolves.toBe('already-applied')
    })

    it('fails with MigrationFailedError on a real failure and preserves the cause', async () => {
        const original = driverError(
            '42P01',
            'relation "missing_table" does not exist'
        )
        const migrate = migrateOf(() => Effect.fail(original))

        const failure = await failureOf(
            applyGlobalMigrations(db, { migrationsFolder, migrate })
        )

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBe('42P01')
        expect((failure as MigrationFailedError).cause).toBe(original)
        expect((failure as MigrationFailedError).message).toMatch(
            /^Global migrations failed \(SQLSTATE 42P01\)/
        )
    })

    it('walks a wrapped cause to find the duplicate SQLSTATE', async () => {
        const migrate = migrateOf(() =>
            Effect.fail(
                new Error('wrapped', {
                    cause: driverError(
                        '42P07',
                        'relation already exists'
                    ),
                })
            )
        )

        await expect(
            Effect.runPromise(
                applyGlobalMigrations(db, { migrationsFolder, migrate })
            )
        ).resolves.toBe('already-applied')
    })

    it('walks a wrapped cause and reports a non-duplicate SQLSTATE as a failure', async () => {
        const migrate = migrateOf(() =>
            Effect.fail(
                new Error('wrapped', {
                    cause: driverError('42P01', 'relation does not exist'),
                })
            )
        )

        const failure = await failureOf(
            applyGlobalMigrations(db, { migrationsFolder, migrate })
        )

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBe('42P01')
    })

    it('walks an EffectDrizzleQueryError Cause wrapping a SqlError', async () => {
        const migrate = migrateOf(() =>
            Effect.fail(
                new EffectDrizzleQueryError({
                    query: 'CREATE TABLE users (id int)',
                    params: undefined,
                    cause: Cause.fail(
                        sqlError('42P07', 'relation "users" already exists')
                    ),
                })
            )
        )

        await expect(
            Effect.runPromise(
                applyGlobalMigrations(db, { migrationsFolder, migrate })
            )
        ).resolves.toBe('already-applied')
    })

    it('walks an EffectDrizzleQueryError Cause wrapping a plain driver error', async () => {
        const migrate = migrateOf(() =>
            Effect.fail(
                new EffectDrizzleQueryError({
                    query: 'ALTER TABLE users ADD COLUMN x int',
                    params: undefined,
                    cause: Cause.fail(
                        driverError('42701', 'column "x" already exists')
                    ),
                })
            )
        )

        await expect(
            Effect.runPromise(
                applyGlobalMigrations(db, { migrationsFolder, migrate })
            )
        ).resolves.toBe('already-applied')
    })

    it('walks a SqlError reason cause and reports its SQLSTATE on failure', async () => {
        const original = sqlError('42601', 'syntax error')
        const migrate = migrateOf(() => Effect.fail(original))

        const failure = await failureOf(
            applyGlobalMigrations(db, { migrationsFolder, migrate })
        )

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBe('42601')
        expect((failure as MigrationFailedError).cause).toBe(original)
    })

    it('fails with null SQLSTATE when the error carries none', async () => {
        const migrate = migrateOf(() =>
            Effect.fail(new Error('socket hang up'))
        )

        const failure = await failureOf(
            applyGlobalMigrations(db, { migrationsFolder, migrate })
        )

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBeNull()
    })

    it('stops on a cyclic cause chain instead of looping', async () => {
        const cyclic: Error & { cause?: unknown } = new Error('cyclic')
        cyclic.cause = cyclic
        const migrate = migrateOf(() => Effect.fail(cyclic))

        const failure = await failureOf(
            applyGlobalMigrations(db, { migrationsFolder, migrate })
        )

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBeNull()
    })

    it('turns a synchronous folder-read throw into MigrationFailedError lazily', async () => {
        let calls = 0
        const migrate = migrateOf(() => {
            calls += 1
            throw new Error('ENOENT: no such file or directory')
        })

        const effect = applyGlobalMigrations(db, { migrationsFolder, migrate })
        expect(calls).toBe(0)

        const failure = await failureOf(effect)

        expect(calls).toBe(1)
        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBeNull()
        expect((failure as MigrationFailedError).message).toContain('ENOENT')
    })

    it('names the caller label in the failure message', async () => {
        const migrate = migrateOf(() =>
            Effect.fail(driverError('42601', 'syntax error'))
        )

        const failure = await failureOf(
            applyGlobalMigrations(db, {
                migrationsFolder,
                migrate,
                label: 'Service (health)',
            })
        )

        expect((failure as MigrationFailedError).message).toMatch(
            /^Service \(health\) migrations failed \(SQLSTATE 42601\)/
        )
    })
})
