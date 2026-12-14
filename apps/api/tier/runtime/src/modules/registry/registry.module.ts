import {
    createModuleContext,
    EffectHost,
    effectHostProvider,
} from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDb } from '../../core/database/runtime-db'

import { ProjectRegistryController } from './controllers/project-registry.controller'
import { RegistryController } from './controllers/registry.controller'
import { ProjectRegistryCredentials } from './project-registry-credentials/project-registry-credentials'
import { EmbeddedRegistryStore } from './repositories/embedded-registry.store'
import { ProjectRegistryCredentialStore } from './repositories/project-registry-credential.store'
import { ProjectRegistryImageLedger } from './repositories/project-registry-image-ledger.store'
import { ProjectRegistryScanStore } from './repositories/project-registry-scan.store'
import { RegistryGcStore } from './repositories/registry-gc.store'
import { EmbeddedRegistry } from './services/embedded-registry.service'
import { ProjectRegistryImages } from './services/project-registry-images.service'
import { ProjectRegistryOciClient } from './services/project-registry-oci.client'
import { RegistryClient } from './services/registry-client.service'
import {
    REGISTRY_GARBAGE_COLLECTION,
    RegistryGarbageCollection,
    startRegistryGarbageCollection,
} from './services/registry-gc.service'

/**
 * FEAT-043 / FEAT-041 — the embedded OCI registry and the project registry surface.
 *
 * The module owns four things: the embedded registry's credential store and
 * Swarm service, its reference-counted blob GC, the per-project push/pull
 * credentials, and the project image list/inspect/delete/GC that talks to a real
 * registry through `ProjectRegistryOciClient`.
 *
 * `ProjectCoreModule` supplies `ProjectAccessService`: every project-scoped
 * procedure resolves the caller's role beside the data (`SEC-010`). `EnvModule`
 * and `CoreDockerModule` are the embedded service's requirements, and
 * `RuntimeDatabaseModule` is the global database every store reads.
 */
export class RegistryDomainModule extends createModuleContext({
    imports: [
        CoreDockerModule,
        EnvModule,
        ProjectCoreModule,
        RuntimeDatabaseModule,
    ],
    controllers: [RegistryController, ProjectRegistryController],
    providers: [
        // The stores yield these tags when a method runs, so the module must bind
        // them in its own scope; the context is not app-wide.
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: EmbeddedRegistryStore,
            useClass: EmbeddedRegistryStore.live,
        },
        {
            provide: RegistryGcStore,
            useClass: RegistryGcStore.live,
        },
        {
            provide: ProjectRegistryCredentialStore,
            useClass: ProjectRegistryCredentialStore.live,
        },
        {
            provide: ProjectRegistryImageLedger,
            useClass: ProjectRegistryImageLedger.live,
        },
        {
            provide: ProjectRegistryScanStore,
            useClass: ProjectRegistryScanStore.live,
        },
        { provide: EmbeddedRegistry, useClass: EmbeddedRegistry.live },
        { provide: RegistryClient, useClass: RegistryClient.live },
        {
            provide: ProjectRegistryOciClient,
            useClass: ProjectRegistryOciClient.live,
        },
        {
            provide: ProjectRegistryCredentials,
            useClass: ProjectRegistryCredentials.live,
        },
        {
            provide: ProjectRegistryImages,
            useClass: ProjectRegistryImages.live,
        },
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
