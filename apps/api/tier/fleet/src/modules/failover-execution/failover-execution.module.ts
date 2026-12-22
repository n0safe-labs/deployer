import { createModuleContext } from '@deployer/nest-effect'
import { ClusterNodeInventoryRepository } from '@deployer/node-state'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { MeshNodeModule } from '@deployer/shared/core/modules/mesh-node/mesh-node.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { CoreReachabilityModule } from '@deployer/shared/core/modules/reachability/core-reachability.module'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import { SwarmCluster } from '@deployer/swarm'

import { ProvidersModule } from '@/modules/providers/providers.module'

import { FleetDb } from '../../core/database/fleet-db'
import { NodeInventoryPort, SwarmClusterPort } from '../cluster/cluster.ports'

import { FailoverExecutionController } from './controllers/failover-execution.controller'
import {
    FailoverFactsPort,
    FailoverSwitchPort,
    FailoverTrafficTransport,
} from './failover-execution.ports'
import { FailoverExecutionRepository } from './failover-execution.repository'
import { FailoverExecutionService } from './failover-execution.service'

/**
 * I03 F5 (on H09 F1) — failover execution and game-day drills.
 *
 * Live facts come from the node inventory + Swarm snapshot; the live traffic
 * switch adapter runs over the injectable `FailoverTrafficTransport`, whose
 * production implementation flips DNS provider records between the region
 * endpoints resolved from the node inventory + `node_network_config`
 * (`DnsFailoverTrafficTransport`). Tests inject fake facts/switch/transport
 * ports through the Effect service tags.
 */
export class FailoverExecutionModule extends createModuleContext(
    {
        imports: [
            SwarmCoreModule,
            CoreDockerModule,
            NodeStateModule,
            ProvidersModule,
            CoreReachabilityModule,
            CorePlatformIngressModule,
            MeshNodeModule,
        ],
        controllers: [FailoverExecutionController],
        providers: [
            { provide: FleetDb, useValue: FleetDb.live },
            { provide: SwarmClusterPort, useExisting: SwarmCluster },
            {
                provide: NodeInventoryPort,
                useExisting: ClusterNodeInventoryRepository,
            },
            {
                provide: FailoverFactsPort,
                useClass: FailoverFactsPort.live,
            },
            {
                provide: FailoverTrafficTransport,
                useClass: FailoverTrafficTransport.live,
            },
            {
                provide: FailoverSwitchPort,
                useClass: FailoverSwitchPort.live,
            },
            {
                provide: FailoverExecutionRepository,
                useClass: FailoverExecutionRepository.live,
            },
            {
                provide: FailoverExecutionService,
                useClass: FailoverExecutionService.live,
            },
        ],
    },
    FailoverExecutionRepository,
    FailoverExecutionService,
    FailoverFactsPort,
    FailoverSwitchPort,
    FailoverTrafficTransport,
    SwarmClusterPort,
    NodeInventoryPort,
    FleetDb,
    DatabasePort
) {}
