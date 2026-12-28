import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AccessReviewInternalController } from './controllers/access-review-internal.controller'
import { AccessReviewRepository } from './repositories/access-review.repository'

/** Identity owns the access-review campaign, item and event rows; the BFF composes the screen. */
export class AccessReviewDomainModule extends createModuleContext(
    {
        controllers: [AccessReviewInternalController],
        providers: [
            {
                provide: AccessReviewRepository,
                useClass: AccessReviewRepository.live,
            },
        ],
    },
    DatabasePort
) {}
