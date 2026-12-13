import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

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
 * NOT registered in `bff.module.ts` by this bundle (the integration snippet in
 * the C09 report carries the one-line import). The contract file is composed
 * by the integrator alongside the barrel entries.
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
    DatabasePort
) {}
