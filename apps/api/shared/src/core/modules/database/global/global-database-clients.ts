import { Logger } from '@nestjs/common'
import {
    layer as pgClientLayer,
    PgClient as PgClientTag,
} from '@effect/sql-pg/PgClient'
import * as PgDrizzle from 'drizzle-orm/effect-postgres'
import { Cause, Context, Effect, Exit, Layer, Scope } from 'effect'
import * as Redacted from 'effect/Redacted'

import {
    globalRelations,
    type GlobalDatabase,
} from './global-database/global-database.service'
import { resolveProcessDatabaseUrl } from './process-database-url'

import type { PgPoolConfig } from '@effect/sql-pg/PgClient'
import type { EnvService } from '../../../../config/env/env.module'
import type { ManagedServicesShape } from '../../managed-services'
import type { NodeConfigSnapshotShape } from '../../node-state/node-config.snapshot'

const logger = new Logger('GlobalDatabaseModule')

/**
 * Pool sizing mapped onto the Effect PgClient pool.
 */
export type PoolSizing = {
    readonly max: number
    readonly min: number
    readonly connectionTimeoutMillis: number
    readonly idleTimeoutMillis: number
    /** Applied PER CONNECTION via startupParameters, so every statement on the pool is bounded. */
    readonly statementTimeoutMs: number
}

/**
 * Inert URL used until onboarding provisions the real database URL. A PgClient built from it has
 * `minConnections: 0`, so building it opens no socket; a query fails as a connection error instead
 * of silently falling back to localhost:5432 (what an empty `pg` connection string did).
 */
export const UNCONFIGURED_DATABASE_URL =
    'postgresql://unconfigured:unconfigured@127.0.0.1:1/unconfigured'

/**
 * Per-process pool sizing. `max` is the only value that multiplies across the
 * fleet (every process opens its own pool), so it is the one that has to be
 * budgeted against Postgres' `max_connections`: 7 API processes × (10 main + 3
 * background) = 91 <= the default 100, leaving margin for admin work. `min` is
 * 0 because most processes are idle most of the time.
 *
 * A request that finds every connection busy waits up to 15 s for one, and an
 * idle connection is kept for 5 minutes rather than re-opened every 30 s: the
 * 5 s/30 s pair turned a burst of concurrent callers into connection churn.
 *
 * Constants, not env: raising one process's ceiling without lowering every
 * other process's is how the fleet exhausts `max_connections`.
 */
export const POOL_SIZING: PoolSizing = {
    max: 10,
    min: 0,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 300_000,
    statementTimeoutMs: 15_000,
}

/**
 * The background pool is deliberately small: its work is periodic and serial, so
 * three connections drain a backlog (two saturated the background pool)
 * while staying inside Postgres' default 100-connection budget: 7 API processes
 * × (10 main + 3 background) = 91 <= 100. One is kept warm (`min: 1`),
 * and an idle connection is kept for 60 s so background pollers do not reconnect
 * every 10 s.
 */
export const BACKGROUND_POOL_SIZING: PoolSizing = {
    max: 3,
    min: 1,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 60_000,
    statementTimeoutMs: 10_000,
}

/**
 * Map the shared pool sizing onto an Effect PgClient pool config.
 *
 * `connectionTimeoutMillis` bounded both checkout and TCP connect in `pg`; `acquireTimeout`
 * covers checkout (including opening a connection) and `connectTimeout` covers the socket connect.
 */
export function pgClientConfig(url: string, sizing: PoolSizing): PgPoolConfig {
    return {
        url: Redacted.make(url),
        maxConnections: sizing.max,
        minConnections: sizing.min,
        connectTimeout: sizing.connectionTimeoutMillis,
        acquireTimeout: sizing.connectionTimeoutMillis,
        idleTimeout: sizing.idleTimeoutMillis,
        startupParameters: {
            statement_timeout: String(sizing.statementTimeoutMs),
        },
    }
}

