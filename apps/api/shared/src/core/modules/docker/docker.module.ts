import { Logger } from '@nestjs/common'

import {
    DockerClient,
    DockerEngine,
    DockerHost,
    DockerLayer,
    makeDockerHost,
    ScannerConfigService,
    ScannerEngineAccessService,
    type DockerHostShape,
    type ScannerConfig,
} from '@deployer/docker'
import { createGlobalModule } from '@deployer/nest-effect'

import { EnvModule, EnvService } from '../../../config/env/env.module'

/**
 * CORE MODULE: Docker — this app's CONFIGURATION of the `@deployer/docker` services.
 *
 * The package owns the behaviour AND the assembly: `DockerLayer` is one value that builds the
 * engine, the Postgres provisioner and the scanner pool over what `requires` names. This module
 * supplies those three values from its environment and registers the layer; it never constructs a
 * package service itself. The scanner pool's teardown is the layer's finalizer, not a provider here.
 *
 * `EnvModule` IS IMPORTED EXPLICITLY. The factories below inject `EnvService`, so it must be
 * resolvable from THIS module's scope rather than assumed to be registered globally elsewhere.
 */

/** The scanner image is a build artifact; its path is resolved from the repo layout. */
const SCANNER_RUNNER_IMAGE = 'deployer-scanner-runner:latest'
/** How long an idle scanner container is kept before teardown. */
const SCANNER_APP_IDLE_TIMEOUT_MS = 600_000

const scannerConfigFrom = (env: EnvService): ScannerConfig => ({
    image: SCANNER_RUNNER_IMAGE,
    buildContext: undefined,
    idleTimeoutMs: SCANNER_APP_IDLE_TIMEOUT_MS,
    // The ONE runtime switch that stays env: a developer can disable the
    // background scan loop locally without rebuilding.
    autoScanDisabled: env.get('DISABLE_AUTO_SCAN'),
})

export const CoreDockerModule = createGlobalModule({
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
        // What the package's layer needs: the connection it was handed, and the scanner's own view of it.
        {
            provide: DockerClient,
            useFactory: (host: DockerHostShape) => host.client,
            inject: [DockerHost],
        },
        {
            provide: ScannerEngineAccessService,
            useFactory: (host: DockerHostShape) => host.scannerAccess,
            inject: [DockerHost],
        },
        {
            provide: ScannerConfigService,
            useFactory: scannerConfigFrom,
            inject: [EnvService],
        },
        DockerLayer,
    ],
    exports: [DockerHost, DockerEngine, DockerLayer],
})
