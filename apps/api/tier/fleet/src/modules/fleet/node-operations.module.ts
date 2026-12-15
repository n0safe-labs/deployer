import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { GlobalDatabaseService } from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import { SwarmCluster } from '@deployer/swarm'

import { SwarmClusterPort } from '../cluster/cluster.ports'

import { NodeCapacityController } from './controllers/node-capacity.controller'
import { NodeHardwareController } from './controllers/node-hardware.controller'
import { NodeLabelsController } from './controllers/node-labels.controller'
import {
    FleetDatabasePort,
    FleetRepository,
    type FleetRepositoryShape,
} from './repositories/fleet.repository'
import { NodeCapacityService } from './services/node-capacity/node-capacity.service'
import { NodeHardwareService } from './services/node-hardware/node-hardware.service'
import { NodeLabelsService } from './services/node-labels/node-labels.service'

/**
 * Node operations (E08): labels, hardware inventory and the static capacity
 * forecast, as their own module so the node-lifecycle bundle (D01) and this
 * one do not edit the same `FleetModule` provider list.
 *
 * The repository is re-provided here over the same shared database the fleet
 * module uses (`FleetRepository.live` is stateless, one method per query):
 * importing `FleetModule` for its provider would make this module depend on
 * the whole fleet surface and would need that module to export it. The swarm
 * port binding is the same alias `FleetModule` makes.
 */
export class NodeOperationsModule extends createModuleContext({
    imports: [GlobalDatabaseModule, SwarmCoreModule, CoreDockerModule],
    controllers: [
        NodeLabelsController,
        NodeHardwareController,
        NodeCapacityController,
    ],
    providers: [
        { provide: FleetDatabasePort, useExisting: GlobalDatabaseService },
        { provide: FleetRepository, useClass: FleetRepository.live },
        { provide: SwarmClusterPort, useExisting: SwarmCluster },
        {
            provide: NodeLabelsService,
            useFactory: (repository: FleetRepositoryShape) =>
                new NodeLabelsService.live(repository),
            inject: [FleetRepository],
        },
        {
            provide: NodeHardwareService,
            useFactory: (repository: FleetRepositoryShape) =>
                new NodeHardwareService.live(repository),
            inject: [FleetRepository],
        },
        {
            provide: NodeCapacityService,
            useFactory: (repository: FleetRepositoryShape) =>
                new NodeCapacityService.live(repository),
            inject: [FleetRepository],
        },
    ],
}) {}
