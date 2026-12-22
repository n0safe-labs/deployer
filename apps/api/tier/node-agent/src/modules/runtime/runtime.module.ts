import { createModuleContext } from '@deployer/nest-effect'

import { AgentLocalModule } from '../../local/agent-local.module'
import { MeshDomainModule } from '../mesh/mesh.module'

import { RuntimeAccessLogController } from './controllers/runtime-access-log.controller'
import { RuntimeAppDatabaseCredentialsController } from './controllers/runtime-database-credentials.controller'
import { RuntimeH04Controller } from './controllers/runtime-h04.controller'
import { RuntimeH05AccessLogController } from './controllers/runtime-h05-access-log.controller'
import { RuntimeH05CollectorsController } from './controllers/runtime-h05-collectors.controller'
import { RuntimeH05ConfigController } from './controllers/runtime-h05-config.controller'
import { RuntimeH05LogsController } from './controllers/runtime-h05-logs.controller'
import { RuntimeH05MetricsController } from './controllers/runtime-h05-metrics.controller'
import { RuntimePeerController } from './controllers/runtime-peer.controller'
import { RuntimePlatformSecretBindingsController } from './controllers/runtime-platform-secret-bindings.controller'
import { RuntimeSecretWriteController } from './controllers/runtime-secret-write.controller'
import { RuntimeStorageStatController } from './controllers/runtime-storage-stat.controller'
import { RuntimeVolumeBackupsController } from './controllers/runtime-volume-backups.controller'
import { RuntimeVolumeSnapshotsController } from './controllers/runtime-volume-snapshots.controller'
import { RuntimeController } from './controllers/runtime.controller'
import { WorkloadCredentialsController } from './controllers/workload-credentials.controller'
import { RuntimeDatabaseCredentialsService } from './services/runtime-database-credentials.service'
import { RuntimeH05CollectorsService } from './services/runtime-h05-collectors.service'
import { RuntimeH05ConfigService } from './services/runtime-h05-config.service'
import { RuntimeH05MetricsService } from './services/runtime-h05-metrics.service'
import { RuntimeLogTailService } from './services/runtime-log-tail.service'
import { RuntimePlatformSecretBindingsService } from './services/runtime-platform-secret-bindings.service'
import { RuntimeSecretWriteService } from './services/runtime-secret-write.service'
import { RuntimeStorageStatService } from './services/runtime-storage-stat.service'
import { RuntimeVolumeBackupsService } from './services/runtime-volume-backups.service'
import { RuntimeVolumeSnapshotsService } from './services/runtime-volume-snapshots.service'
import {
    resolveRuntimeFeatures,
    RuntimeService,
} from './services/runtime.service'
import { WorkloadCredentialSync } from './services/workload-credential-sync.service'

/**
 * The runtime domain: the Unix-socket controller and the service it yields,
 * over the mesh directory the mesh domain owns.
 *
 * `RuntimeController` is exported alongside the service even though it is no
 * Effect service: the app-owned transport module imports this module and
 * injects the controller to assemble its router, and Nest only exposes what
 * a module exports. (Type-level, a plain class contributes nothing to the
 * importer's Effect services — the export is a Nest DI fact, not an Effect
 * one.)
 *
 * `MeshDomainModule` is imported so `RuntimeService` can delegate to
 * `MeshDirectory`. Its class passes no extra service keys to
 * `createModuleContext` — it satisfies its own controllers from its own
 * providers plus the `AgentLocalModule` import — so this module declares
 * none either.
 *
 * Resolution of `MeshDirectory`, `MeshDirectoryRepository` and `MeshClock`
 * at runtime relies on the app-wide `host.context()` collection, which scans
 * every Nest provider regardless of module exports — the same path the mesh
 * transport uses for `MeshDomainModule`-private tags. Type-level visibility
 * is stricter: `MeshDomainModule` currently declares `exports: []`
 * (mesh.module.ts:315), so importing it grants none of those tags and the
 * requirement gate forwards them unmet to the root. Exporting them from
 * `MeshDomainModule` is the tracked out-of-scope follow-up.
 * `NodeIdentity` needs no such luck: `AgentLocalModule` exports it, so the
 * explicit import below makes it visible here (its runtime `Global()` marks
 * no type-level global flag).
 */
