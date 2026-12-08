import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'

import { RequestsController } from './controllers/requests.controller'
import { RequestsRepository } from './repositories/requests.repository'
import { RequestsRepositoryPort } from './requests.ports'
import { RequestsCollector } from './services/requests-collector.service'
import { RequestsReadService } from './services/requests-read.service'
import { TraefikAccessLogSource } from './traefik-access-log.source'

/**
 * Requests — Traefik access-log analytics for `/requests`.
 *
 * Runtime owns this module because the source is the ingress CONTAINER's Docker
 * stdout. Two lifecycles: the collector reads and prunes on its interval, the read
 * service answers the screen from the bounded store. The repository is a port so
 * the collector and read side are testable without a database.
 */
export class RequestsModule extends createModuleContext({
    imports: [DatabaseModule, CoreDockerModule],
    controllers: [RequestsController],
    providers: [
        {
            provide: RequestsRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RequestsRepository(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: RequestsRepositoryPort,
            useExisting: RequestsRepository,
        },
        {
            provide: TraefikAccessLogSource,
            useClass: TraefikAccessLogSource.live,
        },
        {
            provide: RequestsCollector,
            useClass: RequestsCollector.live,
        },
        serviceLifecycle(RequestsCollector),
        {
            provide: RequestsReadService,
            useClass: RequestsReadService.live,
        },
    ],
    exports: [RequestsReadService],
}) {}
