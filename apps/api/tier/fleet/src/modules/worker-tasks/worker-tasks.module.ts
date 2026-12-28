import { createModuleContext } from '@deployer/nest-effect'
import { SwarmInventoryModule } from '@deployer/shared/core/modules/swarm/swarm-inventory.module'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'

import { ClusterModule } from '@/modules/cluster/cluster.module'
import { PreviewsModule } from '@/modules/git-providers/previews/previews.module'
import { ProvidersModule } from '@/modules/providers/providers.module'
import { ReachabilityModule } from '@/modules/reachability/reachability.module'
import { MeshHealthMonitorService } from '@/modules/reachability/services/mesh-health-monitor'
import { StatusChecksModule } from '@/modules/status-checks/status-checks.module'

import { WorkerTasksController } from './controllers/worker-tasks.controller'

/**
 * The fleet API's internal one-shot worker task surface.
 *
 * The standalone worker (`@deployer/worker-reconciliation`) calls these procedures
 * with a signed system actor; each call delegates to the feature service that owns
 * the work. `MeshHealthMonitorService` is provided here (not as a loop) so its
 * previous-state map persists across calls in this API process.
 */
export class WorkerTasksModule extends createModuleContext({
    imports: [
        StatusChecksModule,
        PreviewsModule,
        ReachabilityModule,
        ProvidersModule,
        ClusterModule,
        SwarmInventoryModule,
        TraefikCoreModule,
    ],
    controllers: [WorkerTasksController],
    providers: [
        {
            provide: MeshHealthMonitorService,
            useFactory: () => new MeshHealthMonitorService.live(),
        },
    ],
}) {}
