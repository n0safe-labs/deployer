import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { UpgradeController } from './controllers/upgrade.controller'
import { UpgradeService } from './services/upgrade.service'
import {
    UpgradeClientsPort,
    UpgradeEnvPort,
    UpgradeReleaseSourcePort,
} from './upgrade.ports'
import { makeUpgradeReleaseSource } from './upgrade.source'

/**
 * Platform upgrade — `/upgrade`.
 *
 * The orchestrator owns the upgrade coordinator and journal; this module owns
 * the screen's composition and the console access rule. The client port is
 * bound to the ONE `@Global()` registry with `useExisting`.
 */
export class UpgradeModule extends createModuleContext(
    {
        imports: [EnvModule],
        controllers: [UpgradeController],
        providers: [
            {
                provide: UpgradeClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: UpgradeEnvPort,
                useExisting: EnvService,
            },
            {
                provide: UpgradeReleaseSourcePort,
                useFactory: (env: EnvService) =>
                    makeUpgradeReleaseSource({
                        indexUrls: env.get(
                            'DEPLOYER_RELEASE_CHANNEL_INDEX_URLS'
                        ),
                        manifestUrl: env.get('DEPLOYER_RELEASE_MANIFEST_URL'),
                    }),
                inject: [EnvService],
            },
            { provide: UpgradeService, useClass: UpgradeService.live },
        ],
    },
    UpgradeService
) {}
