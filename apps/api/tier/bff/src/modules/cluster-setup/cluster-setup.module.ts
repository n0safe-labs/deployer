import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ClusterSetupClientsPort } from './cluster-setup.clients.port'
import { ClusterSetupService } from './cluster-setup.service'
import { ClusterSetupController } from './controllers/cluster-setup.controller'

/**
 * I06 F1 — cluster setup spec revisions and signed join-code screen module.
 *
 * Forwards every procedure to the fleet service via the shared typed registry;
 * the fleet service owns rows, signature checks, refusals and audit.
 */
export class ClusterSetupModule extends createModuleContext(
    {
        controllers: [ClusterSetupController],
        providers: [
            {
                provide: ClusterSetupClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: ClusterSetupService,
                useClass: ClusterSetupService.live,
            },
        ],
    },
    ClusterSetupClientsPort,
    ClusterSetupService
) {}
