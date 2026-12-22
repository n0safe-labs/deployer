import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { AccessReviewMailPort } from './access-review.ports'
import { AccessReviewExtController } from './controllers/access-review-ext.controller'
import { AccessReviewController } from './controllers/access-review.controller'
import { AccessReviewExtensionRepository } from './repositories/access-review-extension.repository'
import { AccessReviewMailRepository } from './repositories/access-review-mail.repository'
import { AccessReviewRepository } from './repositories/access-review.repository'
import { AccessReviewExtensionService } from './services/access-review-extension.service'
import { AccessReviewReminderScheduler } from './services/access-review-reminder.scheduler'
import { AccessReviewService } from './services/access-review.service'

/**
 * Access review: campaigns over the tenant's real grants, the decisions, and the apply step.
 *
 * ── WHY THIS MODULE OWNS ITS TABLES ─────────────────────────────────────────
 * The campaign, item and event rows are the edge's evidence of a screen action. No service owns
 * "what a reviewer decided"; the underlying grants stay identity's, and this module only reads
 * them through the identity client and asks identity to revoke them.
 *
 * ── WHY THE AUDIT MODULE IS IMPORTED ────────────────────────────────────────
 * Completion writes one `access-review.completed` row through `PlatformAuditService`. That module
 * exports the recorder, so importing it (rather than re-implementing the hash chain) keeps the
 * evidence in the same trail as every other privileged change.
 *
 * ── WHY THE CLIENT PORT IS DECLARED BOTH IN NEST AND IN THE CONTEXT ─────────
 * `IdentityReadsPort` is provided globally by `ServiceClientModule`; the tag still has to appear
 * in this module's Effect context so the controller's `.effect()` handlers can `yield*` it.
 */
export class AccessReviewModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [AccessReviewController, AccessReviewExtController],
        providers: [
            {
                provide: AccessReviewRepository,
                useClass: AccessReviewRepository.live,
            },
            {
                provide: AccessReviewMailPort,
                useClass: AccessReviewMailRepository.live,
            },
            {
                provide: AccessReviewExtensionRepository,
                useClass: AccessReviewExtensionRepository.live,
            },
            {
                provide: AccessReviewService,
                useClass: AccessReviewService.live,
            },
            {
                provide: AccessReviewExtensionService,
                useClass: AccessReviewExtensionService.live,
            },
            {
                provide: AccessReviewReminderScheduler,
                useClass: AccessReviewReminderScheduler.live,
            },
            serviceLifecycle(AccessReviewReminderScheduler),
        ],
    },
    AccessReviewRepository,
    AccessReviewMailPort,
    AccessReviewExtensionRepository,
    AccessReviewService,
    AccessReviewExtensionService,
    DatabasePort,
    IdentityReadsPort,
    PlatformAuditRepository,
    PlatformAuditService
) {}