export class RuntimeModule extends createModuleContext({
    imports: [MeshDomainModule, AgentLocalModule],
    controllers: [
        RuntimeController,
        WorkloadCredentialsController,
        RuntimePeerController,
        RuntimeAccessLogController,
        RuntimeVolumeBackupsController,
        RuntimeSecretWriteController,
        RuntimePlatformSecretBindingsController,
        RuntimeAppDatabaseCredentialsController,
        RuntimeVolumeSnapshotsController,
        RuntimeStorageStatController,
        RuntimeH04Controller,
        RuntimeH05LogsController,
        RuntimeH05MetricsController,
        RuntimeH05CollectorsController,
        RuntimeH05AccessLogController,
        RuntimeH05ConfigController,
    ],
    // Nest requires an exported token to be a provider of the module; the
    // controller is stateless (procedures resolve RuntimeService via
    // Effect/context at request time), so a provider instance beside the
    // controller registration is harmless. WorkloadCredentialsController is a
    // MeshController and therefore only a controller, never a provider.
    providers: [
        {
            provide: RuntimeService,
            useFactory: (): RuntimeService['Service'] =>
                new RuntimeService.live({
                    features: resolveRuntimeFeatures(
                        process.env.NODE_AGENT_RUNTIME_FEATURES
                    ),
                }),
        },
        {
            provide: WorkloadCredentialSync,
            useClass: WorkloadCredentialSync.live,
        },
        {
            provide: RuntimeVolumeBackupsService,
            useClass: RuntimeVolumeBackupsService.live,
        },
        {
            provide: RuntimeSecretWriteService,
            useClass: RuntimeSecretWriteService.live,
        },
        {
            provide: RuntimePlatformSecretBindingsService,
            useClass: RuntimePlatformSecretBindingsService.live,
        },
        {
            provide: RuntimeDatabaseCredentialsService,
            useClass: RuntimeDatabaseCredentialsService.live,
        },
        {
            provide: RuntimeVolumeSnapshotsService,
            useClass: RuntimeVolumeSnapshotsService.live,
        },
        {
            provide: RuntimeStorageStatService,
            useClass: RuntimeStorageStatService.live,
        },
        {
            provide: RuntimeLogTailService,
            useFactory: (): RuntimeLogTailService['Service'] =>
                new RuntimeLogTailService.live(),
        },
        {
            provide: RuntimeH05MetricsService,
            useClass: RuntimeH05MetricsService.live,
        },
        {
            provide: RuntimeH05CollectorsService,
            useClass: RuntimeH05CollectorsService.live,
        },
        {
            provide: RuntimeH05ConfigService,
            useClass: RuntimeH05ConfigService.live,
        },
        RuntimeController,
        RuntimePeerController,
        RuntimeAccessLogController,
        RuntimeVolumeBackupsController,
        RuntimeSecretWriteController,
        RuntimePlatformSecretBindingsController,
        RuntimeAppDatabaseCredentialsController,
        RuntimeVolumeSnapshotsController,
        RuntimeStorageStatController,
        RuntimeH04Controller,
        RuntimeH05LogsController,
        RuntimeH05MetricsController,
        RuntimeH05CollectorsController,
        RuntimeH05AccessLogController,
        RuntimeH05ConfigController,
    ],
    exports: [
        RuntimeService,
        RuntimeController,
        RuntimePeerController,
        RuntimeAccessLogController,
        RuntimeVolumeBackupsController,
        RuntimeSecretWriteController,
        RuntimePlatformSecretBindingsController,
        RuntimeAppDatabaseCredentialsController,
        RuntimeVolumeSnapshotsController,
        RuntimeStorageStatController,
        RuntimeH04Controller,
        RuntimeH05LogsController,
        RuntimeH05MetricsController,
        RuntimeH05CollectorsController,
        RuntimeH05AccessLogController,
        RuntimeH05ConfigController,
        RuntimeVolumeBackupsService,
        RuntimeSecretWriteService,
        RuntimePlatformSecretBindingsService,
        RuntimeDatabaseCredentialsService,
        RuntimeVolumeSnapshotsService,
        RuntimeStorageStatService,
        RuntimeLogTailService,
        RuntimeH05MetricsService,
        RuntimeH05CollectorsService,
        RuntimeH05ConfigService,
        WorkloadCredentialSync,
    ],
}) {}
