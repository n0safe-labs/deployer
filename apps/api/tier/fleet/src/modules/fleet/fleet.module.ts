import { createModuleContext } from '@deployer/nest-effect'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { GlobalDatabaseService } from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import { SwarmCluster, SwarmFleet } from '@deployer/swarm'

import {
    NodeEventPort,
    SwarmClusterPort,
    SwarmFleetPort,
} from '../cluster/cluster.ports'

import { FleetController } from './controllers/fleet.controller'
import {
    FleetDatabasePort,
    FleetRepository,
    type FleetRepositoryShape,
} from './repositories/fleet.repository'
import { FleetService } from './services/fleet/fleet.service'
import { NodeLifecycleService } from './services/node-lifecycle/node-lifecycle.service'

/**
 * Cluster fleet: servers, allocations and admission requests.
 *
 * `FleetService` and `FleetRepository` are Layers (see `fleet.layers.ts`) built by the app's Effect
 * runtime over the shared global database, which this module exposes as `FleetDatabasePort`.
 *
 * The rollout, DAG, readiness-gate, rollback, containment, cross-project-gate and drift services
 * are plain pure classes with no consumer in this app yet, so nothing registers them.
 */
export class FleetModule extends createModuleContext({
    // `SwarmCoreModule` + `CoreDockerModule` supply the swarm ports the lifecycle
    // service yields (the same bindings `ClusterModule` makes over the same
    // imported modules); `EventsModule` supplies the outbox dispatcher its
    // audit event enqueues. No cycle: the cluster module does not import this one.
    imports: [
        ConfigurationCoreModule,
        GlobalDatabaseModule,
        SwarmCoreModule,
        CoreDockerModule,
        EventsModule,
    ],
    controllers: [FleetController],
    providers: [
        { provide: FleetDatabasePort, useExisting: GlobalDatabaseService },
        { provide: FleetRepository, useClass: FleetRepository.live },
        // The service takes its repository as a constructor argument (see the class doc).
        {
            provide: FleetService,
            useFactory: (repository: FleetRepositoryShape) =>
                new FleetService.live(repository),
            inject: [FleetRepository],
        },
        // Node lifecycle (D01): the swarm ports are plain aliases over the
        // services `SwarmCoreModule` exports, exactly as in `ClusterModule`.
        { provide: SwarmClusterPort, useExisting: SwarmCluster },
        { provide: SwarmFleetPort, useExisting: SwarmFleet },
        {
            provide: NodeEventPort,
            useExisting: LocalEventOutboxDispatcherService,
        },
        {
            provide: NodeLifecycleService,
            useFactory: (repository: FleetRepositoryShape) =>
                new NodeLifecycleService.live(repository),
            inject: [FleetRepository],
        },
    ],
}) {}
