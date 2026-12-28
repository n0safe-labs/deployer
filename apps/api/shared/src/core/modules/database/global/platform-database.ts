import { sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { resolvePlatformDbUrl } from '@deployer/env'

import {
    DynamicDatabaseClient,
    type BuildPgClient,
    type PoolSizing,
} from './global-database-clients'

import type { EnvService } from '../../../../config/env/env.module'
import type { ManagedServicesShape } from '../../managed-services'
import type { GlobalDatabase } from './global-database/global-database.service'

/**
 * Sizing for the dedicated platform pool.
 *
 * Platform topology is mandatory (`platform_db`), and only the platform consumers use it.
 * Budgeted like the other pools: 7 API processes × 2 = 14 connections on top of the global pools.
 */
export const PLATFORM_DATABASE_POOL_SIZING: PoolSizing = {
    max: 2,
    min: 0,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 60_000,
    statementTimeoutMs: 15_000,
}

export type PlatformDatabaseResourceShape = {
    /** The Drizzle handle platform tables are read/written through. */
    readonly database: GlobalDatabase
    /** Runs `SELECT 1`; `false` when the platform database cannot answer. */
    readonly probe: () => Effect.Effect<boolean>
    /** Closes the dedicated platform pool. */
    readonly closeAll: () => Effect.Effect<void>
}

export type PlatformDatabaseResourceDeps = {
    readonly env: EnvService
    readonly managed: ManagedServicesShape
    /** Test seam: replaces the scoped PgClient layer builder for the dedicated pool. */
    readonly buildClient?: BuildPgClient | undefined
}

/**
 * The platform database resource.
 *
 * Platform data always has its own `platform_db` (role `platform`): there is no shared
 * global-handle reuse. An explicit non-empty `PLATFORM_DB_URL` wins; otherwise the URL is
 * derived from `PLATFORM_DB_PASSWORD` on the global server.
 *
 * The URL resolver is called once at construction so a missing `PLATFORM_DB_PASSWORD` fails the
 * boot with its reason, mirroring `GlobalDatabasePool` validation. The dynamic client itself stays
 * lazy: no connection is opened until a query runs.
 */
export class PlatformDatabaseResource extends Context.Service<
    PlatformDatabaseResource,
    PlatformDatabaseResourceShape
>()('shared/PlatformDatabaseResource') {
    static readonly live = class PlatformDatabaseResourceImpl implements PlatformDatabaseResourceShape {
        readonly database: GlobalDatabase
        private readonly client: DynamicDatabaseClient

        constructor(deps: PlatformDatabaseResourceDeps) {
            const resolveUrl = (): string =>
                resolvePlatformDbUrl(
                    {
                        PLATFORM_DB_URL: deps.env.get('PLATFORM_DB_URL'),
                        PLATFORM_DB_PASSWORD:
                            deps.env.get('PLATFORM_DB_PASSWORD'),
                    },
                    deps.managed.configFor('globalDb')
                )
            // A missing password (or an unusable managed global server) must stop the boot HERE,
            // once and with its reason, not surface as a connection error on every platform query.
            resolveUrl()
            const client = new DynamicDatabaseClient({
                label: 'platform',
                sizing: PLATFORM_DATABASE_POOL_SIZING,
                resolveUrl,
                buildClient: deps.buildClient,
            })
            this.client = client
            this.database = client.database
        }

        probe(): Effect.Effect<boolean> {
            const client = this.client
            return Effect.suspend(() =>
                client.database.execute(sql`SELECT 1`)
            ).pipe(
                Effect.as(true),
                Effect.catchCause(() => Effect.succeed(false))
            )
        }

        closeAll(): Effect.Effect<void> {
            return this.client.closeAll()
        }
    }
}
