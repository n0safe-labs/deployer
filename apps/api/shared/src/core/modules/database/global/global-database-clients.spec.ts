import { Effect, Scope } from 'effect'
import * as Redacted from 'effect/Redacted'
import { describe, expect, it } from 'vitest'

import {
    BACKGROUND_POOL_SIZING,
    DynamicDatabaseClient,
    POOL_SIZING,
    UNCONFIGURED_DATABASE_URL,
    buildDatabaseUrlResolver,
    pgClientConfig,
    type BuiltPgClient,
    type PgClientSession,
} from './global-database-clients'
import { GlobalDatabasePool } from './global-database.module'

import type { PgPoolConfig } from '@effect/sql-pg/PgClient'
import type { EnvService } from '../../../../config/env/env.module'
import type { ManagedServicesShape } from '../../managed-services'
import type { NodeConfigSnapshotShape } from '../../node-state/node-config.snapshot'

type BuiltRecord = {
    readonly config: PgPoolConfig
    readonly label: string
    readonly scope: Scope.Closeable
    readonly calls: {
        unsafe: Array<{
            readonly sql: string
            readonly params: ReadonlyArray<unknown> | undefined
        }>
        template: Array<readonly unknown[]>
        withTransaction: Array<Effect.Effect<unknown, unknown, unknown>>
    }
    closed: boolean
}

type RecordingBuilder = {
    readonly buildClient: (config: PgPoolConfig, label: string) => BuiltPgClient
    readonly built: BuiltRecord[]
}

function recordingBuilder(): RecordingBuilder {
    const built: BuiltRecord[] = []
    const buildClient = (
        config: PgPoolConfig,
        label: string
    ): BuiltPgClient => {
        const index = built.length
        const calls: BuiltRecord['calls'] = {
            unsafe: [],
            template: [],
            withTransaction: [],
        }
        let client!: PgClientSession
        const fake = Object.assign(
            function (
                strings: TemplateStringsArray,
                ...values: ReadonlyArray<unknown>
            ) {
                calls.template.push([strings.join('?'), ...values])
                return { tagged: index }
            },
            {
                unsafe: (sql: string, params?: ReadonlyArray<unknown>) => {
                    calls.unsafe.push({ sql, params })
                    return { sql, params, index }
                },
                withTransaction: (effect: unknown) => {
                    calls.withTransaction.push(
                        effect as Effect.Effect<unknown, unknown, unknown>
                    )
                    return Effect.succeed(index)
                },
                notify: () => Effect.succeed(undefined),
                listen: () => Effect.succeed(undefined),
                queryTextValues: () => Effect.succeed({}),
                reserve: Effect.succeed({}),
                poolStats: Effect.succeed({
                    idle: 1,
                    used: 2,
                    acquiring: 3,
                    pending: 4,
                    min: 0,
                    max: 10,
                }),
                withoutTransforms: () => client,
                driver: 'pg',
                config,
                safe: undefined as unknown,
            }
        )
        client = fake as unknown as PgClientSession
        const scope = Effect.runSync(Scope.make())
        const record: BuiltRecord = {
            config,
            label,
            scope,
            calls,
            closed: false,
        }
        Effect.runSync(
            Scope.addFinalizer(
                scope,
                Effect.sync(() => {
                    record.closed = true
                })
            )
        )
        built.push(record)
        return { client, scope }
    }
    return { buildClient, built }
}

function recordAt(builder: RecordingBuilder, index: number): BuiltRecord {
    const record = builder.built[index]
    if (record === undefined)
        throw new Error(`missing built client ${String(index)}`)
    return record
}

function configUrl(config: PgPoolConfig): string {
    if (config.url === undefined) throw new Error('missing config URL')
    return Redacted.value(config.url)
}

describe('pgClientConfig', () => {
    const url = 'postgresql://user:pass@localhost:5432/deployer'

    it('maps the request pool sizing onto an Effect PgClient config', () => {
        const config = pgClientConfig(url, POOL_SIZING)

        expect(configUrl(config)).toBe(url)
        expect(config.maxConnections).toBe(10)
        expect(config.minConnections).toBe(0)
        expect(config.connectTimeout).toBe(15_000)
        expect(config.acquireTimeout).toBe(15_000)
        expect(config.idleTimeout).toBe(300_000)
        expect(config.startupParameters).toEqual({ statement_timeout: '15000' })
    })

    it('maps the background pool sizing onto an Effect PgClient config', () => {
        const config = pgClientConfig(url, BACKGROUND_POOL_SIZING)

        expect(config.maxConnections).toBe(3)
        expect(config.minConnections).toBe(1)
        expect(config.connectTimeout).toBe(5_000)
        expect(config.acquireTimeout).toBe(5_000)
        expect(config.idleTimeout).toBe(60_000)
        expect(config.startupParameters).toEqual({ statement_timeout: '10000' })
    })
})

