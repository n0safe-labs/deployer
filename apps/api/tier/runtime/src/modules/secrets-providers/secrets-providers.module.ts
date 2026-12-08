import { createModuleContext } from '@deployer/nest-effect'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'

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
 * Wiring (not edited by this feature's author because these files are shared):
 *   - `apps/api/tier/runtime/src/app.module.ts` imports `SecretsProvidersModule`
 *     beside `BuildServersModule`.
 *   - `packages/contracts/runtime/index.ts` adds
 *     `export * from './modules/secrets-providers'` and adds
 *     `secretsProviders: typeof secretsProviderContract` to `runtimeContract`.
 */
export class SecretsProvidersModule extends createModuleContext({
    imports: [RuntimeDatabaseModule],
    controllers: [SecretsProvidersController],
    providers: [
        // The store yields this tag when a method runs, so the module binds it in
        // its own scope. `RuntimeDatabaseModule` supplies the global port behind it.
        { provide: RuntimeDb, useValue: RuntimeDb.live },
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
            useClass: SecretsProviderReferenceIndex.live,
        },
        {
            provide: SecretsProviders,
            // The console service needs the database to register the resolver used
            // by the deployment path, which runs outside an Effect context. The
            // probe is the module's singleton, so the resolver and the console
            // share one client cache.
            useFactory: (
                database: GlobalDatabaseServiceShape,
                probe: SecretsProviderProbeShape
            ) => new SecretsProviders.live(database, probe),
            inject: [RuntimeDatabasePort, SecretsProviderProbe],
        },
    ],
    exports: [
        SecretsProviderStore,
        SecretsProviderProbe,
        SecretsProviderReferenceIndex,
        SecretsProviders,
    ],
}) {}