/**
 * The process database URL resolver, as an Effect service collaborator.
 *
 * Precedence, read through the SAME resolver on every use so the pools follow the platform through
 * onboarding instead of freezing whatever was true at boot:
 *
 * 1. SERVICE PROCESS (`DB_SERVICE` defined): the service's OWN database (`resolveServiceDbUrl`),
 *    never a fallback to the global database.
 * 2. PLATFORM-GLOBAL PROCESS (`DB_SERVICE` undefined): compose-managed global DB
 *    (`MANAGED_GLOBAL_DB_ENABLED=true`) derived from `MANAGED_GLOBAL_DB_*` env.
 * 3. Otherwise the platform-global process uses the URL from the node config SNAPSHOT
 *    (`NodeConfigSnapshot`), which mirrors `node_config` (managed/local or an operator-configured
 *    URL persisted by an earlier boot). The snapshot is read synchronously because the PgClient
 *    proxy resolves the URL inside its synchronous property/query access; the cache is refreshed
 *    on a timer elsewhere.
 *
 * The global database only serves the platform-global ops scope (jobs queue
 * tables and orchestrator control-plane advisory locks/restart ops) — never
 * service or platform application data.
 */
export function buildDatabaseUrlResolver(
    snapshot: Pick<NodeConfigSnapshotShape, 'current'>,
    managedServices: ManagedServicesShape,
    env: EnvService
): () => string {
    let announced = false

    return (): string => {
        const service = env.get('DB_SERVICE')
        const { url, origin } = resolveProcessDatabaseUrl({
            service,
            url: env.get('SERVICE_DB_URL'),
            password: env.get('SERVICE_DB_PASSWORD'),
            managed: managedServices.configFor('globalDb'),
            snapshotUrl: snapshot.current()?.databaseUrl?.trim() ?? '',
        })

        if (!announced) {
            announced = true
            if (url.length === 0) {
                logger.warn(
                    '⚠️  No database URL yet — the pool will connect once onboarding provisions one.'
                )
            } else if (origin === 'service') {
                logger.log(
                    `📦 Own database for ${String(service)} — pool URL from env`
                )
            } else {
                logger.log(
                    origin === 'managed'
                        ? '📦 Platform-global ops database (MANAGED_GLOBAL_DB_ENABLED=true) — pool URL from env'
                        : '📦 Platform-global ops database (node config snapshot)'
                )
            }
        }

        return url
    }
}

/** The service shape `PgClient` provides: `PgClient` + `SqlClient`. */
export type PgClientSession = Context.Service.Shape<typeof PgClientTag>

export type BuiltPgClient = {
    readonly client: PgClientSession
    readonly scope: Scope.Closeable
}

export type BuildPgClient = (
    config: PgPoolConfig,
    label: string
) => BuiltPgClient

/** Builds a scoped PgClient layer and runs the layer's finalizers when `scope` closes. */
const buildScopedPgClient: BuildPgClient = (config) => {
    const scope = Effect.runSync(Scope.make())
    try {
        const context = Effect.runSync(
            Layer.buildWithScope(pgClientLayer(config), scope)
        )
        return { client: Context.get(context, PgClientTag), scope }
    } catch (cause) {
        Effect.runSyncExit(Scope.close(scope, Exit.void))
        throw cause
    }
}

export type DynamicDatabaseClientOptions = {
    readonly label: string
    readonly sizing: PoolSizing
    readonly resolveUrl: () => string
    /** Test seam: replaces the scoped PgClient layer builder (no real connection needed). */
    readonly buildClient?: BuildPgClient | undefined
}

/**
 * One dynamic Effect PgClient proxy.
 *
 * The proxy resolves the current database URL on EVERY use (property access, query, transaction)
 * and rebuilds its scoped PgClient when the URL changes. Building is lazy: constructing this class
 * neither resolves the URL nor opens a connection, so an empty URL at boot starts nothing and a
 * provisioned URL takes effect on the next query. Older scopes stay tracked and are closed by
 * `closeAll`.
 *
 * Drizzle's Effect session calls `client.unsafe(sql, params)` synchronously (then reads
 * `.values`/`.withoutTransform`/`.raw`) and wraps transactions with `client.withTransaction(effect)`.
 * Everything else is delegated, with `then` masked so the proxy is never mistaken for a thenable.
 */
export class DynamicDatabaseClient {
    readonly client: PgClientSession
    readonly database: GlobalDatabase
    private readonly label: string
    private readonly sizing: PoolSizing
    private readonly resolveUrl: () => string
    private readonly buildClient: BuildPgClient
    private readonly scopes: Scope.Closeable[] = []
    private active:
        | { readonly url: string; readonly client: PgClientSession }
        | undefined
    private closed = false

