import { createModuleContext } from '@deployer/nest-effect'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { ServiceClients, type ServiceClientRegistry } from '@deployer/shared/server'

import { DockerCatalogModule } from './catalog/docker-catalog.module'
import { DockerCommonModule } from './common/docker-common.module'
import { DockerSwarmDataController } from './controllers/docker-swarm-data.controller'
import { DockerController } from './controllers/docker.controller'
import { DockerCleanupModule } from './domains/cleanup/docker-cleanup.module'
import { DockerContainersModule } from './domains/containers/docker-containers.module'
import { ContainerTenancy } from './domains/containers/runtime/container-tenancy/container-tenancy'
import { DockerEntityModule } from './domains/entity/docker-entity.module'
import { DockerImagesModule } from './domains/images/docker-images.module'
import { DockerRuntimeModule } from './domains/runtime/docker-runtime.module'
import { DockerSwarmDataModule } from './domains/swarm/docker-swarm-data.module'
import { DockerRepositoriesModule } from './repositories/docker-repositories.module'

export class DockerDomainModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            CoreDockerModule,
            DockerCommonModule,
            DockerRepositoriesModule,
            DockerContainersModule,
            DockerCleanupModule,
            DockerRuntimeModule,
            DockerImagesModule,
            DockerCatalogModule,
            DockerEntityModule,
            DockerSwarmDataModule,
        ],
        controllers: [DockerController, DockerSwarmDataController],
        providers: [
            // Opening a shell in a container is destructive-adjacent: `container:exec` may need a second person (`SEC-072`).
            {
                provide: ApprovalGuard,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) => new ApprovalGuard.live(services, secrets),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: ContainerTenancy,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new ContainerTenancy.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
        ],
        exports: [
            DockerCommonModule,
            DockerRepositoriesModule,
            DockerContainersModule,
            DockerCleanupModule,
            DockerRuntimeModule,
            DockerImagesModule,
            DockerCatalogModule,
            DockerEntityModule,
            DockerSwarmDataModule,
            ContainerTenancy,
        ],
    },
    ApprovalGuard,
    // `ContainerTenancy` reads the service's organization and the actor's
    // organization membership before it allows a container operation; the port
    // is that real read, not a decorative requirement.
    DatabasePort
) {}
