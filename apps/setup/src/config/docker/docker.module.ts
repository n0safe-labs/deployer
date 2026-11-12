import { Logger } from '@nestjs/common'

import {
    DockerClient,
    DockerEngineLayer,
    DockerHost,
    makeDockerHost,
    type DockerHostShape,
} from '@deployer/docker'
import { createGlobalModule } from '@deployer/nest-effect'

import { EnvModule, EnvService } from '@/config/env/env.module'

/**
 * The setup app's Docker wiring: the connection from this app's environment, and the package's
 * engine layer over it.
 *
 * Setup drives the engine (swarm init/join, service creation) but never scans images or provisions
 * Postgres, so it registers `DockerEngineLayer` — the engine alone — instead of the API's
 * `DockerLayer`. The engine is built by the package; this module supplies only `DockerClient`.
 * Global because the engine is process-wide infrastructure that every phase reads.
 */
export const DockerModule = createGlobalModule({
    imports: [EnvModule],
    providers: [
        {
            provide: DockerHost,
            useFactory: (env: EnvService): DockerHostShape => {
                const logger = new Logger('DockerHost')
                const host = makeDockerHost({
                    host: env.get('DOCKER_HOST'),
                    port: env.get('DOCKER_PORT'),
                })
                for (const warning of host.warnings) logger.warn(warning)
                logger.log(`Configured Docker client via ${host.mode}`)
                return host
            },
            inject: [EnvService],
        },
        {
            provide: DockerClient,
            useFactory: (host: DockerHostShape) => host.client,
            inject: [DockerHost],
        },
        DockerEngineLayer,
    ],
    exports: [DockerHost, DockerEngineLayer],
})