describe('buildDatabaseUrlResolver', () => {
    it('re-reads the snapshot URL on every use', () => {
        let databaseUrl = 'postgresql://user:pass@host:5432/first'
        const snapshot = {
            current: () => ({ databaseUrl }),
        } as unknown as NodeConfigSnapshotShape
        const managed = {
            configFor: () => ({ enabled: false }),
        } as unknown as ManagedServicesShape
        const env = {
            get: (_key: string) => undefined,
        } as unknown as EnvService
        const resolveUrl = buildDatabaseUrlResolver(snapshot, managed, env)

        expect(resolveUrl()).toBe(databaseUrl)
        databaseUrl = 'postgresql://user:pass@host:5432/second'
        expect(resolveUrl()).toBe(databaseUrl)
    })

    it('resolves a service process to its own database', () => {
        const snapshot = {
            current: () => ({ databaseUrl: 'postgresql://snap:pw@node:5432/db' }),
        } as unknown as NodeConfigSnapshotShape
        const managed = {
            configFor: () => ({ enabled: false, host: 'global-db', port: 5432 }),
        } as unknown as ManagedServicesShape
        const values: Record<string, unknown> = {
            DB_SERVICE: 'health',
            SERVICE_DB_PASSWORD: 'h-pass',
        }
        const env = {
            get: (key: string) => values[key],
        } as unknown as EnvService

        expect(buildDatabaseUrlResolver(snapshot, managed, env)()).toBe(
            'postgresql://health:h-pass@global-db:5432/health_db'
        )
    })
})

