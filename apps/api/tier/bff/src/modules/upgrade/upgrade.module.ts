import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClientRegistry, ServiceClients } from '@deployer/shared/server'

import { bffServiceClientOptions } from '@/clients/service-client-options'

import { UpgradeController } from './controllers/upgrade.controller'
import { UpgradeRunRepository } from './repositories/upgrade-run.repository'
import { UpgradePreflightService } from './services/upgrade.preflight'
import { UpgradeService } from './services/upgrade.service'
import {
    UpgradeBackupClientsPort,
    UpgradeClientsPort,
    UpgradeEnvPort,
    UpgradeReleaseSourcePort,
} from './domain/upgrade.ports'
import { makeUpgradeReleaseSource } from './domain/upgrade.source'

/**
 * Platform upgrade — `/upgrade`.
 *
 * The orchestrator owns the upgrade coordinator and journal; this module owns
 * the screen's composition, the durable run history, the preflight the control
 * plane can actually prove, and the platform backup `begin` takes. The clients
 * port is bound to the ONE `@Global()` registry with `useExisting`; the backup
 * gets its own long-deadline registry because a `pg_dump` is not a read.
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
                provide: UpgradeBackupClientsPort,
                useFactory: () =>
                    new ServiceClientRegistry({
                        ...bffServiceClientOptions,
                        timeoutMs: 900_000,
                    }),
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
            {
                provide: UpgradeRunRepository,
                useClass: UpgradeRunRepository.live,
            },
            {
                provide: UpgradePreflightService,
                useClass: UpgradePreflightService.live,
            },
            { provide: UpgradeService, useClass: UpgradeService.live },
        ],
    },
    UpgradeService,
    ServiceClients,
    PlatformSecret
) {}
