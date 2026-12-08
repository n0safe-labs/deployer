import { createModuleContext } from '@deployer/nest-effect'

import { RuntimeDatabaseModule } from '../../core/database/database.module'
import { RuntimeDb } from '../../core/database/runtime-db'

import { BuildServerProbe } from './build-server.probe'
import { BuildServerSelector } from './build-server.selector'
import { BuildServers } from './build-server.service'
import { BuildServerConfigStore } from './build-server.store'
import { BuildServersController } from './build-servers.controller'
import { RemoteBuildEngineCache } from './remote-build-engine-cache'

/**
 * FEAT-044 — the remote build server.
 *
 * The configuration lives in `app_config` and the TLS material is sealed with
 * the platform codec, so the module only needs the database; the remote engine
 * is constructed per build/test from the stored material.
 *
 * `BuildServerSelector` is exported because `DeploymentDomainModule` asks it
 * where a dockerfile/static build runs.
 */
export class BuildServersModule extends createModuleContext({
    imports: [RuntimeDatabaseModule],
    controllers: [BuildServersController],
    providers: [
        // The store yields this tag when a method runs, so the module binds it in
        // its own scope. `RuntimeDatabaseModule` supplies the global port behind it.
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: BuildServerConfigStore,
            useClass: BuildServerConfigStore.live,
        },
        // Probe and selector take an optional cache for their specs; Nest
        // constructs them with no arguments and they resolve the shared cache.
        { provide: BuildServerProbe, useClass: BuildServerProbe.live },
        { provide: BuildServerSelector, useClass: BuildServerSelector.live },
        // One keep-alive transport shared by the probe and every build.
        {
            provide: RemoteBuildEngineCache,
            useClass: RemoteBuildEngineCache.live,
        },
        { provide: BuildServers, useClass: BuildServers.live },
    ],
    exports: [
        BuildServerConfigStore,
        BuildServerProbe,
        BuildServerSelector,
        BuildServers,
        RemoteBuildEngineCache,
    ],
}) {}