describe('DynamicDatabaseClient', () => {
    it('resolves lazily, uses an inert placeholder while URL is empty, and rebuilds when URL changes', async () => {
        const builder = recordingBuilder()
        let url = ''
        let resolveCalls = 0
        const dynamic = new DynamicDatabaseClient({
            label: 'main',
            sizing: POOL_SIZING,
            resolveUrl: () => {
                resolveCalls += 1
                return url
            },
            buildClient: builder.buildClient,
        })

        expect(resolveCalls).toBe(0)
        expect(builder.built).toHaveLength(0)
        expect(
            (dynamic.client as unknown as { then?: unknown }).then
        ).toBeUndefined()

        expect(dynamic.client.driver).toBe('pg')
        expect(resolveCalls).toBe(1)
        expect(builder.built).toHaveLength(1)
        const placeholder = recordAt(builder, 0)
        expect(configUrl(placeholder.config)).toBe(UNCONFIGURED_DATABASE_URL)
        expect(placeholder.config.minConnections).toBe(0)
        expect(placeholder.config.maxConnections).toBe(10)
        expect(placeholder.config.startupParameters).toEqual({
            statement_timeout: '15000',
        })

        // Same empty URL reuses the placeholder.
        expect(dynamic.client.driver).toBe('pg')
        expect(builder.built).toHaveLength(1)

        url = 'postgresql://user:pass@host:5432/app'
        expect(dynamic.client.driver).toBe('pg')
        expect(builder.built).toHaveLength(2)
        const real = recordAt(builder, 1)
        expect(configUrl(real.config)).toBe(url)
        expect(real.config.minConnections).toBe(0)

        // Same real URL reuses the client.
        expect(dynamic.client.driver).toBe('pg')
        expect(builder.built).toHaveLength(2)

        await Effect.runPromise(dynamic.closeAll())
        expect(builder.built.every((entry) => entry.closed)).toBe(true)
        expect(() => dynamic.client.driver).toThrow(/closed/)
    })

    it('keeps main and background clients separate with their own sizing', () => {
        const mainBuilder = recordingBuilder()
        const backgroundBuilder = recordingBuilder()
        const url = 'postgresql://user:pass@host:5432/app'
        const main = new DynamicDatabaseClient({
            label: 'main',
            sizing: POOL_SIZING,
            resolveUrl: () => url,
            buildClient: mainBuilder.buildClient,
        })
        const background = new DynamicDatabaseClient({
            label: 'background',
            sizing: BACKGROUND_POOL_SIZING,
            resolveUrl: () => url,
            buildClient: backgroundBuilder.buildClient,
        })

        expect(main.client.driver).toBe('pg')
        expect(background.client.driver).toBe('pg')

        expect(main.database).not.toBe(background.database)
        expect(mainBuilder.built).toHaveLength(1)
        expect(backgroundBuilder.built).toHaveLength(1)

        const mainConfig = recordAt(mainBuilder, 0).config
        expect(mainConfig.maxConnections).toBe(10)
        expect(mainConfig.minConnections).toBe(0)
        expect(mainConfig.connectTimeout).toBe(15_000)
        expect(mainConfig.idleTimeout).toBe(300_000)
        expect(mainConfig.startupParameters).toEqual({
            statement_timeout: '15000',
        })

        const backgroundConfig = recordAt(backgroundBuilder, 0).config
        expect(backgroundConfig.maxConnections).toBe(3)
        expect(backgroundConfig.minConnections).toBe(1)
        expect(backgroundConfig.connectTimeout).toBe(5_000)
        expect(backgroundConfig.idleTimeout).toBe(60_000)
        expect(backgroundConfig.startupParameters).toEqual({
            statement_timeout: '10000',
        })
    })

    it('delegates unsafe synchronously, is callable, and masks then', () => {
        const builder = recordingBuilder()
        const dynamic = new DynamicDatabaseClient({
            label: 'main',
            sizing: POOL_SIZING,
            resolveUrl: () => 'postgresql://user:pass@host:5432/app',
            buildClient: builder.buildClient,
        })
        const client = dynamic.client as unknown as {
            readonly then?: unknown
            readonly safe: unknown
            readonly unsafe: (
                sql: string,
                params?: ReadonlyArray<unknown>
            ) => unknown
            (strings: TemplateStringsArray, ...values: ReadonlyArray<unknown>): unknown
        }

        expect(client.then).toBeUndefined()
        expect(client.safe).toBe(client)
        expect(client.unsafe('SELECT 1', [42])).toEqual({
            sql: 'SELECT 1',
            params: [42],
            index: 0,
        })
        expect(
            client(['SELECT ', ''] as unknown as TemplateStringsArray, 7)
        ).toEqual({ tagged: 0 })

        const record = recordAt(builder, 0)
        expect(record.calls.unsafe).toEqual([
            { sql: 'SELECT 1', params: [42] },
        ])
        expect(record.calls.template).toEqual([['SELECT ?', 7]])
    })

    it('resolves withTransaction, poolStats and other async methods at run time', async () => {
        const builder = recordingBuilder()
        let url = ''
        const dynamic = new DynamicDatabaseClient({
            label: 'main',
            sizing: POOL_SIZING,
            resolveUrl: () => url,
            buildClient: builder.buildClient,
        })
        const client = dynamic.client as unknown as {
            readonly withTransaction: (
                effect: Effect.Effect<string>
            ) => Effect.Effect<unknown>
            readonly poolStats: Effect.Effect<{ readonly used: number }>
        }

        // Build the empty-URL placeholder first (index 0).
        expect(dynamic.client.driver).toBe('pg')
        expect(builder.built).toHaveLength(1)

        const tx = client.withTransaction(Effect.succeed('body'))
        expect(builder.built).toHaveLength(1)
        url = 'postgresql://user:pass@host:5432/second'
        expect(await Effect.runPromise(tx)).toBe(1)
        expect(builder.built).toHaveLength(2)
        expect(recordAt(builder, 0).calls.withTransaction).toHaveLength(0)
        expect(recordAt(builder, 1).calls.withTransaction).toHaveLength(1)

        const stats = client.poolStats
        expect(builder.built).toHaveLength(2)
        url = 'postgresql://user:pass@host:5432/third'
        expect(await Effect.runPromise(stats)).toMatchObject({
            idle: 1,
            used: 2,
            pending: 4,
        })
        expect(builder.built).toHaveLength(3)
    })
})

describe('GlobalDatabasePool split validation', () => {
    const snapshot = {
        current: () => null,
    } as unknown as NodeConfigSnapshotShape
    const managed = {
        configFor: () => ({}),
    } as unknown as ManagedServicesShape
    const envOf = (values: Readonly<Record<string, unknown>>): EnvService =>
        ({
            get: (key: string) => values[key],
        }) as unknown as EnvService

    it('throws eagerly when DB_SERVICE is set but its own credentials are missing', () => {
        expect(
            () =>
                new GlobalDatabasePool.live(
                    snapshot,
                    managed,
                    envOf({ DB_SERVICE: 'health' })
                )
        ).toThrow(/SERVICE_DB_HEALTH_PASSWORD/)
        expect(
            () =>
                new GlobalDatabasePool.live(
                    snapshot,
                    managed,
                    envOf({ DB_SERVICE: 'identity' })
                )
        ).toThrow(/SERVICE_DB_IDENTITY_PASSWORD/)
    })

    it('does not resolve the URL or build clients at construction without DB_SERVICE', () => {
        let snapshotCalls = 0
        const countedSnapshot = {
            current: () => {
                snapshotCalls += 1
                return null
            },
        } as unknown as NodeConfigSnapshotShape

        const pools = new GlobalDatabasePool.live(
            countedSnapshot,
            managed,
            envOf({})
        )

        expect(snapshotCalls).toBe(0)
        expect(pools.client).toBe(pools.main.client)
        expect(pools.backgroundClient).toBe(pools.background.client)
    })
})
