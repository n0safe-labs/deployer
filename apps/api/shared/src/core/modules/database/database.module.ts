/**
 * DatabaseModule — Provides GLOBAL_DATABASE_POOL, GLOBAL_DATABASE_CONNECTION, GlobalDatabaseService,
 * DatabasePort, PlatformDatabasePort, BackgroundDatabasePort, LocalDatabaseService,
 * LOCAL_DATABASE_CONNECTION, DatabaseProbeService, DatabaseStartupGuard, and DatabaseFailureTracker.
 *
 * @Global() so all modules can inject database services without explicit import.
 *
 * The global database itself is ONLY the platform-global ops database (`job_queue_*` tables plus
 * orchestrator control-plane advisory locks/restart ops). A service process's dynamic pool resolves
 * its own service database instead; platform data lives in `platform_db` and the BFF has no database.
 *
 * The three database services below are the new architecture's foundation:
 * - DatabaseProbeService: Reusable DB connectivity probing with categorized error messages
 * - DatabaseStartupGuard: Verifies DB is reachable at startup, fails with diagnostic if not
 * - DatabaseFailureTracker: Observer that counts failures and transitions lifecycle to degraded
 */

import { AppLifecycle, type AppLifecycleShape } from '@n0safe-labs/lifecycle'

import {
    createGlobalModule,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import {
    NodeConfigRepository,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'

import { AppLifecycleModule } from '../lifecycle'

import {
    GLOBAL_DATABASE_BACKGROUND_SERVICE,
    GLOBAL_DATABASE_POOL,
} from './database-connection'
import { GlobalDatabaseModule } from './global/global-database.module'
import {
    PlatformDatabaseResource,
    type PlatformDatabaseResourceShape,
} from './global/platform-database'
import { LocalDatabaseModule } from './local/local-database.module'
import { BootstrapAdvisoryLockService } from './services/bootstrap-advisory-lock.service'
import { ControlPlaneLeaderService } from './services/control-plane-leader.service'
import { PostgresControlPlaneLeaseRecorder } from './services/control-plane-lease.recorder'
import { DatabaseFailureTracker } from './services/database-failure-tracker.service'
import {
    DatabaseProbeService,
    type DatabaseProbeServiceShape,
} from './services/database-probe.service'
import { DatabaseStartupGuard } from './services/database-startup-guard.service'
import { GlobalDatabaseService } from './services/global-database.service'
import {
    BackgroundDatabasePort,
    DatabasePort,
    PlatformDatabasePort,
    type PlatformDatabaseShape,
} from './storage'
import { PlatformSecret, type PlatformSecretShape } from '../auth/orpc/secrets'
import {
    createPlatformControlStore,
    PlatformControlStore,
    type PlatformControlRemote,
    type PlatformControlStoreShape,
} from '../platform-control/platform-control.store'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '../../../server/service-client/service-client'

import type { Context } from 'effect'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

export { PlatformControlStore }
export type { PlatformControlStoreShape, PlatformControlRemote }

export const DatabaseModule = createGlobalModule({
    imports: [
        // The SHARED wrapper, not `@deployer/nest-database-local`'s class: that one is
        // a bare `@Module({})` and registers nothing, so importing it left the local
        // SQLite connection uncreated and `LocalDatabaseLifecycleService.onModuleInit`
        // (which applies the migrations) never ran — every read then failed with
        // `no such table: node_config`. The shared wrapper is what calls
        // `forRootAsync` with the path and the migrations directory.
        LocalDatabaseModule,
        GlobalDatabaseModule,
        // `forRoot()` IS REQUIRED — the class is `@Module({})`, so importing it
        // bare registers no providers and `DatabaseStartupGuard` (which injects
        // the `AppLifecycle` tag) cannot resolve.
        AppLifecycleModule.forRoot(),
    ],
    providers: [
        // The Effect view of this process's database (its own service DB, or the
        // platform-global ops DB for control-plane/queue processes), for services that query it as a port.
        { provide: DatabasePort, useExisting: GlobalDatabaseService },
        // The platform database port: mandatory dedicated platform_db handle.
        {
            provide: PlatformDatabasePort,
            useFactory: (resource: PlatformDatabaseResourceShape) => ({
                db: resource.database,
            }),
            inject: [PlatformDatabaseResource],
        },
        // The SAME shape over the small background pool: pollers and refreshers
        // inject this one, so their work cannot occupy a request connection.
        {
            provide: BackgroundDatabasePort,
            useExisting: GLOBAL_DATABASE_BACKGROUND_SERVICE,
        },
        effectHostProvider(),
        {
            provide: DatabaseProbeService,
            useClass: DatabaseProbeService.live,
        },
        {
            provide: DatabaseStartupGuard,
            useFactory: (
                nodeConfigRepository: NodeConfigRepositoryShape,
                lifecycle: AppLifecycleShape,
                probeService: DatabaseProbeServiceShape
            ) =>
                new DatabaseStartupGuard.live(
                    nodeConfigRepository,
                    lifecycle,
                    probeService
                ),
            inject: [NodeConfigRepository, AppLifecycle, DatabaseProbeService],
        },
        {
            provide: DatabaseFailureTracker,
            useFactory: (
                lifecycle: AppLifecycleShape,
                client: PgClientShape
            ) => new DatabaseFailureTracker.live(lifecycle, client),
            inject: [AppLifecycle, GLOBAL_DATABASE_POOL],
        },
        serviceLifecycle(DatabaseFailureTracker),
        // Guards the boot sequence (migrations + admin) across replicas; see the docs of the service. Lives next to the
        // Effect PgClient it reserves a session from.
        {
            provide: BootstrapAdvisoryLockService,
            useFactory: (client: PgClientShape) =>
                new BootstrapAdvisoryLockService.live(client),
            inject: [GLOBAL_DATABASE_POOL],
        },
        serviceLifecycle(BootstrapAdvisoryLockService),
        // Elects the ONE replica that runs the control-plane duties (supervisors). Same mechanism as the boot lock, a
        // different key: this one is a LEASE held for the process's life, re-acquired after the leader's session dies.
        // The recorder is observability + fencing evidence in `control_plane_leases`; a recorder failure logs a
        // warning and never takes leadership away (see `ControlPlaneLeaderService.persist`).
        {
            provide: PlatformControlStore,
            useFactory: (
                database: PlatformDatabaseShape,
                clients: ServiceClientRegistry | undefined,
                secrets: PlatformSecretShape | undefined
            ) =>
                createPlatformControlStore({
                    database,
                    clients,
                    secrets,
                }),
            inject: [
                PlatformDatabasePort,
                { token: ServiceClients, optional: true },
                { token: PlatformSecret, optional: true },
            ],
        },
        {
            provide: ControlPlaneLeaderService,
            useFactory: (
                client: PgClientShape,
                platform: PlatformControlStoreShape | undefined,
                platformDatabase: PlatformDatabaseShape
            ) =>
                new ControlPlaneLeaderService.live(
                    client,
                    new PostgresControlPlaneLeaseRecorder(
                        client,
                        platform,
                        platformDatabase
                    )
                ),
            inject: [
                GLOBAL_DATABASE_POOL,
                { token: PlatformControlStore, optional: true },
                PlatformDatabasePort,
            ],
        },
        serviceLifecycle(ControlPlaneLeaderService),
    ],
    exports: [
        DatabasePort,
        PlatformDatabasePort,
        BackgroundDatabasePort,
        LocalDatabaseModule,
        GlobalDatabaseModule,
        DatabaseProbeService,
        DatabaseStartupGuard,
        DatabaseFailureTracker,
        BootstrapAdvisoryLockService,
        PlatformControlStore,
        ControlPlaneLeaderService,
    ],
})
