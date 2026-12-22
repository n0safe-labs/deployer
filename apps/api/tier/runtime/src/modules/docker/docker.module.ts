import { createModuleContext } from '@deployer/nest-effect'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import { ServiceClient, type ServiceClientShape } from '@deployer/shared/server'

import { RuntimeDatabasePort } from '../../core/database/runtime-db'

import { DockerCatalogModule } from './catalog/docker-catalog.module'
import { DockerCommonModule } from './common/docker-common.module'
import { DockerNetworksController } from './controllers/docker-networks.controller'
import { DockerSwarmDataController } from './controllers/docker-swarm-data.controller'
import { DockerController } from './controllers/docker.controller'
import { DockerCleanupModule } from './domains/cleanup/docker-cleanup.module'
import { DockerContainersModule } from './domains/containers/docker-containers.module'
import { ContainerTenancy } from './domains/containers/runtime/container-tenancy/container-tenancy'
import { DockerEntityModule } from './domains/entity/docker-entity.module'
import { DockerImagesModule } from './domains/images/docker-images.module'
import { DockerNetworkOpsService } from './domains/networks/docker-networks-ops.service'
import { DockerRuntimeModule } from './domains/runtime/docker-runtime.module'
import { DockerSwarmDataModule } from './domains/swarm/docker-swarm-data.module'
import { DockerStacksModule } from './domains/stacks/docker-stacks.module'
import { DockerRepositoriesModule } from './repositories/docker-repositories.module'

export class DockerDomainModule extends createModuleContext(
    {
        imports: [
            CoreDockerModule,
            // Container -> project tenancy reads the project's owner and collaborator rows (`CLUSTER-005`).
            ProjectCoreModule,
            DockerCommonModule,
            DockerRepositoriesModule,
            DockerContainersModule,
            DockerCleanupModule,
            DockerRuntimeModule,
            DockerImagesModule,
            DockerCatalogModule,
            DockerEntityModule,
            DockerSwarmDataModule,
            DockerStacksModule,
        ],
        controllers: [
            DockerController,
            DockerNetworksController,
            DockerSwarmDataController,
        ],
        providers: [
            // Opening a shell in a container is destructive-adjacent: `container:exec` may need a second person (`SEC-072`).
            {
                provide: ApprovalGuard,
                useFactory: (
                    services: ServiceClientShape,
                    secrets: PlatformSecretShape
                ) => new ApprovalGuard.live(services, secrets),
                inject: [ServiceClient, PlatformSecret],
            },
            { provide: ContainerTenancy, useClass: ContainerTenancy.live },
            {
                provide: DockerNetworkOpsService,
                useClass: DockerNetworkOpsService.live,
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
            DockerStacksModule,
            ContainerTenancy,
            DockerNetworkOpsService,
        ],
    },
    ApprovalGuard,
    // `ContainerTenancy` reads the service's organization and the actor's
    // organization membership before it allows a container operation; the port
    // is that real read, not a decorative requirement.
    RuntimeDatabasePort
) {}
