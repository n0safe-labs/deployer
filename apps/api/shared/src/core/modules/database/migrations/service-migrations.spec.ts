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

import type { GlobalDatabase } from '../global/global-database/global-database.service'
import type { Pool } from 'pg'

/** A pool whose one connection records every statement, so the lock sequence can be read back. */
function fakePool(failOn?: RegExp) {
    const log: string[] = []
    let released = 0
    let connected = 0
    const client = {
        query: (sql: string, _params?: unknown[]) => {
            log.push(sql)
            return failOn?.test(sql) === true
                ? Promise.reject(
                      Object.assign(
                          new Error('canceling statement due to lock timeout'),
                          { code: '55P03' }
                      )
                  )
                : Promise.resolve({ rows: [] })
        },
        release: () => {
            released += 1
        },
    }
    // The fake records statements; it does not implement the rest of `PoolClient`.
    const pool = {
        connect: () => {
            connected += 1
            return Promise.resolve(client)
        },
    } as unknown as Pick<Pool, 'connect'>
    return {
        pool,
        log,
        released: () => released,
        connected: () => connected,
    }
}

// `applyServiceMigrations` only hands `db` to the injected `migrate`, which the specs below replace.
const db = {} as GlobalDatabase

describe('withMigrationLock', () => {
    it('holds the lock around the work and commits', async () => {
        const { pool, log, released } = fakePool()

        const result = await withMigrationLock(pool, () => {
            log.push('<work>')
            return Promise.resolve('done')
        })

        expect(result).toBe('done')
        expect(log).toEqual([
            'BEGIN',
            "SET LOCAL lock_timeout = '120000ms'",
            'SELECT pg_advisory_xact_lock($1, $2)',
            '<work>',
            'COMMIT',
        ])
        expect(released()).toBe(1)
    })

    it('rolls back, rethrows and releases the connection when the work fails', async () => {
        const { pool, log, released } = fakePool()
        const boom = new Error('boom')

        await expect(
            withMigrationLock(pool, () => Promise.reject(boom))
        ).rejects.toBe(boom)

        expect(log.at(-1)).toBe('ROLLBACK')
        expect(log).not.toContain('COMMIT')
        expect(released()).toBe(1)
    })

    it('never runs the work when the lock cannot be taken in time', async () => {
        const { pool, log, released } = fakePool(/pg_advisory_xact_lock/)
        let ran = false

        await expect(
            withMigrationLock(pool, () => {
                ran = true
                return Promise.resolve()
            })
        ).rejects.toThrow(/lock timeout/)

        expect(ran).toBe(false)
        expect(log.at(-1)).toBe('ROLLBACK')
        expect(released()).toBe(1)
    })

    it('uses a transaction-scoped lock only: nothing to unlock that could leak on a pooled connection', async () => {
        const { pool, log } = fakePool()

        await withMigrationLock(pool, () => Promise.resolve())

        expect(log.join('\n')).not.toMatch(
            /pg_advisory_lock\(|pg_advisory_unlock/
        )
        expect(log.join('\n')).toMatch(/pg_advisory_xact_lock/)
    })
})

describe('applyServiceMigrations', () => {
    it('refuses a service with no migration, without touching the database', async () => {
        const { pool, connected } = fakePool()

        await expect(
            applyServiceMigrations({ service: 'billing', db, pool })
        ).rejects.toBeInstanceOf(ServiceMigrationsMissingError)

        expect(connected()).toBe(0)
    })

    it("applies the service's OWN folder, inside the lock", async () => {
        const { pool, log } = fakePool()
        const folders: string[] = []

        const outcome = await applyServiceMigrations({
            service: 'health',
            db,
            pool,
            migrate: (_db, config) => {
                folders.push(
                    String(
                        (config as { migrationsFolder: string })
                            .migrationsFolder
                    )
                )
                log.push('<migrate>')
                return Promise.resolve()
            },
        })

        expect(outcome).toBe('applied')
        expect(folders).toHaveLength(1)
        expect(folders[0]!.endsWith('migrations/services/health')).toBe(true)
        expect(log.indexOf('<migrate>')).toBeGreaterThan(
            log.indexOf('SELECT pg_advisory_xact_lock($1, $2)')
        )
        expect(log.indexOf('<migrate>')).toBeLessThan(log.indexOf('COMMIT'))
    })

    it('reports already-applied for a duplicate-object SQLSTATE, like the global set', async () => {
        const { pool } = fakePool()

        await expect(
            applyServiceMigrations({
                service: 'health',
                db,
                pool,
                migrate: () =>
                    Promise.reject(
                        Object.assign(new Error('exists'), { code: '42P07' })
                    ),
            })
        ).resolves.toBe('already-applied')
    })

    it('fails the boot with the service named on any other failure', async () => {
        const { pool, log } = fakePool()

        const failure = await applyServiceMigrations({
            service: 'health',
            db,
            pool,
            migrate: () =>
                Promise.reject(
                    Object.assign(new Error('syntax error'), { code: '42601' })
                ),
        }).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBe('42601')
        expect((failure as MigrationFailedError).message).toMatch(
            /^Service \(health\) migrations failed \(SQLSTATE 42601\)/
        )
        expect(log.at(-1)).toBe('ROLLBACK')
    })
})

describe('appliedServiceMigrations', () => {
    // `Pool['query']` is an overload set (including a stream overload returning its argument), which a resolved literal
    // cannot satisfy; the fake answers the one statement under test inside this single cast.
    function fakeCountPool(result: number | string | Error) {
        const queries: string[] = []
        const pool = {
            query: (sql: string) => {
                queries.push(sql)
                return result instanceof Error
                    ? Promise.reject(result)
                    : Promise.resolve({ rows: [{ applied: result }] })
            },
        } as unknown as Pick<Pool, 'query'>
        return { pool, queries }
    }

    it("counts the journal rows of the pool's database", async () => {
        const { pool, queries } = fakeCountPool(3)

        await expect(appliedServiceMigrations(pool)).resolves.toBe(3)
        expect(queries).toHaveLength(1)
        expect(queries[0]).toMatch('drizzle.__drizzle_migrations')
    })

    it('coerces a numeric string, and treats a non-number as none applied', async () => {
        await expect(
            appliedServiceMigrations(fakeCountPool('2').pool)
        ).resolves.toBe(2)
        await expect(
            appliedServiceMigrations(fakeCountPool('n/a').pool)
        ).resolves.toBe(0)
    })

    it('reads a missing journal as 0 applied: the database was never migrated', async () => {
        const missing = Object.assign(new Error('relation does not exist'), {
            code: '42P01',
        })

        await expect(
            appliedServiceMigrations(fakeCountPool(missing).pool)
        ).resolves.toBe(0)
    })

    it('rethows any other SQLSTATE instead of reporting an empty schema', async () => {
        const failure = Object.assign(new Error('permission denied'), {
            code: '42501',
        })

        await expect(
            appliedServiceMigrations(fakeCountPool(failure).pool)
        ).rejects.toBe(failure)
    })
})

describe('expectedServiceMigrations', () => {
    it("is the size of the service's own folder in split mode", () => {
        const expected = expectedServiceMigrations({
            mode: 'split',
            service: 'health',
        })

        expect(expected).toBeGreaterThan(0)
        expect(expected).toBe(listServiceMigrations('health').length)
    })

    it('has no expectation on the shared database: the BFF migrates that one', () => {
        expect(
            expectedServiceMigrations({ mode: 'shared', service: 'health' })
        ).toBeUndefined()
    })

    it('has none without a service, or for one with no migrations yet', () => {
        expect(
            expectedServiceMigrations({ mode: 'split', service: undefined })
        ).toBeUndefined()
        expect(
            expectedServiceMigrations({ mode: 'split', service: 'billing' })
        ).toBeUndefined()
    })
})
