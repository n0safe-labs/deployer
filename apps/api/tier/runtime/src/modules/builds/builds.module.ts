import { createModuleContext } from '@deployer/nest-effect'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDb } from '../../core/database/runtime-db'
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
import { BuildsService } from './builds/builds.service'

/**
 * C05 — the build ledger's read surface and its capability probe.
 *
 * The module reads the runtime tables directly (`RuntimeDatabaseModule`), checks
 * project membership through `ProjectCoreModule`, and reports the build-server
 * configuration from `BuildServersModule`. The builder registry is assembled
 * here from the REAL strategies so `capabilities` answers with the same
 * `isAvailable()`/reason the deploy path enforces; it is not a second catalog.
 *
 * Register in `apps/api/tier/runtime/src/app.module.ts`.
 */
export class BuildsModule extends createModuleContext({
    imports: [
        CoreDockerModule,
        RuntimeDatabaseModule,
        ProjectCoreModule,
        BuildServersModule,
    ],
    controllers: [BuildsController],
    providers: [
        // The ledger yields this tag when a method runs, so the module binds it.
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: RegistryCredentials,
            useClass: RegistryCredentials.live,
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
        { provide: BuildsService, useClass: BuildsService.live },
        {
            provide: BuildCapabilitiesService,
            useClass: BuildCapabilitiesService.live,
        },
    ],
}) {}
