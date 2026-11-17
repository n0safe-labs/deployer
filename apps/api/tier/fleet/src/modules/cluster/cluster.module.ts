import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import {
    ClusterNodeInventoryRepository,
    type ClusterNodeInventoryRepositoryShape,
} from '@deployer/node-state'
import { ClusterNodeRepository } from '@deployer/node-state'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '@deployer/shared/core/modules/events/base/index'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import {
    SwarmCluster,
    SwarmFleet,
    SwarmParticipation,
    type SwarmClusterShape,
    type SwarmFleetShape,
} from '@deployer/swarm'

import {
    ClusterNodeRepoPort,
    NodeInventoryPort,
    SwarmClusterPort,
    SwarmFleetPort,
    SwarmParticipationPort,
} from './cluster.ports'
import { ClusterController } from './controllers/cluster.controller'
import { ClusterEvents } from './events/cluster-events'
import { NodeTransitionSubscriber } from './events/node-transition-subscriber'
import { ClusterService } from './services/cluster.service'

/**
 * `ClusterService` is a constant over the swarm ports. `ClusterEvents` is the live-state hub: stateful, so built once by a
 * factory from its collaborators, with its lifetime (first load, the Docker event subscription) declared in its shape and run
 * by `serviceLifecycle`. Its streams are RxJS, which stays the streaming surface.
 */
export class ClusterModule extends createModuleContext({
    // `SwarmCoreModule` exports the config tags the swarm services now yield too, which is what the
    // cluster ports forward.
    imports: [SwarmCoreModule, CoreDockerModule, EventsModule],
    controllers: [ClusterController],
    providers: [
        // Plain aliases. Each port carries the package's own shape, so its members declare
        // `DockerEngine` in `R`; this module imports `CoreDockerModule`, so that requirement is
        // satisfied both in the type audit and in the module's runtime context.
        { provide: SwarmClusterPort, useExisting: SwarmCluster },
        { provide: SwarmFleetPort, useExisting: SwarmFleet },
        { provide: SwarmParticipationPort, useExisting: SwarmParticipation },
        { provide: ClusterNodeRepoPort, useExisting: ClusterNodeRepository },
        {
            provide: NodeInventoryPort,
            useExisting: ClusterNodeInventoryRepository,
        },
        {
            provide: ClusterEvents,
            useFactory: (
                docker: DockerEngineShape,
                cluster: SwarmClusterShape,
                fleet: SwarmFleetShape,
                inventory: ClusterNodeInventoryRepositoryShape,
                pool: CoreEventStreamPoolServiceShape
            ) =>
                new ClusterEvents.live({
                    docker,
                    cluster,
                    fleet,
                    inventory,
                    pool,
                }),
            inject: [
                DockerEngine,
                SwarmCluster,
                SwarmFleet,
                ClusterNodeInventoryRepository,
                CoreEventStreamPoolService,
            ],
        },
        // Binds the hub's first load and its Docker event subscription to the app's lifecycle.
        serviceLifecycle(ClusterEvents),
        {
            provide: NodeTransitionSubscriber,
            useFactory: (
                events: ClusterEvents['Service'],
                outbox: LocalEventOutboxDispatcherService['Service']
            ) => new NodeTransitionSubscriber.live(events, outbox),
            inject: [ClusterEvents, LocalEventOutboxDispatcherService],
        },
        serviceLifecycle(NodeTransitionSubscriber),
        { provide: ClusterService, useClass: ClusterService.live },
    ],
}) {}
