import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { GroupController } from './controllers/group.controller'
import { GroupAccessRepository } from './repositories/group-access.repository'
import { GroupDependenciesRepository } from './repositories/group-dependencies.repository'
import { GroupStore } from './repositories/group.repository'
import { GroupDependenciesService } from './services/group-dependencies.service'
import { GroupSettingsService } from './services/group-settings/group-settings.service'

/**
 * The tree of groups: rows owned by the project service, beside the projects and services they link.
 *
 * The grant service and its controller live in `ProjectDomainModule`, which owns the event bus the
 * write path audits through. This module keeps the repository and exports it, so that edge stays
 * one-directional: the group module never imports the project module.
 */
export class GroupDomainModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [GroupController],
        providers: [
            effectHostProvider(),
            { provide: GroupStore, useValue: GroupStore.live },
            {
                provide: GroupAccessRepository,
                useClass: GroupAccessRepository.live,
            },
            {
                provide: GroupDependenciesRepository,
                useClass: GroupDependenciesRepository.live,
            },
            {
                provide: GroupDependenciesService,
                useClass: GroupDependenciesService.live,
            },
            {
                provide: GroupSettingsService,
                useClass: GroupSettingsService.live,
            },
        ],
        exports: [GroupAccessRepository],
    },
    DatabasePort,
    GroupStore
) {}
