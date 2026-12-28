import {
    createModuleContext,
    EffectHost,
    effectHostProvider,
} from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { RuntimeProjectAccessModule } from '../../core/project-access/runtime-project-access.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
    isWorkerProcess,
} from '@deployer/shared/server'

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
 * `RuntimeProjectAccessModule` supplies `ProjectAccessService`: every project-scoped
 * procedure resolves the caller's role beside the data (`SEC-010`). `EnvModule`
 * and `CoreDockerModule` are the embedded service's requirements, and
 * `DatabaseModule` supplies the shared database port every store reads.
 */
export class RegistryDomainModule extends createModuleContext({
    imports: [
        CoreDockerModule,
        EnvModule,
        RuntimeProjectAccessModule,
        DatabaseModule,
    ],
    controllers: [RegistryController, ProjectRegistryController],
    providers: [
        // The stores yield `DatabasePort` when a method runs; the context is not app-wide.
        {
            provide: EmbeddedRegistryStore,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new EmbeddedRegistryStore.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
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
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new ProjectRegistryImageLedger.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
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
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new ProjectRegistryCredentials.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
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
        // Registry garbage collection scheduling runs only in the standalone runtime worker.
        ...(isWorkerProcess('execution')
            ? [
                  {
                      provide: REGISTRY_GARBAGE_COLLECTION,
                      useFactory: startRegistryGarbageCollection,
                      inject: [EffectHost],
                  },
              ]
            : []),
    ],
}, DatabasePort, PlatformDatabasePort) {}
