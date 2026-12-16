import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { ProjectRuntimeAppController } from './runtime-app.controller'
import { ProjectRuntimeAppRepository } from './runtime-app.repository'
import { ProjectRuntimeAppService } from './runtime-app.service'

export class ProjectRuntimeAppRouteModule extends createModuleContext({
    imports: [DatabaseModule],
    controllers: [ProjectRuntimeAppController],
    providers: [
        {
            provide: ProjectRuntimeAppRepository,
            inject: [GlobalDatabaseService],
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new ProjectRuntimeAppRepository.live(database),
        },
        {
            provide: ProjectRuntimeAppService,
            useClass: ProjectRuntimeAppService.live,
        },
    ],
    exports: [ProjectRuntimeAppService],
}) {}
