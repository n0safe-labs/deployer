import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { ActivityDomainModule } from '@/modules/activity/activity.module'
import { ConfigHistoryModule } from '@/modules/config-history/config-history.module'
import { ProjectDomainModule } from '@/modules/project/project.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ConfigRepoController } from './controllers/config-repo.controller'
import { ConfigRepoStore } from './repositories/config-revision.repository'
import { ConfigRepoGit } from './services/config-repo-git'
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
            { provide: ConfigRepoStore, useValue: ConfigRepoStore.live },
            { provide: ConfigRepoService, useValue: ConfigRepoService.live },
        ],
        exports: [ConfigRepoStore, ConfigRepoService],
    },
    DatabasePort
) {}
