import { createModuleContext } from '@deployer/nest-effect'
import { ClusterNodeInventoryRepository } from '@deployer/node-state'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import { SwarmCluster } from '@deployer/swarm'

import { FleetDb } from '../../core/database/fleet-db'
import { NodeInventoryPort, SwarmClusterPort } from '../cluster/cluster.ports'

import { FailoverExecutionController } from './controllers/failover-execution.controller'
import {
    FailoverFactsPort,
    FailoverSwitchPort,
} from './failover-execution.ports'
import { FailoverExecutionRepository } from './failover-execution.repository'
import { FailoverExecutionService } from './failover-execution.service'

/**
 * H09 F1 — failover execution and game-day drills.
 *
 * Live facts come from the node inventory + Swarm snapshot; the traffic switch
 * port's live default is the honest unavailable capability
 * (`dns_switch_unavailable`). Tests inject fake facts/switch ports through the
 * Effect service tags.
 */
export class FailoverExecutionModule extends createModuleContext(
    {
        imports: [SwarmCoreModule, CoreDockerModule, NodeStateModule],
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
    SwarmClusterPort,
    NodeInventoryPort,
    FleetDb,
    DatabasePort
) {}