    constructor(options: DynamicDatabaseClientOptions) {
        this.label = options.label
        this.sizing = options.sizing
        this.resolveUrl = options.resolveUrl
        this.buildClient = options.buildClient ?? buildScopedPgClient
        this.client = this.createProxy()
        this.database = Effect.runSync(
            PgDrizzle.makeWithDefaults({ relations: globalRelations }).pipe(
                Effect.provideService(PgClientTag, this.client)
            )
        )
    }

    /**
     * Resolves the active client for the current URL, building a scoped PgClient when the URL
     * changed (or when the first use happens). Empty URLs use the inert placeholder config.
     */
    private ensureActive(): PgClientSession {
        if (this.closed)
            throw new Error(`Global database ${this.label} client is closed`)
        const url = this.resolveUrl().trim()
        if (this.active !== undefined && this.active.url === url)
            return this.active.client

        const unconfigured = url.length === 0
        const config = pgClientConfig(
            unconfigured ? UNCONFIGURED_DATABASE_URL : url,
            unconfigured ? { ...this.sizing, min: 0 } : this.sizing
        )
        const built = this.buildClient(config, this.label)
        this.scopes.push(built.scope)
        this.active = { url, client: built.client }
        return built.client
    }

    private createProxy(): PgClientSession {
        const owner = this
        let proxy!: PgClientSession
        const target = function (
            this: unknown,
            first: TemplateStringsArray | string,
            ...rest: ReadonlyArray<unknown>
        ): unknown {
            const client = owner.ensureActive()
            return Reflect.apply(
                client as unknown as (...args: unknown[]) => unknown,
                client,
                [first, ...rest]
            )
        }

        proxy = new Proxy(target, {
            get(_target, property) {
                if (property === 'then') return undefined
                if (property === 'safe') return proxy
                if (property === 'unsafe') {
                    return (
                        query: string,
                        params?: ReadonlyArray<unknown>
                    ) => owner.ensureActive().unsafe(query, params)
                }
                if (property === 'withTransaction') {
                    return <A, E, R>(effect: Effect.Effect<A, E, R>) =>
                        Effect.suspend(() =>
                            owner.ensureActive().withTransaction(effect)
                        )
                }
                if (property === 'notify') {
                    return (channel: string, payload: string) =>
                        Effect.suspend(() =>
                            owner.ensureActive().notify(channel, payload)
                        )
                }
                if (property === 'listen') {
                    return (channel: string) =>
                        Effect.suspend(() =>
                            owner.ensureActive().listen(channel)
                        )
                }
                if (property === 'queryTextValues') {
                    return (
                        query: string,
                        params?: ReadonlyArray<unknown>
                    ) =>
                        Effect.suspend(() =>
                            owner.ensureActive().queryTextValues(query, params)
                        )
                }
                if (property === 'poolStats') {
                    return Effect.suspend(() => owner.ensureActive().poolStats)
                }
                if (property === 'reserve') {
                    return Effect.suspend(() => owner.ensureActive().reserve)
                }
                if (property === 'withoutTransforms') {
                    return () => owner.ensureActive().withoutTransforms()
                }

                const client = owner.ensureActive()
                const value = Reflect.get(client, property, client)
                return typeof value === 'function'
                    ? value.bind(client)
                    : value
            },
            apply(_target, _thisArg, args) {
                const client = owner.ensureActive()
                return Reflect.apply(
                    client as unknown as (...args: unknown[]) => unknown,
                    client,
                    args
                )
            },
        }) as PgClientSession

        return proxy
    }

    /** Closes every PgClient scope built by this proxy. Idempotent; never fails. */
    closeAll(): Effect.Effect<void> {
        return Effect.suspend(() => {
            this.closed = true
            this.active = undefined
            const scopes = this.scopes.splice(0, this.scopes.length)
            return Effect.forEach(
                scopes,
                (scope) =>
                    Scope.close(scope, Exit.void).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Global database ${this.label} client close failed: ${Cause.pretty(cause)}`
                            )
                        )
                    ),
                { discard: true }
            )
        })
    }
}
