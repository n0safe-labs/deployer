import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import {
    ClusterNodeInventoryRepository,
    type ClusterNodeInventoryRepositoryShape,
} from '@deployer/node-state'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '@deployer/shared/core/modules/events/base/index'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'
import { NodeNetworkConfigRepository } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import {
    SwarmCluster,
    SwarmFleet,
    SwarmParticipation,
    type SwarmClusterShape,
    type SwarmFleetShape,
} from '@deployer/swarm'

import { ReachabilityModule } from '@/modules/reachability/reachability.module'
import { IngressEdgeService } from '@/modules/reachability/services/ingress-edge/ingress-edge.service'

import { FleetDb } from '../../core/database/fleet-db'

import {
    IngressDnsPort,
    MeshMemberRevokePort,
    NodeEventPort,
    NodeInventoryPort,
    NodeNetworkConfigPort,
    SwarmClusterPort,
    SwarmFleetPort,
    SwarmParticipationPort,
} from './cluster.ports'
import { ClusterController } from './controllers/cluster.controller'
import { ClusterEvents } from './events/cluster-events'
import { NodeTransitionSubscriber } from './events/node-transition-subscriber'
import {
    FleetHistoryRepository,
    type FleetHistoryRepositoryShape,
} from './repositories/fleet-history.repository'
import { RegionFailoverDecisionRepository } from './repositories/region-failover-decision.repository'
import { ClusterService } from './services/cluster/cluster.service'
import { NodeEvacuationService } from './services/node-evacuation/node-evacuation.service'
import { RegionFailoverService } from './services/region-failover/region-failover.service'
import { FleetTaskHistoryRecorder } from './services/task-history/fleet-task-history-recorder.service'

/**
 * `ClusterService` is a constant over the swarm ports. `ClusterEvents` is the live-state hub: stateful, so built once by a
 * factory from its collaborators, with its lifetime (first load, the Docker event subscription) declared in its shape and run
 * by `serviceLifecycle`. Its streams are RxJS, which stays the streaming surface.
 *
 * `NodeEvacuationService` is the other stateful provider: its grace timers, cooldowns and last sweep live in the
 * instance, and `serviceLifecycle` forks its automatic pass. The manual trigger and the status read share that state.
 */
export class ClusterModule extends createModuleContext({
    // `SwarmCoreModule` exports the config tags the swarm services now yield too, which is what the
    // cluster ports forward.
    // `ReachabilityModule` owns the mesh revoke the remove-node saga calls; the node-network-config
    // row it cleans up comes from the reachability core.
    imports: [
        SwarmCoreModule,
        CoreDockerModule,
        EventsModule,
        ReachabilityModule,
    ],
    controllers: [ClusterController],
    providers: [
        // Plain aliases. Each port carries the package's own shape, so its members declare
        // `DockerEngine` in `R`; this module imports `CoreDockerModule`, so that requirement is
        // satisfied both in the type audit and in the module's runtime context.
        { provide: SwarmClusterPort, useExisting: SwarmCluster },
        { provide: SwarmFleetPort, useExisting: SwarmFleet },
        { provide: SwarmParticipationPort, useExisting: SwarmParticipation },
        {
            provide: NodeInventoryPort,
            useExisting: ClusterNodeInventoryRepository,
        },
        // The remove-node saga's crossing points (CLUSTER-018): the mesh agent, the node's
        // public-address row and the event bus. Each is `useExisting` over the module that owns it.
        {
            provide: MeshMemberRevokePort,
            useExisting: IngressEdgeService,
        },
        {
            provide: NodeNetworkConfigPort,
            useExisting: NodeNetworkConfigRepository,
        },
        // NET-062: the DNS half of the removal — the lanes' A records are re-planned from the nodes that remain.
        {
            provide: IngressDnsPort,
            useExisting: IngressEdgeService,
        },
        {
            provide: NodeEventPort,
            useExisting: LocalEventOutboxDispatcherService,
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
        // B05: the failover ledger and the decision service. The repository yields the fleet DB
        // handle when a method runs, so the module provides both tags.
        { provide: FleetDb, useValue: FleetDb.live },
        {
            provide: FleetHistoryRepository,
            useClass: FleetHistoryRepository.live,
        },
        {
            provide: FleetTaskHistoryRecorder,
            useFactory: (
                fleet: SwarmFleetShape,
                repo: FleetHistoryRepositoryShape
            ) => new FleetTaskHistoryRecorder.live({ fleet, repo }),
            inject: [SwarmFleet, FleetHistoryRepository],
        },
        serviceLifecycle(FleetTaskHistoryRecorder),
        {
            provide: RegionFailoverDecisionRepository,
            useClass: RegionFailoverDecisionRepository.live,
        },
        {
            provide: RegionFailoverService,
            useClass: RegionFailoverService.live,
        },
        // FEAT-036: observes unhealthy nodes on a cadence and force-updates their stateless
        // workloads. The state (grace timers, cooldowns, last sweep) is the service's constructor
        // state, so the module wires nothing beyond the tag and its lifecycle.
        {
            provide: NodeEvacuationService,
            useClass: NodeEvacuationService.live,
        },
        serviceLifecycle(NodeEvacuationService),
    ],
}) {}
