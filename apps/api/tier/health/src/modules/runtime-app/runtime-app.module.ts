import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { HealthRuntimeAppController } from './runtime-app.controller'
import { HealthRuntimeAppRepository } from './runtime-app.repository'
import { HealthRuntimeAppService } from './runtime-app.service'

export class HealthRuntimeAppRouteModule extends createModuleContext({
    imports: [DatabaseModule],
    controllers: [HealthRuntimeAppController],
    providers: [
        {
            provide: HealthRuntimeAppRepository,
            inject: [GlobalDatabaseService],
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new HealthRuntimeAppRepository.live(database),
        },
        {
            provide: HealthRuntimeAppService,
            useFactory: () => new HealthRuntimeAppService.live(),
        },
    ],
    exports: [HealthRuntimeAppService],
}) {}
