import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { FeatureFlagController } from './controllers/feature-flag.controller'
import { WorkloadFlagsController } from './controllers/workload-flags.controller'
import { FeatureFlagRepository } from './repositories/feature-flag.repository'
import { WorkloadFeatureFlagStore } from './repositories/workload-feature-flag.store'
import { FeatureFlagService } from './services/feature-flag.service'
import { WorkloadFlagsService } from './services/workload-flags.service'

/**
 * Runtime-owned feature flags.
 *
 * The runtime persists the flag rows and their audit trail (`FeatureFlagController`
 * serves the session-authenticated screen contract) and evaluates them for
 * workloads (`WorkloadFlagsController` serves the signed-workload surface).
 * `DatabaseModule` provides the shared `DatabasePort` every repository method
 * yields (declared as extra context); `NodeStateModule` supplies `PurposeSecrets`
 * to the workload token middleware.
 */
export class RuntimeFlagsModule extends createModuleContext(
    {
        imports: [DatabaseModule, NodeStateModule],
        controllers: [FeatureFlagController, WorkloadFlagsController],
        providers: [
            {
                provide: FeatureFlagRepository,
                useClass: FeatureFlagRepository.live,
            },
            {
                provide: FeatureFlagService,
                useClass: FeatureFlagService.live,
            },
            {
                provide: WorkloadFeatureFlagStore,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new WorkloadFeatureFlagStore.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: WorkloadFlagsService,
                useClass: WorkloadFlagsService.live,
            },
        ],
        exports: [
            FeatureFlagRepository,
            FeatureFlagService,
            WorkloadFeatureFlagStore,
            WorkloadFlagsService,
        ],
    },
    DatabasePort
) {}
