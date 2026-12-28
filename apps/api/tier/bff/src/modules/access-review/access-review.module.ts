import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { AccessReviewController } from './controllers/access-review.controller'
import { AccessReviewRepository } from './repositories/access-review.repository'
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
        controllers: [AccessReviewController],
        providers: [
            {
                provide: AccessReviewRepository,
                useClass: AccessReviewRepository.live,
            },
            {
                provide: AccessReviewService,
                useClass: AccessReviewService.live,
            },
        ],
    },
    AccessReviewRepository,
    AccessReviewService,
    ServiceClients,
    PlatformSecret,
    IdentityReadsPort,
    PlatformAuditRepository,
    PlatformAuditService
) {}
