import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RuntimeAppHealthController } from './controllers/runtime-app-health.controller'
import { RuntimeAppPeerController } from './controllers/runtime-app-peer.controller'
import { RuntimeAppPlatformSecretBindingsController } from './controllers/runtime-app-platform-secret-bindings.controller'
import { RuntimeAppPolicyController } from './controllers/runtime-app-policy.controller'
import { RuntimeAppSecretGrantsController } from './controllers/runtime-app-secret-grants.controller'
import { RuntimeAppUsageController } from './controllers/runtime-app-usage.controller'
import { RuntimeAppHealthRepository } from './repositories/runtime-app-health.repository'
import { RuntimeAppPeerRepository } from './repositories/runtime-app-peer.repository'
import { RuntimeAppPlatformSecretBindingsRepository } from './repositories/runtime-app-platform-secret-bindings.repository'
import { RuntimeAppPolicyRepository } from './repositories/runtime-app-policy.repository'
import { RuntimeAppSecretGrantsRepository } from './repositories/runtime-app-secret-grants.repository'
import { RuntimeAppUsageRepository } from './repositories/runtime-app-usage.repository'
import { RuntimeAppHealthService } from './services/runtime-app-health.service'
import { RuntimeAppPeerService } from './services/runtime-app-peer.service'
import { RuntimeAppPlatformSecretBindingsService } from './services/runtime-app-platform-secret-bindings.service'
import { RuntimeAppPolicyService } from './services/runtime-app-policy.service'
import { RuntimeAppSecretGrantsService } from './services/runtime-app-secret-grants.service'
import { RuntimeAppUsageService } from './services/runtime-app-usage.service'

/**
 * Runtime capability policies, tenant usage and health views.
 *
 * The BFF is the operator writer for policies and the tenant reader for the
 * runtime-app usage/health screens. The module declares `DatabasePort` as its
 * extra context because every repository method yields it.
 */
export class RuntimeAppModule extends createModuleContext(
    {
        controllers: [
            RuntimeAppPolicyController,
            RuntimeAppPeerController,
            RuntimeAppUsageController,
            RuntimeAppHealthController,
            RuntimeAppSecretGrantsController,
            RuntimeAppPlatformSecretBindingsController,
        ],
        providers: [
            {
                provide: RuntimeAppPolicyRepository,
                useClass: RuntimeAppPolicyRepository.live,
            },
            {
                provide: RuntimeAppPolicyService,
                useClass: RuntimeAppPolicyService.live,
            },
            {
                provide: RuntimeAppPeerRepository,
                useClass: RuntimeAppPeerRepository.live,
            },
            {
                provide: RuntimeAppPeerService,
                useClass: RuntimeAppPeerService.live,
            },
            {
                provide: RuntimeAppUsageRepository,
                useClass: RuntimeAppUsageRepository.live,
            },
            {
                provide: RuntimeAppUsageService,
                useClass: RuntimeAppUsageService.live,
            },
            {
                provide: RuntimeAppHealthRepository,
                useClass: RuntimeAppHealthRepository.live,
            },
            {
                provide: RuntimeAppHealthService,
                useClass: RuntimeAppHealthService.live,
            },
            {
                provide: RuntimeAppSecretGrantsRepository,
                useClass: RuntimeAppSecretGrantsRepository.live,
            },
            {
                provide: RuntimeAppSecretGrantsService,
                useClass: RuntimeAppSecretGrantsService.live,
            },
            {
                provide: RuntimeAppPlatformSecretBindingsRepository,
                useClass: RuntimeAppPlatformSecretBindingsRepository.live,
            },
            {
                provide: RuntimeAppPlatformSecretBindingsService,
                useClass: RuntimeAppPlatformSecretBindingsService.live,
            },
        ],
        exports: [
            RuntimeAppPolicyRepository,
            RuntimeAppPolicyService,
            RuntimeAppPeerRepository,
            RuntimeAppPeerService,
            RuntimeAppUsageRepository,
            RuntimeAppUsageService,
            RuntimeAppHealthRepository,
            RuntimeAppHealthService,
            RuntimeAppSecretGrantsRepository,
            RuntimeAppSecretGrantsService,
            RuntimeAppPlatformSecretBindingsRepository,
            RuntimeAppPlatformSecretBindingsService,
        ],
    },
    DatabasePort,
    PlatformSecret
) {}
