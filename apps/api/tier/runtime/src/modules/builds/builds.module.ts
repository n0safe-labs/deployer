import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { BuildServersModule } from '../build-servers/build-servers.module'
import { RegistryCredentials } from '../runners/registry-credentials.service'
import { BuilderRegistry } from '../deployment/builders/builder-registry/builder-registry.service'
import { BuildpackFamilyBuilderStrategy } from '../deployment/builders/strategies/buildpack-family-builder.strategy'
import { DockerComposeBuilderStrategy } from '../deployment/builders/strategies/docker-compose-builder/docker-compose-builder.strategy'
import { DockerfileBuilderStrategy } from '../deployment/builders/strategies/dockerfile-builder.strategy'
import { StaticSiteBuilderStrategy } from '../deployment/builders/strategies/static-site-builder/static-site-builder.strategy'
import {
    NIXPACKS,
    PACK,
    RAILPACK,
} from '../deployment/builders/strategies/toolchain/toolchain'

import { BuildCapabilitiesService } from './build-capabilities/build-capabilities.service'
import { BuildsController } from './controllers/builds.controller'
import { BuildsService } from './builds.service'

/**
 * C05 — the build ledger's read surface and its capability probe.
 *
 * The module reads the runtime tables directly (`DatabaseModule`), checks
 * project membership through the project peer contract, and reports the
 * build-server configuration from `BuildServersModule`. The builder registry is
 * assembled here from the REAL strategies so `capabilities` answers with the
 * same `isAvailable()`/reason the deploy path enforces; it is not a second catalog.
 *
 * Register in `apps/api/tier/runtime/src/app.module.ts`.
 */
export class BuildsModule extends createModuleContext({
    imports: [
        CoreDockerModule,
        DatabaseModule,
        BuildServersModule,
    ],
    controllers: [BuildsController],
    providers: [
        {
            provide: RegistryCredentials,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new RegistryCredentials.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: BuilderRegistry,
            useFactory: (engine: DockerEngineShape) =>
                new BuilderRegistry.live([
                    new DockerfileBuilderStrategy(engine),
                    new DockerComposeBuilderStrategy(engine),
                    new StaticSiteBuilderStrategy(engine),
                    new BuildpackFamilyBuilderStrategy(
                        'nixpacks',
                        engine,
                        NIXPACKS
                    ),
                    new BuildpackFamilyBuilderStrategy(
                        'buildpack',
                        engine,
                        PACK
                    ),
                    new BuildpackFamilyBuilderStrategy(
                        'railpack',
                        engine,
                        RAILPACK
                    ),
                ]),
            inject: [DockerEngine],
        },
        {
            provide: BuildsService,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new BuildsService.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: BuildCapabilitiesService,
            useClass: BuildCapabilitiesService.live,
        },
    ],
}, DatabasePort, PlatformDatabasePort) {}
