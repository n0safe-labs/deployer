import { Effect, Scope } from 'effect'
import * as Redacted from 'effect/Redacted'
import { describe, expect, it, vi } from 'vitest'

import {
    PLATFORM_DATABASE_POOL_SIZING,
    PlatformDatabaseResource,
} from './platform-database'
import { PlatformDatabaseLifecycle } from './platform-database-lifecycle'

import type { PgPoolConfig } from '@effect/sql-pg/PgClient'
import type { EnvService } from '../../../../config/env/env.module'
import type { ManagedServicesShape } from '../../managed-services'
import type {
    BuildPgClient,
    PgClientSession,
} from './global-database-clients'

function envOf(values: Readonly<Record<string, unknown>>): EnvService {
    return {
        get: (key: string) => values[key],
    } as unknown as EnvService
}

function managedOf(globalDb: Record<string, unknown>): {
    readonly managed: ManagedServicesShape
    readonly configFor: ReturnType<typeof vi.fn>
} {
    const configFor = vi.fn(() => globalDb)
    return {
        managed: { configFor } as unknown as ManagedServicesShape,
        configFor,
    }
}

type BuiltRecord = {
    readonly config: PgPoolConfig
    closed: boolean
}

function recordingBuilder(): {
    readonly buildClient: BuildPgClient
    readonly built: BuiltRecord[]
} {
    const built: BuiltRecord[] = []
    const buildClient: BuildPgClient = (config) => {
        const record: BuiltRecord = { config, closed: false }
        const scope = Effect.runSync(Scope.make())
        Effect.runSync(
            Scope.addFinalizer(
                scope,
                Effect.sync(() => {
                    record.closed = true
                })
            )
        )
        let client!: PgClientSession
        const fake = Object.assign(
            function () {
                return { raw: Effect.succeed([]) }
            },
            {
                unsafe: vi.fn(() => ({
                    raw: Effect.succeed([]),
                    values: Effect.succeed([]),
                    withoutTransform: Effect.succeed([]),
                })),
                withTransaction: (effect: unknown) => effect,
                notify: () => Effect.void,
                listen: () => Effect.void,
                queryTextValues: () => Effect.succeed({}),
                reserve: Effect.succeed({}),
                poolStats: Effect.succeed({
                    idle: 0,
                    used: 0,
                    acquiring: 0,
                    pending: 0,
                    min: 0,
                    max: 2,
                }),
                withoutTransforms: () => client,
                driver: 'pg',
                config,
                safe: undefined as unknown,
            }
        )
        client = fake as unknown as PgClientSession
        built.push(record)
        return { client, scope }
    }
    return { buildClient, built }
}

function configUrl(config: PgPoolConfig): string {
    if (config.url === undefined) throw new Error('missing config URL')
    return Redacted.value(config.url)
}

describe('PlatformDatabaseResource', () => {
    it('derives platform_db from PLATFORM_DB_PASSWORD and closes the pool through its lifecycle', async () => {
        const { buildClient, built } = recordingBuilder()
        const { managed, configFor } = managedOf({
            enabled: false,
            host: 'global-db',
            port: 5433,
        })

        const resource = new PlatformDatabaseResource.live({
            env: envOf({ PLATFORM_DB_PASSWORD: 'p@ss/word' }),
            managed,
            buildClient,
        })

        expect(configFor).toHaveBeenCalledWith('globalDb')
        expect(resource.database).toBeDefined()
        // Construction validates the resolver but opens nothing until a query runs.
        expect(built).toHaveLength(0)
        await Effect.runPromise(resource.probe())
        expect(built).toHaveLength(1)
        expect(configUrl(built[0]!.config)).toBe(
            'postgresql://platform:p%40ss%2Fword@global-db:5433/platform_db'
        )
        expect(built[0]!.config.maxConnections).toBe(
            PLATFORM_DATABASE_POOL_SIZING.max
        )
        expect(built[0]!.config.minConnections).toBe(0)
        expect(built[0]!.config.startupParameters).toEqual({
            statement_timeout: '15000',
        })

        await Effect.runPromise(
            new PlatformDatabaseLifecycle.live(() =>
                resource.closeAll()
            ).onModuleDestroy()
        )
        expect(built[0]!.closed).toBe(true)
    })

    it('accepts an explicit PLATFORM_DB_URL without a password', async () => {
        const { buildClient, built } = recordingBuilder()
        const { managed } = managedOf({ enabled: false, host: 'global-db', port: 5432 })
        const explicitUrl =
            'postgresql://platform:pw@explicit-host:5432/platform_db'

        const resource = new PlatformDatabaseResource.live({
            env: envOf({ PLATFORM_DB_URL: explicitUrl }),
            managed,
            buildClient,
        })

        await Effect.runPromise(resource.probe())
        expect(built).toHaveLength(1)
        expect(configUrl(built[0]!.config)).toBe(explicitUrl)
    })

    it('fails boot eagerly when PLATFORM_DB_PASSWORD is missing or empty', () => {
        const { buildClient } = recordingBuilder()
        const { managed } = managedOf({ enabled: false, host: 'global-db', port: 5432 })

        expect(
            () =>
                new PlatformDatabaseResource.live({
                    env: envOf({}),
                    managed,
                    buildClient,
                })
        ).toThrow(/PLATFORM_DB_PASSWORD/)
        expect(
            () =>
                new PlatformDatabaseResource.live({
                    env: envOf({ PLATFORM_DB_PASSWORD: '' }),
                    managed,
                    buildClient,
                })
        ).toThrow(/PLATFORM_DB_PASSWORD/)
    })
})

describe('PlatformDatabaseLifecycle', () => {
    it('is a no-op when nothing was created', async () => {
        await expect(
            Effect.runPromise(
                new PlatformDatabaseLifecycle.live().onModuleDestroy()
            )
        ).resolves.toBeUndefined()
    })

    it('reports close failures without throwing', async () => {
        const close = vi.fn(() => Effect.die(new Error('platform down')))
        await expect(
            Effect.runPromise(
                new PlatformDatabaseLifecycle.live(close).onModuleDestroy()
            )
        ).resolves.toBeUndefined()
        expect(close).toHaveBeenCalledTimes(1)
    })
})
