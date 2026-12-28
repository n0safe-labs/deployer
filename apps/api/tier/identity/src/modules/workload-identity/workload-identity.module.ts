import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { WorkloadIdentityInternalController } from './controllers/workload-identity-internal.controller'
import { WorkloadIdentityRepository } from './repositories/workload-identity.repository'

/** Identity owns `oidc_workload_identities`; the BFF composes the OIDC exchange workflow. */
export class WorkloadIdentityDomainModule extends createModuleContext(
    {
        controllers: [WorkloadIdentityInternalController],
        providers: [
            {
                provide: WorkloadIdentityRepository,
                useClass: WorkloadIdentityRepository.live,
            },
        ],
    },
    DatabasePort
) {}
