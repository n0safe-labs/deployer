import {
    createModuleContext,
    effectHostProvider,
    ProjectScope,
} from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { ProjectScopeLive } from '@project/core/access/scope-resolvers'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { ComposeReviewController } from './controllers/compose-review.controller'
import { ServiceComposeReviewRepository } from './repositories/service-compose-review.repository'
import { ComposeReviewService } from './services/compose-review.service'

/**
 * The server-side compose review gate (the `service_compose_reviews` rows).
 *
 * A child of the config-repo domain: the same files the config repo writes are
 * the ones a reviewer accepts here. The runtime queue worker reads the row and
 * refuses a deployment before any build, which is the enforcement point.
 *
 * `DatabasePort` is the module's extra Effect context (the repository and
 * service yield it); `effectHostProvider()` is what lets the controller hand
 * its `.effect()` body the module's services.
 */
export class ComposeReviewModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [ComposeReviewController],
        providers: [
            effectHostProvider(),
            {
                provide: ProjectScope,
                useFactory: (database: DatabaseShape) =>
                    new ProjectScopeLive(database),
                inject: [DatabasePort],
            },
            {
                provide: ServiceComposeReviewRepository,
                useValue: ServiceComposeReviewRepository.live,
            },
            {
                provide: ComposeReviewService,
                useValue: ComposeReviewService.live,
            },
        ],
        exports: [ComposeReviewService, ServiceComposeReviewRepository],
    },
    DatabasePort
) {}
