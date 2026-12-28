import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    PlatformDatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import {
    SecretsProviderProbe,
    type SecretsProviderProbeShape,
} from './secrets-provider.probe'
import { SecretsProviderReferenceIndex } from './secrets-provider.reference-index'
import { SecretsProviders } from './secrets-provider.service'
import { SecretsProviderStore } from './secrets-provider.store'
import { SecretsProvidersController } from './secrets-providers.controller'

/**
 * FEAT-143 — external secrets providers (Vault KV v2 and Infisical).
 *
 * The configuration lives in `app_config` and credentials are sealed with the
 * platform codec. The HTTP clients are constructed per call from the stored
 * document, so a rotated credential needs no restart. `SecretsProviders` also
 * registers the deployment resolver's process-wide hand-off in its constructor;
 * importing this module is what makes `vault://` and `infisical://` references
 * resolvable by `resolveSecretEnvironment`.
 *
 * The runtime root imports this module beside `BuildServersModule`, and
 * `packages/contracts/runtime/index.ts` composes `secretsProviders` into the
 * runtime contract.
 */
export class SecretsProvidersModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [SecretsProvidersController],
        providers: [
            {
                provide: SecretsProviderStore,
                useClass: SecretsProviderStore.live,
            },
            {
                provide: SecretsProviderProbe,
                useClass: SecretsProviderProbe.live,
            },
            {
                provide: SecretsProviderReferenceIndex,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new SecretsProviderReferenceIndex.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: SecretsProviders,
                // The console service needs the database to register the resolver used
                // by the deployment path, which runs outside an Effect context. The
                // probe is the module's singleton, so the resolver and the console
                // share one client cache.
                useFactory: (
                    database: DatabaseShape,
                    probe: SecretsProviderProbeShape
                ) => new SecretsProviders.live(database, probe),
                inject: [PlatformDatabasePort, SecretsProviderProbe],
            },
        ],
        exports: [
            SecretsProviderStore,
            SecretsProviderProbe,
            SecretsProviderReferenceIndex,
            SecretsProviders,
        ],
    },
    DatabasePort,
    PlatformDatabasePort
) {}
