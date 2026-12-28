import { AppLifecycle, type AppLifecycleShape } from '@n0safe-labs/lifecycle'

import {
    createModuleContext,
    EffectHost,
    effectHostProvider,
    serviceLifecycle,
    type EffectHostShape,
} from '@deployer/nest-effect'
import {
    NodeConfigRepository,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'

import { EnvModule, EnvService } from '../../../config/env/env.module'
import { LocalDatabaseModule } from '../database/local/local-database.module'
import { CoreDockerModule } from '../docker/docker.module'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '../events/base/index'
import { AppLifecycleModule } from '../lifecycle'
import {
    ManagedServices,
    ManagedServicesModule,
    type ManagedServicesShape,
} from '../managed-services'
import { MeshInitializationModule } from '../mesh/initialization/mesh-initialization.module'
import {
    MeshInitializationService,
    type MeshInitializationServiceShape,
} from '../mesh/initialization/services/mesh-initialization.service'
import {
    makeMeshVersionService,
    MeshVersionService,
} from '../mesh/version/mesh-version.service'
import { NodeStateModule } from '../node-state/node-state.module'
import { SupervisorsModule } from '../supervision/index'
import { SwarmCoreModule } from '../swarm/swarm.module'

import { InitializationService } from './services/initialization/initialization.service'
import {
    LocalInitializationService,
    type LocalInitializationServiceShape,
} from './services/local-initialization/local-initialization.service'
import {
    RemoteInitializationService,
    type RemoteInitializationServiceShape,
} from './services/remote-initialization/remote-initialization.service'
import { SetupEventService } from './services/setup-event.service'
import { SetupNodeConfigRepository } from './setup-node-config.repository'

/**
 * Global Setup Module
 *
 * Responsibilities:
 * 1. Checks if database is already configured on startup
 * 2. Provides a setup wizard for new installations
 * 3. Emits a completion signal when database is configured
 * 4. Unblocks dependent modules (DatabaseModule, feature modules)
 *
 * The InitializationService holds a Subject that other modules wait for
 * when the database is not yet configured.
 */
export class CoreInitializationModule extends createModuleContext({
    // SwarmCoreModule is SETUP-SAFE (no post-setup resources, no mesh import),
    // so the wizard can create/join the cluster as part of its own flow.
    // Previously this import closed a cycle via MeshCoreModule → SetupModule.
    imports: [
        MeshInitializationModule,
        ManagedServicesModule,
        LocalDatabaseModule,
        CoreDockerModule,
        SwarmCoreModule,
        NodeStateModule,
        EnvModule,
        // `InitializationService` advances the lifecycle when setup completes —
        // see `emitCompleted`. The lifecycle is what readiness READS, so the
        // module that reports completion must be able to set it.
        // `LocalInitializationService` drives a one-shot convergence of the
        // swarm app-wiring supervisor, so the orchestrator that converges it must be
        // resolvable HERE rather than assumed to be registered globally — the same
        // class of dependency that `TraefikIngressConfigService` and
        // `CoreDomainModule` had.
        SupervisorsModule.forRoot(),
        AppLifecycleModule,
    ],
    providers: [
        {
            // The shared setup write seam: this module keeps the app-wide
            // repository (SQLite local/off or projection-read behavior), so
            // existing BFF/SQLite behavior is unchanged.
            provide: SetupNodeConfigRepository,
            useFactory: (repository: NodeConfigRepositoryShape) => repository,
            inject: [NodeConfigRepository],
        },
        {
            // Every collaborator is yielded per run (see `LocalInitializationPorts`), so the service
            // itself is a constant: only the step overrides would be per-instance config.
            provide: LocalInitializationService,
            useFactory: () => new LocalInitializationService.live(),
        },
        {
            // Every collaborator is yielded per run (see `RemoteInitializationPorts`); only the
            // runtime host and the two test seams are per-instance.
            provide: RemoteInitializationService,
            useFactory: (host: EffectHostShape) =>
                new RemoteInitializationService.live({ host }),
            inject: [EffectHost],
        },
        {
            provide: InitializationService,
            useFactory: (
                nodeConfigRepository: NodeConfigRepositoryShape,
                localInitializationService: LocalInitializationServiceShape,
                remoteInitializationService: RemoteInitializationServiceShape,
                setupEventService: SetupEventService,
                lifecycle: AppLifecycleShape,
                host: EffectHostShape,
                env: EnvService,
                managed: ManagedServicesShape
            ) =>
                new InitializationService.live({
                    nodeConfigRepository,
                    localInitializationService,
                    remoteInitializationService,
                    setupEventService,
                    lifecycle,
                    host,
                    env,
                    managed,
                }),
            inject: [
                NodeConfigRepository,
                LocalInitializationService,
                RemoteInitializationService,
                SetupEventService,
                AppLifecycle,
                EffectHost,
                EnvService,
                ManagedServices,
            ],
        },
        serviceLifecycle(InitializationService),
        effectHostProvider(),
        {
            provide: SetupEventService,
            useFactory: (pool?: CoreEventStreamPoolServiceShape) =>
                new SetupEventService(pool),
            inject: [{ token: CoreEventStreamPoolService, optional: true }],
        },
        {
            provide: MeshVersionService,
            useFactory: (mesh: MeshInitializationServiceShape) =>
                makeMeshVersionService(mesh),
            inject: [MeshInitializationService],
        },
    ],
    exports: [
        InitializationService,
        LocalInitializationService,
        RemoteInitializationService,
        SetupEventService,
        SetupNodeConfigRepository,
        MeshVersionService,
    ],
}) {}
