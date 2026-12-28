/**
 * GlobalDatabaseModule — Provides the Effect global database handles/pools.
 *
 * @Global() so database services are available to all modules.
 *
 * ── WHAT THE GLOBAL DATABASE IS FOR ─────────────────────────────────────────
 * The global database is ONLY the platform-global ops database:
 *   - the jobs queue tables (`job_queue_*`);
 *   - orchestrator control-plane advisory locks and restart/bootstrap ops.
 * It never holds service tables (auth/user/project/etc live in each service's
 * own database; platform data lives in `platform_db`).
 *
 * DATABASE_URL is NEVER read from the environment at runtime. The database URL
 * is resolved by the setup/onboarding path and persisted to `node_config`, or,
 * when managed, derived from the `MANAGED_GLOBAL_DB_*` env block.
 *
 * TWO EFFECT CLIENTS, ONE URL: a request-serving Effect `PgClient` proxy shared
 * by every request-serving provider (max 10) and a small background proxy (max 3)
 * for pollers and refreshers, so a slow outbox retry cannot occupy a
 * request-serving connection. Both resolve the SAME lazy URL resolver and each
 * rebuilds its own scoped `PgClient` when the resolved URL changes (empty URL at
 * boot → inert placeholder with `minConnections: 0`, no connection opened).
 *
 * The global pool service injects `NodeConfigSnapshot` (owned by
 * NodeStateModule) for the URL: the repository read is async now, while the
 * per-connect/per-use resolvers are synchronous. LocalDatabaseModule is imported
 * so the repositories' dependency on LocalDatabaseService is available.
 *
 * If `DB_SERVICE` is undefined (platform-global ops process), the dynamic clients
 * build inert placeholders until onboarding provisions a URL. A service process
 * (`DB_SERVICE` defined) resolves its mandatory own-database URL eagerly, so a
 * missing credential stops the boot before serving.
 *
 * IMPORTANT: The probe happens AFTER module init (startup guard / bootstrap
 * pipeline), NOT inside forRoot(). This ensures structured diagnostic messages,
 * not generic DI errors.
 */

import { Context, Effect } from 'effect'

