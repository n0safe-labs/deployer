import { defineRelations } from 'drizzle-orm'
/**
 * GlobalDatabaseModule — Provides GLOBAL_DATABASE_POOL, GLOBAL_DATABASE_CONNECTION, and GlobalDatabaseService.
 *
 * @Global() so database services are available to all modules.
 *
 * DATABASE_URL is NEVER read from the environment at runtime. The database URL
 * is resolved by the Phase 0 dev bootstrap injector (SetupDevService), which
 * persists the URL to the node config (the node's agent, or the local SQLite
 * `node_config` table when no agent answers).
 *
 * TWO POOLS, ONE URL: a request pool shared by every request-serving provider
 * (max 10) and a small background pool (max 2) for pollers and refreshers, so a
 * slow outbox retry cannot occupy a request-serving connection. Both are built
 * from the same lazy URL resolver and configured with explicit sizing
 * (max, min, timeouts, statement_timeout) for production readiness.
 *
 * The pool factory injects `NodeConfigSnapshot` (owned by NodeStateModule) for
 * the URL: the repository read is async now, while the pool's per-connect
 * resolver is synchronous. LocalDatabaseModule is imported so the repositories'
 * dependency on LocalDatabaseService is available.
 *
 * If no URL is set, the module THROWS — the app must not start without a database.
 * The setup wizard runs in a separate sub-app (SetupSubAppModule) that does NOT
 * import this module.
 *
 * IMPORTANT: Probe happens AFTER module init (in OrchestratorService), NOT inside
 * forRoot(). This ensures structured diagnostic messages, not generic DI errors.
 */

import { Logger } from '@nestjs/common'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Context } from 'effect'
import { Client, Pool } from 'pg'

