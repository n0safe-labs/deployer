/**
 * SwarmInventoryModule — the POST-SETUP half of the swarm tree.
 *
 * It holds the only swarm providers that need a resource which does not exist
 * until setup has run:
 *
 *   - `GlobalClusterNodesRepository` → `GlobalDatabaseService` (global Postgres)
 *     and `SystemMeshConfigService` (mesh). This is the single reason the swarm
 *     tree ever referenced the mesh module.
 *   - `NodeInventoryService` → the repository above, plus the local-SQLite
 *     inventory. It is the `docker node ls` sweep that keeps `cluster_nodes`
 *     fresh and enrolls this node into the SHARED `cluster_nodes` table; the
 *     one-shot `node-inventory-sync` worker task drives `tick()`.
 *
 * LOAD IT AFTER SETUP. Keeping it out of `SwarmCoreModule` is what lets the
 * setup wizard use the swarm primitives (create/join, participation, fleet
 * read-models) before a global database exists — and it removes the
 * `swarm → mesh` edge that closed the former module cycle.
 *
 * Importing `MeshCoreModule` here is safe: `MeshCoreModule` no longer imports
 * `SetupModule` (it takes `NodeStateModule` instead), so there is no path back.
 */

import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import {
    ClusterNodeInventoryRepository,
    type ClusterNodeInventoryRepositoryShape,
} from '@deployer/node-state'
import { SwarmCluster, type SwarmClusterShape } from '@deployer/swarm'

import { DatabaseModule } from '../database/database.module'
import { DatabasePort } from '../database/storage'
import { CoreDockerModule } from '../docker/docker.module'
import { MeshCoreModule } from '../mesh/mesh-core.module'
import {
    SystemMeshConfigService,
    type SystemMeshConfigServiceShape,
} from '../mesh/services/system-mesh-config.service'

import {
    GlobalClusterNodesRepository,
    type GlobalClusterNodesRepositoryShape,
} from './repositories/global-cluster-nodes.repository'
import { NodeInventoryService } from './services/node-inventory.service'
import { SwarmCoreModule } from './swarm.module'

import type { Context } from 'effect'

export class SwarmInventoryModule extends createModuleContext({
    // SwarmCoreModule supplies SwarmClusterService (the `docker node ls` read
    // path). This direction is acyclic: SwarmCoreModule never imports this one.
    imports: [
        CoreDockerModule,
        SwarmCoreModule,
        MeshCoreModule,
        DatabaseModule,
    ],
    providers: [
        effectHostProvider(),
        {
            provide: GlobalClusterNodesRepository,
            useFactory: (
                database: Context.Service.Shape<typeof DatabasePort>,
                meshConfig: SystemMeshConfigServiceShape
            ) => new GlobalClusterNodesRepository.live(database, meshConfig),
            inject: [DatabasePort, SystemMeshConfigService],
        },
        {
            provide: NodeInventoryService,
            useFactory: (
                cluster: SwarmClusterShape,
                inventory: ClusterNodeInventoryRepositoryShape,
                globalClusterNodes: GlobalClusterNodesRepositoryShape
            ) =>
                new NodeInventoryService.live(
                    cluster,
                    inventory,
                    globalClusterNodes
                ),
            inject: [
                SwarmCluster,
                ClusterNodeInventoryRepository,
                GlobalClusterNodesRepository,
            ],
        },
        // One-shot sync only: the standalone worker task calls `tick()`; no periodic loop runs in the API.
    ],
    exports: [GlobalClusterNodesRepository, NodeInventoryService],
}) {}
