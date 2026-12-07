import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { DatabasePort } from '@project/core/database/database.port'

import { GroupController } from './controllers/group.controller'
import { GroupDependenciesRepository } from './repositories/group-dependencies.repository'
import { GroupStore } from './repositories/group.repository'
import { GroupDependenciesService } from './services/group-dependencies.service'
import { GroupSettingsService } from './services/group-settings.service'

/** The tree of groups: rows owned by the project service, beside the projects and services they link. */
export class GroupDomainModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [GroupController],
        providers: [
            effectHostProvider(),
            { provide: GroupStore, useValue: GroupStore.live },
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
    },
    DatabasePort,
    GroupStore
) {}