import {
    createGlobalModule,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import * as globalSchema from '@deployer/schema/global'

import { EnvModule, EnvService } from '../../../../config/env/env.module'
import {
    ManagedServices,
    ManagedServicesModule,
    type ManagedServicesShape,
} from '../../managed-services'
import {
    NodeConfigSnapshot,
    type NodeConfigSnapshotShape,
} from '../../node-state/node-config.snapshot'
import { NodeStateModule } from '../../node-state/node-state.module'
import {
    GLOBAL_DATABASE_BACKGROUND_CONNECTION,
    GLOBAL_DATABASE_BACKGROUND_POOL,
    GLOBAL_DATABASE_BACKGROUND_SERVICE,
    GLOBAL_DATABASE_CONNECTION,
    GLOBAL_DATABASE_POOL,
} from '../database-connection'
import { LocalDatabaseModule } from '../local/local-database.module'

import { DatabasePoolMetricsService } from './database-pool-metrics/database-pool-metrics.service'
import { GlobalDatabasePoolLifecycle } from './global-database-lifecycle/global-database-lifecycle.service'
import { GlobalDatabaseService } from './global-database/global-database.service'
import { resolveProcessDatabaseUrl } from './process-database-url'
import { ServiceMigrationBootstrap } from './service-migration-bootstrap'

const logger = new Logger('GlobalDatabaseModule')

/**
 * A `pg.Pool` whose connection string is resolved WHEN A CONNECTION IS MADE.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The API is started by compose BEFORE onboarding provisions anything, so
 * `node_config` has no URL at factory time. Building the pool from that empty
 * value is not a neutral placeholder: `pg` treats an empty `connectionString`
 * as ABSENT and falls back to the PG* environment / the `localhost:5432`
 * default, so every query then fails for the whole life of the process with
 *
 *   connect ECONNREFUSED 127.0.0.1:5432
 *
 * — which is what silently broke every global-database read and write after a
 * SUCCESSFUL onboarding: event-log persistence, mesh cluster sync, the outbound
 * dispatcher, and `/setup/done`. Readiness still said `database: up` because its
 * indicator is driven by the lifecycle probe, not by this pool, so the failure
 * stayed invisible until a page was rendered.
 *
 * ── WHY A `Client` SUBCLASS ─────────────────────────────────────────────────
 * There is no lazy hook on the connection string itself: `ConnectionParameters`
 * calls `parse(config.connectionString)` EAGERLY, and `pg-pool` copies the
 * options with `Object.assign({}, options)`, which INVOKES an accessor and
 * freezes its value. Both were measured, not assumed:
 *
 *   getter retained on pool.options: true
 *   value at construction        : postgresql://…@first-host:5432/firstdb
 *   after url change -> host     : first-host     <- frozen, not re-read
 *
 * `pg-pool` builds every connection through `new this.Client(this.options)`, and
 * `PoolConfig.Client` is a SUPPORTED option, so supplying a constructor that
 * resolves the URL itself is the seam that stays within the API. It runs once per
 * NEW client, so a connection opened AFTER the wizard persisted the URL uses it;
 * connections already open are reused as normal.
 *
 * Extending `Client` (rather than reimplementing) keeps `connection`,
 * `isConnected()` and the idle/release lifecycle `pg-pool` drives intact.
 */
type PoolSizing = {
    readonly max: number
    readonly min: number
    readonly connectionTimeoutMillis: number
    readonly idleTimeoutMillis: number
    /** Applied PER CONNECTION via libpq's `options`, so every statement on the pool is bounded. */
    readonly statementTimeoutMs: number
}

/**
 * Build a pool over a lazily resolved URL.
 *
 * `statement_timeout` travels in the connection's startup `options`, not in a
 * per-query wrapper: a query that runs past it is cancelled by Postgres itself,
 * including one a caller forgot to bound.
 */
export function resolveUrlPool(
    resolve: () => string,
    sizing: PoolSizing
): Pool {
    class ResolvedClient extends Client {
        constructor() {
            super({
                connectionString: resolve(),
                options: `-c statement_timeout=${String(sizing.statementTimeoutMs)}`,
            })
        }
    }

    return new Pool({
        Client: ResolvedClient,
        max: sizing.max,
        min: sizing.min,
        connectionTimeoutMillis: sizing.connectionTimeoutMillis,
        idleTimeoutMillis: sizing.idleTimeoutMillis,
        allowExitOnIdle: false,
    })
}

/**
 * Per-process pool sizing. `max` is the only value that multiplies across the
 * fleet (every process opens its own pool), so it is the one that has to be
 * budgeted against Postgres' `max_connections`: 10 per process × the full stack
 * (BFF + five services + setup ≈ 8 pools) = 80 of 100, leaving ~20 for admin
 * work. `min` is 0 because most processes are idle most of the time.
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
 * The background pool is deliberately tiny: its work is periodic and serial, so
 * two connections drain a backlog while leaving the other 98 of Postgres'
 * budget to request-serving pools. One is kept warm (`min: 1`), so a poller
 * does not pay a connect on every tick.
 */
export const BACKGROUND_POOL_SIZING: PoolSizing = {
    max: 2,
    min: 1,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
    statementTimeoutMs: 10_000,
}

/**
 * The shared pool, as an Effect service.
 *
 * Precedence, read through the SAME resolver on every connect so the pool follows the platform through
 * onboarding instead of freezing whatever was true at boot:
 *
 * 1. COMPOSE-MANAGED DB (`MANAGED_GLOBAL_DB_ENABLED=true`): the URL is deterministic from
 *    `MANAGED_GLOBAL_DB_*` env.
 * 2. Otherwise the URL from the node config SNAPSHOT (`NodeConfigSnapshot`), which mirrors `node_config`
 *    (managed/local or an operator-configured URL persisted by an earlier boot). The snapshot is read
 *    synchronously because `pg` resolves the connection string inside its own synchronous `Client`
 *    constructor; the cache is refreshed on a timer elsewhere.
 */
export class GlobalDatabasePool extends Context.Service<
    GlobalDatabasePool,
    GlobalDatabasePoolShape
>()('shared/GlobalDatabasePool') {
    /**
     * Both collaborators are constructor arguments: `pg` builds a client synchronously, so the pool has
     * to exist as a value, not as something a method yields.
     */
    static readonly live = class GlobalDatabasePoolImpl implements GlobalDatabasePoolShape {
        readonly pool: Pool
        readonly backgroundPool: Pool

        constructor(
            snapshot: NodeConfigSnapshotShape,
            managed: ManagedServicesShape,
            env: EnvService
        ) {
            // Both pools share ONE resolver: a URL the orchestrator writes after
            // boot reaches the request pool and the background pool alike.
            const resolveUrl = buildDatabaseUrlResolver(snapshot, managed, env)
            // A split-mode misconfiguration (no DB_SERVICE, no credentials) must stop the boot HERE, once and with its reason, not
            // surface as a connection error on every query. Shared mode resolves lazily as before: its URL may not exist yet.
            if (env.get('SERVICE_DB_MODE') === 'split') resolveUrl()
            this.pool = buildPool(resolveUrl, POOL_SIZING, 'main')
            this.backgroundPool = buildPool(
                resolveUrl,
                BACKGROUND_POOL_SIZING,
                'background'
            )
        }
    }
}

/** What the pools expose: the raw `pg.Pool`s the rest of the module derives its tokens from. */
export type GlobalDatabasePoolShape = {
    readonly pool: Pool
    readonly backgroundPool: Pool
}

function buildDatabaseUrlResolver(
    snapshot: Pick<NodeConfigSnapshotShape, 'current'>,
    managedServices: ManagedServicesShape,
    env: EnvService
): () => string {
    let announced = false

    return (): string => {
        const { url, origin } = resolveProcessDatabaseUrl({
            mode: env.get('SERVICE_DB_MODE'),
            service: env.get('DB_SERVICE'),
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
                    `📦 Own database for ${String(env.get('DB_SERVICE'))} (SERVICE_DB_MODE=split) — pool URL from env`
                )
            } else {
                logger.log(
                    origin === 'managed'
                        ? '📦 Compose-managed global DB (MANAGED_GLOBAL_DB_ENABLED=true) — pool URL from env'
                        : '📦 Creating shared database pools (main + background)'
                )
            }
        }

        return url
    }
}