import {
    createGlobalModule,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'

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
import {
    BACKGROUND_POOL_SIZING,
    DynamicDatabaseClient,
    POOL_SIZING,
    buildDatabaseUrlResolver,
    type PgClientSession,
} from './global-database-clients'
import {
    GlobalDatabaseService,
    type GlobalDatabase,
} from './global-database/global-database.service'
import { GlobalDatabasePoolLifecycle } from './global-database-lifecycle/global-database-lifecycle.service'
import { PlatformDatabaseLifecycle } from './platform-database-lifecycle'
import {
    PlatformDatabaseResource,
    type PlatformDatabaseResourceShape,
} from './platform-database'
import { ServiceMigrationBootstrap } from './service-migration-bootstrap'

export {
    BACKGROUND_POOL_SIZING,
    POOL_SIZING,
} from './global-database-clients'
export type { PoolSizing } from './global-database-clients'

/**
 * The shared dynamic clients, as an Effect service.
 *
 * Both dynamic clients share ONE URL resolver: a URL the orchestrator writes after
 * boot reaches the request client and the background client alike.
 */
export class GlobalDatabasePool extends Context.Service<
    GlobalDatabasePool,
    GlobalDatabasePoolShape
>()('shared/GlobalDatabasePool') {
    /**
     * Both collaborators are constructor arguments: the Effect clients are created
     * synchronously by the module, while URL resolution and scoped PgClient construction
     * stay lazy inside the proxies.
     */
    static readonly live = class GlobalDatabasePoolImpl implements GlobalDatabasePoolShape {
        readonly resolveUrl: () => string
        readonly main: DynamicDatabaseClient
        readonly background: DynamicDatabaseClient
        readonly client: PgClientSession
        readonly backgroundClient: PgClientSession
        readonly database: GlobalDatabase
        readonly backgroundDatabase: GlobalDatabase

        constructor(
            snapshot: NodeConfigSnapshotShape,
            managed: ManagedServicesShape,
            env: EnvService
        ) {
            const resolveUrl = buildDatabaseUrlResolver(
                snapshot,
                managed,
                env
            )
            // A service-process misconfiguration (DB_SERVICE with missing credentials) must stop the boot HERE, once and with its reason, not
            // surface as a connection error on every query. A platform-global process (no DB_SERVICE) resolves lazily as before: its URL may not exist yet.
            if (env.get('DB_SERVICE') !== undefined) resolveUrl()
            this.resolveUrl = resolveUrl
            this.main = new DynamicDatabaseClient({
                label: 'main',
                sizing: POOL_SIZING,
                resolveUrl,
            })
            this.background = new DynamicDatabaseClient({
                label: 'background',
                sizing: BACKGROUND_POOL_SIZING,
                resolveUrl,
            })
            this.client = this.main.client
            this.backgroundClient = this.background.client
            this.database = this.main.database
            this.backgroundDatabase = this.background.database
        }

        closeAll(): Effect.Effect<void> {
            return Effect.all(
                [this.main.closeAll(), this.background.closeAll()],
                { concurrency: 'unbounded' }
            ).pipe(Effect.asVoid)
        }
    }
}

/** What the shared service exposes: the dynamic clients and the tokens derived from them. */
export type GlobalDatabasePoolShape = {
    readonly resolveUrl: () => string
    readonly main: DynamicDatabaseClient
    readonly background: DynamicDatabaseClient
    readonly client: PgClientSession
    readonly backgroundClient: PgClientSession
    readonly database: GlobalDatabase
    readonly backgroundDatabase: GlobalDatabase
    readonly closeAll: () => Effect.Effect<void>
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
        // Owns the teardown of the dynamic Effect clients above. Registered HERE
        // (not in a supervisor) because the clients are created UNCONDITIONALLY by the factory,
        // while database supervisors are registered only for a locally-managed database — and never
        // inside the setup-wizard / mesh-initializer contexts, which each build their own clients.
        effectHostProvider(),
        {
            provide: GlobalDatabasePoolLifecycle,
            useFactory: (pools: GlobalDatabasePoolShape | undefined) =>
                new GlobalDatabasePoolLifecycle.live(
                    pools === undefined
                        ? undefined
                        : () => pools.main.closeAll(),
                    pools === undefined
                        ? undefined
                        : () => pools.background.closeAll()
                ),
            inject: [{ token: GlobalDatabasePool, optional: true }],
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
            useFactory: (pools: GlobalDatabasePoolShape) => pools.client,
            inject: [GlobalDatabasePool],
        },
        {
            provide: GLOBAL_DATABASE_BACKGROUND_POOL,
            useFactory: (pools: GlobalDatabasePoolShape) =>
                pools.backgroundClient,
            inject: [GlobalDatabasePool],
        },
        {
            provide: GLOBAL_DATABASE_CONNECTION,
            useFactory: (pools: GlobalDatabasePoolShape) => pools.database,
            inject: [GlobalDatabasePool],
        },
        {
            provide: GLOBAL_DATABASE_BACKGROUND_CONNECTION,
            useFactory: (pools: GlobalDatabasePoolShape) =>
                pools.backgroundDatabase,
            inject: [GlobalDatabasePool],
        },
        {
            provide: GlobalDatabaseService,
            useFactory: (database: GlobalDatabase) =>
                new GlobalDatabaseService.live(database),
            inject: [GLOBAL_DATABASE_CONNECTION],
        },
        // The platform database handle: always a dedicated platform pool over platform_db. The
        // resource eagerly validates the platform URL so a missing PLATFORM_DB_PASSWORD stops the
        // boot here.
        {
            provide: PlatformDatabaseResource,
            useFactory: (
                env: EnvService,
                managed: ManagedServicesShape
            ) =>
                new PlatformDatabaseResource.live({
                    env,
                    managed,
                }),
            inject: [EnvService, ManagedServices],
        },
        {
            provide: PlatformDatabaseLifecycle,
            useFactory: (resource: PlatformDatabaseResourceShape | undefined) =>
                new PlatformDatabaseLifecycle.live(
                    resource === undefined
                        ? undefined
                        : () => resource.closeAll()
                ),
            inject: [{ token: PlatformDatabaseResource, optional: true }],
        },
        serviceLifecycle(PlatformDatabaseLifecycle),
        {
            // A SECOND instance of the same shape, over the background client:
            // background code injects `BackgroundDatabasePort`, never
            // `DatabasePort`, so it cannot borrow a request connection.
            provide: GLOBAL_DATABASE_BACKGROUND_SERVICE,
            useFactory: (database: GlobalDatabase) =>
                new GlobalDatabaseService.live(database),
            inject: [GLOBAL_DATABASE_BACKGROUND_CONNECTION],
        },
        {
            provide: DatabasePoolMetricsService,
            useFactory: (
                pool: PgClientSession,
                backgroundPool: PgClientSession
            ) => new DatabasePoolMetricsService.live(pool, backgroundPool),
            inject: [GLOBAL_DATABASE_POOL, GLOBAL_DATABASE_BACKGROUND_POOL],
        },
        serviceLifecycle(DatabasePoolMetricsService),
        // The ORCHESTRATOR applies service migrations; the boot only VERIFIES that the journal matches the service's own
        // folder and fails closed when it does not. `SERVICE_DB_MIGRATE_ON_BOOT=true` is the standalone/dev opt-in that
        // applies here instead. A platform-global process without `DB_SERVICE` has no service schema and skips this.
        {
            provide: ServiceMigrationBootstrap,
            useFactory: (
                env: EnvService,
                database: GlobalDatabaseService['Service']
            ) =>
                new ServiceMigrationBootstrap.live({
                    service: env.get('DB_SERVICE'),
                    database,
                    migrateOnBoot: env.get('SERVICE_DB_MIGRATE_ON_BOOT'),
                }),
            inject: [EnvService, GlobalDatabaseService],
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
        PlatformDatabaseResource,
    ],
})
