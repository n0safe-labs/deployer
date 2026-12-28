import {
    CONTAINER_LINK_RESOLVER,
    DockerEngine,
    DockerHost,
    ScannerPool,
    type DockerEngineShape,
    type DockerHostShape,
    type IContainerLinkResolver,
    type ScannerPoolShape,
} from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { ContainerDockerodeNormalizer } from '../../../shared/docker/container-dockerode-normalizer.service'

import {
    DockerContainersRepository,
    type DockerContainersRepositoryShape,
} from './containers/engine/docker-containers/docker-containers.repository'
import { DockerContainerLinks } from './containers/links/docker-container-links/docker-container-links'
import {
    DockerContainerLinksLookup,
    type DockerContainerLinksLookupShape,
} from './containers/links/docker-container-links-lookup.repository'
import { DockerRepository } from './facade/docker.repository'
import { DockerImageCatalogRepository } from './images/catalog/docker-image-catalog.repository'
import {
    DockerImagesRepository,
    type DockerImagesRepositoryShape,
} from './images/engine/docker-images/docker-images.repository'
import {
    DockerImageLifecycleRepository,
    type DockerImageLifecycleRepositoryShape,
} from './images/lifecycle/docker-image-lifecycle.repository'
import {
    DockerImageScansStore,
    type DockerImageScansStoreShape,
} from './images/security/docker-image-scans.store'
import { DockerImageSecurityRepository } from './images/security/docker-image-security.repository'
import {
    DockerNetworksRepository,
    type DockerNetworksRepositoryShape,
} from './networks/docker-networks.repository'
import { DockerRuntimeActivities } from './runtime/docker-runtime-activities'
import {
    DockerRuntimeActivitiesStore,
    type DockerRuntimeActivitiesStoreShape,
} from './runtime/docker-runtime-activities.store'
import {
    DockerVolumesRepository,
    type DockerVolumesRepositoryShape,
} from './volumes/docker-volumes.repository'

export class DockerRepositoriesModule extends createModuleContext({
    imports: [DatabaseModule, CoreDockerModule],
    providers: [
        {
            provide: DockerRepository,
            useFactory: (
                engine: DockerEngineShape,
                scannerPool: ScannerPoolShape,
                host: DockerHostShape,
                database: DatabaseShape,
                normalizer: ContainerDockerodeNormalizer,
                linkResolver: IContainerLinkResolver,
                networks: DockerNetworksRepositoryShape,
                volumes: DockerVolumesRepositoryShape,
                images: DockerImagesRepositoryShape,
                lifecycle: DockerImageLifecycleRepositoryShape,
                containers: DockerContainersRepositoryShape,
                activities: DockerRuntimeActivitiesStoreShape,
                scans: DockerImageScansStoreShape,
                linkLookup: DockerContainerLinksLookupShape
            ) =>
                new DockerRepository(
                    engine,
                    scannerPool,
                    host,
                    database,
                    normalizer,
                    linkResolver,
                    networks,
                    volumes,
                    images,
                    lifecycle,
                    containers,
                    activities,
                    scans,
                    linkLookup
                ),
            inject: [
                DockerEngine,
                ScannerPool,
                DockerHost,
                DatabasePort,
                ContainerDockerodeNormalizer,
                // Required on purpose: the resolver is a global binding (`ContainerLinkModule`), so a missing token
                // is a wiring bug and has to fail the boot instead of silently marking every container unmanaged.
                CONTAINER_LINK_RESOLVER,
                DockerNetworksRepository,
                DockerVolumesRepository,
                DockerImagesRepository,
                DockerImageLifecycleRepository,
                DockerContainersRepository,
                DockerRuntimeActivitiesStore,
                DockerImageScansStore,
                DockerContainerLinksLookup,
            ],
        },
        {
            provide: ContainerDockerodeNormalizer,
            useFactory: () => new ContainerDockerodeNormalizer(),
        },
        {
            provide: DockerImageCatalogRepository,
            useFactory: (repository: DockerRepository) =>
                new DockerImageCatalogRepository(repository),
            inject: [DockerRepository],
        },
        {
            provide: DockerImageSecurityRepository,
            useFactory: (repository: DockerRepository) =>
                new DockerImageSecurityRepository(repository),
            inject: [DockerRepository],
        },
        // The Effect repositories over the engine are provided under their own tags.
        {
            provide: DockerNetworksRepository,
            useClass: DockerNetworksRepository.live,
        },
        {
            provide: DockerImagesRepository,
            useClass: DockerImagesRepository.live,
        },
        {
            provide: DockerImageLifecycleRepository,
            useClass: DockerImageLifecycleRepository.live,
        },
        {
            provide: DockerVolumesRepository,
            useClass: DockerVolumesRepository.live,
        },
        {
            provide: DockerImageScansStore,
            useClass: DockerImageScansStore.live,
        },
        {
            provide: DockerRuntimeActivitiesStore,
            useClass: DockerRuntimeActivitiesStore.live,
        },
        {
            provide: DockerRuntimeActivities,
            useClass: DockerRuntimeActivities.live,
        },
        {
            provide: DockerContainersRepository,
            useClass: DockerContainersRepository.live,
        },
        {
            provide: DockerContainerLinksLookup,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new DockerContainerLinksLookup.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: DockerContainerLinks,
            useClass: DockerContainerLinks.live,
        },
    ],
    exports: [
        CoreDockerModule,
        DockerRepository,
        ContainerDockerodeNormalizer,
        DockerContainerLinks,
        DockerImageCatalogRepository,
        DockerImageSecurityRepository,
        DockerRuntimeActivities,
        DockerNetworksRepository,
        DockerVolumesRepository,
        DockerImagesRepository,
        DockerImageLifecycleRepository,
        DockerContainerLinksLookup,
        DockerContainersRepository,
        DockerRuntimeActivitiesStore,
        DockerImageScansStore,
    ],
}, DatabasePort) {}
