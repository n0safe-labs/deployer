import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RuntimeAppWorkloadCredentialsController } from './controllers/runtime-app-workload-credentials.controller'
import { RuntimeAppWorkloadCredentialsRepository } from './repositories/runtime-app-workload-credentials.repository'
import { RuntimeAppWorkloadCredentialNodeGateway } from './services/runtime-app-workload-credentials.gateway'
import { RuntimeAppWorkloadCredentialsService } from './services/runtime-app-workload-credentials.service'

/**
 * G05 operator workload credential lifecycle module: list/inspect/rotate/
 * revoke over tenant-scoped persisted rows + event audit ledger + per-node
 * admin-socket pushes. Primary registers this module in `bff.module.ts`.
 */
export class RuntimeAppWorkloadCredentialsModule extends createModuleContext(
    {
        controllers: [RuntimeAppWorkloadCredentialsController],
        providers: [
            {
                provide: RuntimeAppWorkloadCredentialsRepository,
                useClass: RuntimeAppWorkloadCredentialsRepository.live,
            },
            {
                provide: RuntimeAppWorkloadCredentialNodeGateway,
                useClass: RuntimeAppWorkloadCredentialNodeGateway.live,
            },
            {
                provide: RuntimeAppWorkloadCredentialsService,
                useClass: RuntimeAppWorkloadCredentialsService.live,
            },
        ],
        exports: [
            RuntimeAppWorkloadCredentialsRepository,
            RuntimeAppWorkloadCredentialNodeGateway,
            RuntimeAppWorkloadCredentialsService,
        ],
    },
    DatabasePort,
    PlatformSecret
) {}
