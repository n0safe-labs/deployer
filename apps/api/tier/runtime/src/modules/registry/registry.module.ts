import {
    createModuleContext,
    EffectHost,
    effectHostProvider,
} from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'

import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDb } from '../../core/database/runtime-db'

import { RegistryController } from './controllers/registry.controller'
import { EmbeddedRegistryStore } from './repositories/embedded-registry.store'
import { RegistryGcStore } from './repositories/registry-gc.store'
import { EmbeddedRegistry } from './services/embedded-registry.service'
import { RegistryClient } from './services/registry-client.service'
import {
    REGISTRY_GARBAGE_COLLECTION,
    RegistryGarbageCollection,
    startRegistryGarbageCollection,
} from './services/registry-gc.service'

/**
 * FEAT-043 — the optional embedded OCI registry.
 *
 * The module owns three things: the credential store over the existing sealed `registries`
 * column, the service that converges the Swarm service, and the operator control surface. It
 * imports `EnvModule` because the service reads `DEPLOYER_PREFIX` through the Effect environment,
 * and `CoreDockerModule` for the engine — though both are global at the app root, the explicit
 * imports are what makes the requirement chain visible to the module-claims audit.
 *
 * There is no database migration: the credential is a row in the table Fleet already created, and
 * the `encryptedText` codec seals it exactly as it seals every other registry password.
 */
export class RegistryDomainModule extends createModuleContext({
    imports: [CoreDockerModule, EnvModule, RuntimeDatabaseModule],
    controllers: [RegistryController],
    providers: [
        // The store yields this tag when a method runs, so the module must bind it in its own scope.
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: EmbeddedRegistryStore,
            useClass: EmbeddedRegistryStore.live,
        },
        {
            provide: RegistryGcStore,
            useClass: RegistryGcStore.live,
        },
        { provide: EmbeddedRegistry, useClass: EmbeddedRegistry.live },
        { provide: RegistryClient, useClass: RegistryClient.live },
        {
            provide: RegistryGarbageCollection,
            useClass: RegistryGarbageCollection.live,
        },
        effectHostProvider(),
        {
            provide: REGISTRY_GARBAGE_COLLECTION,
            useFactory: startRegistryGarbageCollection,
            inject: [EffectHost],
        },
    ],
}) {}
