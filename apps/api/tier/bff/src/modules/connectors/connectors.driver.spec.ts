import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    BunSqlConnectorDriverLive,
    buildConnectorDriverUrl,
    driverSupportsDialect,
} from './connectors.driver'

import type { ConnectorConnection } from './connectors.port'

const sqliteConnection = (
    overrides: Partial<ConnectorConnection> = {}
): ConnectorConnection => ({
    dialect: 'sqlite',
    host: null,
    port: null,
    database: ':memory:',
    username: null,
    password: null,
    sslMode: 'disable',
    options: {},
    ...overrides,
})

const postgresConnection = (
    overrides: Partial<ConnectorConnection> = {}
): ConnectorConnection => ({
    dialect: 'postgres',
    host: 'db.internal',
    port: 5433,
    database: 'analytics',
    username: 'reader',
    password: 'p@ss word',
    sslMode: 'require',
    options: {},
    ...overrides,
})

describe('Bun.SQL connector driver adapter', () => {
    it('reports supported dialects and refuses unknown ones as connector_driver_unavailable', async () => {
        expect(driverSupportsDialect('postgres')).toBe(true)
        expect(driverSupportsDialect('postgresql')).toBe(true)
        expect(driverSupportsDialect('mysql')).toBe(true)
        expect(driverSupportsDialect('sqlite')).toBe(true)
        expect(driverSupportsDialect('oracle')).toBe(false)

        const result = await Effect.runPromise(
            new BunSqlConnectorDriverLive().testConnection({
                connection: {
                    ...postgresConnection(),
                    dialect: 'oracle' as never,
                },
                timeoutMs: 100,
            })
        )
        expect(result).toMatchObject({
            kind: 'unavailable',
            dialect: 'oracle',
        })
        if (result.kind !== 'unavailable') return
        expect(result.manualPath).toContain('manually')
    })

    it('builds encoded URLs without losing the dialect or escaping credentials', () => {
        const postgres = buildConnectorDriverUrl(postgresConnection())
        expect(postgres).toBe(
            'postgres://reader:p%40ss%20word@db.internal:5433/analytics?sslmode=require'
        )
        expect(
            buildConnectorDriverUrl(
                postgresConnection({
                    host: '::1',
                    port: 5432,
                    sslMode: 'prefer',
                })
            )
        ).toBe('postgres://reader:p%40ss%20word@[::1]:5432/analytics')
        const mysql = buildConnectorDriverUrl(
            postgresConnection({
                dialect: 'mysql',
                port: 3306,
                sslMode: 'disable',
            })
        )
        expect(mysql).toBe(
            'mysql://reader:p%40ss%20word@db.internal:3306/analytics'
        )
        expect(buildConnectorDriverUrl(sqliteConnection())).toBe(
            'sqlite://:memory:'
        )
        expect(
            buildConnectorDriverUrl({
                ...postgresConnection(),
                host: null,
            })
        ).toBeNull()
        expect(
            buildConnectorDriverUrl(sqliteConnection({ database: '' }))
        ).toBeNull()
    })

    it('runs a real SELECT on Bun.SQL SQLite, normalizes rows and enforces the row cap', async () => {
        const driver = new BunSqlConnectorDriverLive()
        const result = await Effect.runPromise(
            driver.executeReadOnlyQuery({
                connection: sqliteConnection(),
                sql: 'SELECT 1 AS answer UNION ALL SELECT 2 UNION ALL SELECT 3;',
                maxRows: 2,
                timeoutMs: 1000,
            })
        )
        expect(result.kind).toBe('ok')
        if (result.kind !== 'ok') return
        expect(result.columns).toEqual(['answer'])
        expect(result.rows).toEqual([{ answer: 1 }, { answer: 2 }])
        expect(result.truncated).toBe(true)

        const test = await Effect.runPromise(
            driver.testConnection({
                connection: sqliteConnection(),
                timeoutMs: 1000,
            })
        )
        expect(test).toMatchObject({ kind: 'ok' })
    })

    it('refuses unsafe SQL again at the driver boundary without running it', async () => {
        const driver = new BunSqlConnectorDriverLive()
        const result = await Effect.runPromise(
            driver.executeReadOnlyQuery({
                connection: sqliteConnection(),
                sql: 'DROP TABLE users',
                maxRows: 10,
                timeoutMs: 1000,
            })
        )
        expect(result).toMatchObject({
            kind: 'failed',
        })
        if (result.kind !== 'failed') return
        expect(result.reason).toContain('query_not_read_only')
    })

    it('sanitizes a driver failure instead of surfacing a raw secret', async () => {
        const driver = new BunSqlConnectorDriverLive()
        // An invalid postgres endpoint does not need a live server: either Bun.SQL
        // fails to connect or rejects the URL, and the adapter must return a
        // typed failed result whose reason scrubs the password.
        const result = await Effect.runPromise(
            driver.executeReadOnlyQuery({
                connection: {
                    ...postgresConnection(),
                    host: '127.0.0.1',
                    port: 1,
                    sslMode: 'disable',
                },
                sql: 'SELECT 1',
                maxRows: 1,
                timeoutMs: 500,
            })
        )
        expect(result.kind).toBe('failed')
        if (result.kind !== 'failed') return
        expect(result.reason).not.toContain('p@ss word')
        expect(result.reason).not.toContain('p%40ss%20word')
    })

    it('executes a bounded outer LIMIT and caps a huge driver result before normalizing', async () => {
        let executed = ''
        const huge = Array.from({ length: 1000 }, (_, index) => ({
            id: index,
        }))
        class FakeSql {
            readonly url: string
            constructor(url: string) {
                this.url = url
            }
            unsafe(query: string): Promise<unknown> {
                executed = query
                return Promise.resolve(huge)
            }
            close(): Promise<void> {
                return Promise.resolve()
            }
        }
        const driver = new BunSqlConnectorDriverLive(() => FakeSql)
        const result = await Effect.runPromise(
            driver.executeReadOnlyQuery({
                connection: sqliteConnection(),
                sql: 'SELECT 1 /* comment */;',
                maxRows: 5,
                timeoutMs: 1000,
            })
        )
        expect(executed).toBe(
            'SELECT * FROM (SELECT 1) AS deployer_readonly LIMIT 6'
        )
        expect(executed).not.toContain('comment')
        expect(result.kind).toBe('ok')
        if (result.kind !== 'ok') return
        expect(result.rows).toHaveLength(5)
        expect(result.rows.map((row) => row.id)).toEqual([0, 1, 2, 3, 4])
        expect(result.truncated).toBe(true)
    })

    it('awaits closing the client before returning a timeout failure', async () => {
        let closed = false
        class SlowSql {
            readonly url: string
            constructor(url: string) {
                this.url = url
            }
            unsafe(): Promise<unknown> {
                return new Promise<never>(() => {
                    // Never settles; the driver timeout wins the race.
                })
            }
            close(): Promise<void> {
                return new Promise((resolve) => {
                    setTimeout(() => {
                        closed = true
                        resolve()
                    }, 15)
                })
            }
        }
        const driver = new BunSqlConnectorDriverLive(() => SlowSql)
        const result = await Effect.runPromise(
            driver.executeReadOnlyQuery({
                connection: sqliteConnection(),
                sql: 'SELECT 1',
                maxRows: 10,
                timeoutMs: 100,
            })
        )
        expect(result).toMatchObject({
            kind: 'failed',
        })
        if (result.kind !== 'failed') return
        expect(result.reason).toContain('timed out after 100 ms')
        expect(closed).toBe(true)
    })
})
