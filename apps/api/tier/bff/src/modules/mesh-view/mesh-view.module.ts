import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { MeshViewController } from './controllers/mesh-view.controller'
import { MeshViewClientsPort } from './mesh-view.clients.port'
import { MeshViewService } from './services/mesh-view.service'

/**
 * Mesh view — the mesh screens: this node, the peers, the live topology and a lookup.
 *
 * The fleet service owns the agents and the directory; this module is the edge's composition
 * of those reads. The clients port is bound to the one `@Global()` registry with `useExisting`,
 * like every screen module in this tier.
 */
export class MeshViewModule extends createModuleContext({
    controllers: [MeshViewController],
    providers: [
        {
            provide: MeshViewClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: MeshViewService, useClass: MeshViewService.live },
    ],
}) {}
