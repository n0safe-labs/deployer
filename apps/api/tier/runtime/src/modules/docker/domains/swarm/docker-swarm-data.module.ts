import { createModuleContext } from '@deployer/nest-effect'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'

import { SwarmDataService } from './swarm-data.service'

/**
 * Swarm secrets and configs: the mounted-file store, as a docker domain.
 *
 * It reads `DockerEngine` (secrets, configs and services) from `CoreDockerModule`, so the service yields the engine
 * when a call runs and the module wires nothing else.
 */
export class DockerSwarmDataModule extends createModuleContext({
    imports: [CoreDockerModule],
    providers: [{ provide: SwarmDataService, useClass: SwarmDataService.live }],
    exports: [SwarmDataService],
}) {}
