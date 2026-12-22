import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { TrafficShadowController } from './traffic-shadow.controller'
import { TrafficShadowObservationSource } from './traffic-shadow.observation-source'
import { TrafficShadowRepository } from './traffic-shadow.repository'
import { TrafficShadowService } from './traffic-shadow.service'
import { TrafficShadowTargetResolver } from './traffic-shadow.target-resolver'

/**
 * Traffic shadowing feature module: persisted policy/state, candidate target
 * resolution (Docker/URL), descriptor generation and the observation source.
 */
export class TrafficShadowModule extends createModuleContext({
    imports: [DatabaseModule, ProjectCoreModule, CoreDockerModule],
    controllers: [TrafficShadowController],
    providers: [
        {
            provide: TrafficShadowRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new TrafficShadowRepository.live(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: TrafficShadowTargetResolver,
            useClass: TrafficShadowTargetResolver.live,
        },
        {
            provide: TrafficShadowObservationSource,
            useClass: TrafficShadowObservationSource.live,
        },
        {
            provide: TrafficShadowService,
            useClass: TrafficShadowService.live,
        },
    ],
    exports: [
        TrafficShadowService,
        TrafficShadowRepository,
        TrafficShadowTargetResolver,
        TrafficShadowObservationSource,
    ],
}) {}
