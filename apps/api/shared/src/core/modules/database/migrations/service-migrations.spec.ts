import { describe, expect, it } from 'vitest'

import { MigrationFailedError } from './global-migrations'
import { listServiceMigrations } from '@deployer/nest-schema'

import {
    ServiceMigrationsMissingError,
    applyServiceMigrations,
    expectedServiceMigrations,
    withMigrationLock,
} from './service-migrations'

/** A pool whose one connection records every statement, so the lock sequence can be read back. */
function fakePool(failOn?: RegExp) {
    const log: string[] = []
    let released = 0
    let connected = 0
    const client = {
        query: (sql: string) => {
            log.push(sql)
            return failOn?.test(sql) === true
                ? Promise.reject(
                      Object.assign(new Error('canceling statement due to lock timeout'), {
                          code: '55P03',
                      })
                  )
                : Promise.resolve({ rows: [] })
        },
        release: () => {
            released += 1
        },
    }
    return {
        pool: {
            connect: () => {
                connected += 1
                return Promise.resolve(client)
            },
        } as never,
        log,
        released: () => released,
        connected: () => connected,
    }
}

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

        expect(log.join('\n')).not.toMatch(/pg_advisory_lock\(|pg_advisory_unlock/)
        expect(log.join('\n')).toMatch(/pg_advisory_xact_lock/)
    })
})

describe('applyServiceMigrations', () => {
    it('refuses a service with no migration, without touching the database', async () => {
        const { pool, connected } = fakePool()

        await expect(
            applyServiceMigrations({ service: 'billing', db: {} as never, pool })
        ).rejects.toBeInstanceOf(ServiceMigrationsMissingError)

        expect(connected()).toBe(0)
    })

    it("applies the service's OWN folder, inside the lock", async () => {
        const { pool, log } = fakePool()
        const folders: string[] = []

        const outcome = await applyServiceMigrations({
            service: 'health',
            db: {} as never,
            pool,
            migrate: (_db, config) => {
                folders.push(String((config as { migrationsFolder: string }).migrationsFolder))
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
                db: {} as never,
                pool,
                migrate: () =>
                    Promise.reject(Object.assign(new Error('exists'), { code: '42P07' })),
            })
        ).resolves.toBe('already-applied')
    })

    it('fails the boot with the service named on any other failure', async () => {
        const { pool, log } = fakePool()

        const failure = await applyServiceMigrations({
            service: 'health',
            db: {} as never,
            pool,
            migrate: () =>
                Promise.reject(Object.assign(new Error('syntax error'), { code: '42601' })),
        }).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect((failure as MigrationFailedError).sqlState).toBe('42601')
        expect((failure as MigrationFailedError).message).toMatch(
            /^Service \(health\) migrations failed \(SQLSTATE 42601\)/
        )
        expect(log.at(-1)).toBe('ROLLBACK')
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