function buildPool(
    resolveUrl: () => string,
    sizing: PoolSizing,
    label: string
): Pool {
    const pool = resolveUrlPool(resolveUrl, sizing)
    pool.on('error', (error) => {
        logger.error(`🚨 ${label} pool error: ${error.message}`)
    })
    return pool
}

export const GlobalDatabaseModule = createGlobalModule({
    imports: [
        LocalDatabaseModule,
        EnvModule,
        ManagedServicesModule,
        NodeStateModule,
    ],
    providers: [
        // NodeConfigRepository is imported from NodeStateModule (its single
        // owner) rather than redeclared: two declarations = two instances,
        // which the SC8 guard rejects.
        // Owns the teardown of the shared pool above. Registered HERE (not in a
        // supervisor) because the pool is created UNCONDITIONALLY by the
        // factory, while database supervisors are registered only for a
        // locally-managed database — and never inside the setup-wizard /
        // mesh-initializer contexts, which each build their own pool.
        effectHostProvider(),
        {
            provide: GlobalDatabasePoolLifecycle,
            useFactory: (
                pool: Pool | undefined,
                backgroundPool: Pool | undefined
            ) => new GlobalDatabasePoolLifecycle.live(pool, backgroundPool),
            inject: [
                { token: GLOBAL_DATABASE_POOL, optional: true },
                { token: GLOBAL_DATABASE_BACKGROUND_POOL, optional: true },
            ],
        },
        serviceLifecycle(GlobalDatabasePoolLifecycle),
        {
            provide: GlobalDatabasePool,
            useFactory: (
                snapshot: NodeConfigSnapshotShape,
                managed: ManagedServicesShape,
                env: EnvService
            ) => new GlobalDatabasePool.live(snapshot, managed, env),
            inject: [NodeConfigSnapshot, ManagedServices, EnvService],
        },
        {
            provide: GLOBAL_DATABASE_POOL,
            useFactory: (pools: GlobalDatabasePoolShape) => pools.pool,
            inject: [GlobalDatabasePool],
        },
        {
            provide: GLOBAL_DATABASE_BACKGROUND_POOL,
            useFactory: (pools: GlobalDatabasePoolShape) =>
                pools.backgroundPool,
            inject: [GlobalDatabasePool],
        },
        {
            provide: GLOBAL_DATABASE_CONNECTION,
            useFactory: (pool: Pool) =>
                drizzle({
                    client: pool,
                    relations: defineRelations(globalSchema),
                }),
            inject: [GLOBAL_DATABASE_POOL],
        },
        {
            provide: GLOBAL_DATABASE_BACKGROUND_CONNECTION,
            useFactory: (pool: Pool) =>
                drizzle({
                    client: pool,
                    relations: defineRelations(globalSchema),
                }),
            inject: [GLOBAL_DATABASE_BACKGROUND_POOL],
        },
        {
            provide: GlobalDatabaseService,
            useFactory: (pool: Pool) =>
                new GlobalDatabaseService.live(
                    drizzle({
                        client: pool,
                        relations: defineRelations(globalSchema),
                    })
                ),
            inject: [GLOBAL_DATABASE_POOL],
        },
        {
            // A SECOND instance of the same shape, over the background pool:
            // background code injects `BackgroundDatabasePort`, never
            // `DatabasePort`, so it cannot borrow a request connection.
            provide: GLOBAL_DATABASE_BACKGROUND_SERVICE,
            useFactory: (pool: Pool) =>
                new GlobalDatabaseService.live(
                    drizzle({
                        client: pool,
                        relations: defineRelations(globalSchema),
                    })
                ),
            inject: [GLOBAL_DATABASE_BACKGROUND_POOL],
        },
        {
            provide: DatabasePoolMetricsService,
            useFactory: (pool: Pool, backgroundPool: Pool) =>
                new DatabasePoolMetricsService.live(pool, backgroundPool),
            inject: [GLOBAL_DATABASE_POOL, GLOBAL_DATABASE_BACKGROUND_POOL],
        },
        serviceLifecycle(DatabasePoolMetricsService),
        // The ORCHESTRATOR applies service migrations; the boot only VERIFIES that the journal matches the service's own
        // folder and fails closed when it does not. `SERVICE_DB_MIGRATE_ON_BOOT=true` is the standalone/dev opt-in that
        // applies here instead. In `shared` mode this does nothing, because the BFF migrates the shared database.
        {
            provide: ServiceMigrationBootstrap,
            useFactory: (
                env: EnvService,
                pool: Pool,
                database: GlobalDatabaseService['Service']
            ) =>
                new ServiceMigrationBootstrap.live({
                    mode: env.get('SERVICE_DB_MODE'),
                    service: env.get('DB_SERVICE'),
                    database,
                    pool,
                    migrateOnBoot: env.get('SERVICE_DB_MIGRATE_ON_BOOT'),
                }),
            inject: [EnvService, GLOBAL_DATABASE_POOL, GlobalDatabaseService],
        },
        serviceLifecycle(ServiceMigrationBootstrap),
    ],
    // NodeConfigRepository is NOT re-exported: it is owned by NodeStateModule,
    // which this module imports. NestJS validates exports against the module's
    // OWN providers + imported module metatypes, so a class token that only
    // arrives through an imported @Global() module is not exportable from here
    // (UnknownExportException). Consumers inject it directly from NodeStateModule.
    exports: [
        GlobalDatabaseService,
        GLOBAL_DATABASE_CONNECTION,
        GLOBAL_DATABASE_POOL,
        GLOBAL_DATABASE_BACKGROUND_CONNECTION,
        GLOBAL_DATABASE_BACKGROUND_POOL,
        GLOBAL_DATABASE_BACKGROUND_SERVICE,
    ],
})
