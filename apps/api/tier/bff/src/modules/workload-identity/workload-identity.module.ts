import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { WorkloadIdentityController } from './controllers/workload-identity.controller'
import { WorkloadDiscoveryService } from './services/workload-discovery.service'
import { WorkloadIdentityService } from './services/workload-identity.service'
import { WorkloadMintService } from './services/workload-mint.service'
import {
    WorkloadDiscoveryPort,
    WorkloadIdentityStorePort,
    WorkloadMintPort,
} from './workload-identity.port'
import { WorkloadIdentityRepository } from './workload-identity.repository'

/**
 * Workload identities: OIDC registration + exchange.
 *
 * Identity owns the `oidc_workload_identities` rows; this module composes the
 * exchange workflow and reaches identity through its internal contract.
 */
export class WorkloadIdentityModule extends createModuleContext(
    {
        controllers: [WorkloadIdentityController],
        providers: [
            {
                provide: WorkloadIdentityStorePort,
                useClass: WorkloadIdentityRepository.live,
            },
            {
                provide: WorkloadDiscoveryPort,
                useClass: WorkloadDiscoveryService.live,
            },
            { provide: WorkloadMintPort, useClass: WorkloadMintService.live },
            {
                provide: WorkloadIdentityService,
                useClass: WorkloadIdentityService.live,
            },
        ],
    },
    ServiceClients,
    PlatformSecret
) {}
