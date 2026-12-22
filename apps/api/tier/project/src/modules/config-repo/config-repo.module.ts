import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { ActivityDomainModule } from '@/modules/activity/activity.module'
import { ConfigHistoryModule } from '@/modules/config-history/config-history.module'
import { ProjectDomainModule } from '@/modules/project/project.module'

import { ConfigRepoController } from './controllers/config-repo.controller'
import { ConfigRepoConnectionStore } from './repositories/config-repo-connection.repository'
import { ConfigRepoStore } from './repositories/config-revision.repository'
import { ConfigRepoConnectionsService } from './services/config-repo-connections.service'
import { ConfigRepoGit } from './services/config-repo-git'
import {
    ConfigRepoGitFactory,
    ConfigRepoGitResolver,
} from './services/config-repo-git-resolver'
import { ConfigRepoService } from './services/config-repo.service'

/**
 * The git-backed configuration repository (FEAT-160).
 *
 * It is a PROJECT-domain module because a config commit writes projects,
 * environments, services and dependency edges — the entities `svc-project`
 * owns. `ProjectDomainModule` supplies `ProjectDb` and the database port; the
 * git path and the trust policy come from the environment, so the repository
 * location is deployment configuration, not code.
 */
export class ConfigRepoModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            EnvModule,
            ProjectDomainModule,
            ConfigHistoryModule,
            ActivityDomainModule,
        ],
        controllers: [ConfigRepoController],
        providers: [
            effectHostProvider(),
            {
                provide: ConfigRepoGit,
                useFactory: (env: EnvService) =>
                    new ConfigRepoGit.live(
                        env.get('CONFIG_REPO_PATH'),
                        env.get('CONFIG_REPO_REMOTE_URL') ?? null,
                        env.get('CONFIG_REPO_BRANCH')
                    ),
                inject: [EnvService],
            },
            {
                provide: ConfigRepoGitFactory,
                useValue: new ConfigRepoGitFactory.live(),
            },
            {
                provide: ConfigRepoConnectionStore,
                useValue: ConfigRepoConnectionStore.live,
            },
            {
                provide: ConfigRepoGitResolver,
                useFactory: (
                    env: EnvService,
                    store: InstanceType<typeof ConfigRepoConnectionStore.live>,
                    database: DatabaseShape,
                    factory: InstanceType<typeof ConfigRepoGitFactory.live>
                ) =>
                    new ConfigRepoGitResolver.live(
                        env,
                        store,
                        database,
                        factory
                    ),
                inject: [
                    EnvService,
                    ConfigRepoConnectionStore,
                    DatabasePort,
                    ConfigRepoGitFactory,
                ],
            },
            { provide: ConfigRepoStore, useValue: ConfigRepoStore.live },
            {
                provide: ConfigRepoConnectionsService,
                useValue: ConfigRepoConnectionsService.live,
            },
            { provide: ConfigRepoService, useValue: ConfigRepoService.live },
        ],
        exports: [
            ConfigRepoStore,
            ConfigRepoService,
            ConfigRepoConnectionsService,
            ConfigRepoConnectionStore,
        ],
    },
    DatabasePort
) {}
