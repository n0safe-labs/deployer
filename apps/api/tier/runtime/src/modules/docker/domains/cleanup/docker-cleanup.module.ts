import {
    createModuleContext,
    effectHostProvider,
    EffectHost,
} from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { isWorkerProcess } from '@deployer/shared/server'

import { DockerRepositoriesModule } from '../../repositories/docker-repositories.module'

import { DockerCleanupDisk } from './docker-cleanup/docker-cleanup.disk'
import { DockerCleanupEngine } from './docker-cleanup/docker-cleanup.engine'
import { DockerCleanupRunsStore } from './docker-cleanup/docker-cleanup.history'
import { DockerCleanupPolicyStore } from './docker-cleanup/docker-cleanup.policy.store'
import { DockerCleanupProtectedResources } from './docker-cleanup/docker-cleanup.protected-resources'
import {
    DOCKER_CLEANUP_SCHEDULER,
    startDockerCleanupScheduler,
} from './docker-cleanup/docker-cleanup.scheduler'
import { DockerCleanup } from './docker-cleanup/docker-cleanup.service'

/**
 * FEAT-051 — node-wide Docker cleanup.
 *
 * The policy lives in `app_config`, the history in `docker_runtime_activities`,
 * and every provider here is a constant that reads its collaborators from the
 * Effect context when a run starts. `DatabaseModule` supplies the shared
 * `DatabasePort` binding the stores use.
 */
export class DockerCleanupModule extends createModuleContext({
    imports: [DatabaseModule, CoreDockerModule, DockerRepositoriesModule],
    providers: [
        effectHostProvider(),
        {
            provide: DockerCleanupEngine,
            useClass: DockerCleanupEngine.live,
        },
        {
            provide: DockerCleanupDisk,
            useClass: DockerCleanupDisk.live,
        },
        {
            provide: DockerCleanupPolicyStore,
            useClass: DockerCleanupPolicyStore.live,
        },
        {
            provide: DockerCleanupRunsStore,
            useClass: DockerCleanupRunsStore.live,
        },
        {
            provide: DockerCleanupProtectedResources,
            useClass: DockerCleanupProtectedResources.live,
        },
        {
            provide: DockerCleanup,
            useClass: DockerCleanup.live,
        },
        // Cleanup scheduling runs only in the standalone runtime worker.
        ...(isWorkerProcess('execution')
            ? [
                  {
                      provide: DOCKER_CLEANUP_SCHEDULER,
                      useFactory: startDockerCleanupScheduler,
                      inject: [EffectHost],
                  },
              ]
            : []),
    ],
    exports: [
        DockerCleanup,
        // The controller's Effect context is the domain module's, so every tag a
        // `DockerCleanup` method yields must be visible there too.
        DockerCleanupEngine,
        DockerCleanupDisk,
        DockerCleanupProtectedResources,
        DockerCleanupPolicyStore,
        DockerCleanupRunsStore,
    ],
}) {}
