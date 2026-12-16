import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { FleetRuntimeAppController } from './runtime-app.controller'
import { FleetRuntimeAppRepository } from './runtime-app.repository'
import { FleetRuntimeAppService } from './runtime-app.service'

export class FleetRuntimeAppRouteModule extends createModuleContext({
    imports: [DatabaseModule],
    controllers: [FleetRuntimeAppController],
    providers: [
        {
            provide: FleetRuntimeAppRepository,
            inject: [GlobalDatabaseService],
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new FleetRuntimeAppRepository.live(database),
        },
        {
            provide: FleetRuntimeAppService,
            useClass: FleetRuntimeAppService.live,
        },
    ],
    exports: [FleetRuntimeAppService],
}) {}
