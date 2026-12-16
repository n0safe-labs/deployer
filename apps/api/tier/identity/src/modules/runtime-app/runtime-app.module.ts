import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { IdentityRuntimeAppController } from './runtime-app.controller'
import { IdentityRuntimeAppRepository } from './runtime-app.repository'
import { IdentityRuntimeAppService } from './runtime-app.service'

export class IdentityRuntimeAppRouteModule extends createModuleContext({
    imports: [DatabaseModule],
    controllers: [IdentityRuntimeAppController],
    providers: [
        {
            provide: IdentityRuntimeAppRepository,
            inject: [GlobalDatabaseService],
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new IdentityRuntimeAppRepository.live(database),
        },
        {
            provide: IdentityRuntimeAppService,
            useClass: IdentityRuntimeAppService.live,
        },
    ],
    exports: [IdentityRuntimeAppService],
}) {}
