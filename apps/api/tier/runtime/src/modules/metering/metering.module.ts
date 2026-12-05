import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'

import { MeteringController } from './controllers/metering.controller'
import { MeteringRepositoryPort } from './metering.ports'
import { MeteringRepository } from './repositories/metering.repository'
import { MeteringCollector } from './services/metering-collector.service'
import { MeteringReadService } from './services/metering-read.service'
import { MeteringRollupService } from './services/metering-rollup.service'

/**
 * Resource metering: sample the engine, roll samples up, and serve the read.
 *
 * Two lifecycles: the collector writes samples on its interval, the rollup
 * service rebuilds buckets and applies retention. Both are idempotent, so a
 * restart is a normal event rather than a data-loss event.
 */
export class MeteringModule extends createModuleContext({
    imports: [DatabaseModule, CoreDockerModule],
    controllers: [MeteringController],
    providers: [
        {
            provide: MeteringRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new MeteringRepository(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: MeteringRepositoryPort,
            useExisting: MeteringRepository,
        },
        {
            provide: MeteringCollector,
            useClass: MeteringCollector.live,
        },
        serviceLifecycle(MeteringCollector),
        {
            provide: MeteringRollupService,
            useClass: MeteringRollupService.live,
        },
        serviceLifecycle(MeteringRollupService),
        {
            provide: MeteringReadService,
            useClass: MeteringReadService.live,
        },
    ],
    exports: [MeteringRepositoryPort, MeteringReadService],
}) {}
