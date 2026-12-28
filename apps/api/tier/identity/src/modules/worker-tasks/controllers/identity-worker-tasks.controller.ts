import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityWorkerTasksContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import {
    NotificationDigest,
    NotificationEscalation,
} from '@deployer/shared/core/modules/notifications/index'

import { ReportScheduler } from '@identity/modules/analytics/services/report-scheduler.service'
import { AuthAuditRetentionScheduler } from '@identity/modules/audit/audit-retention-scheduler.service'
import { EmailOutboxService } from '@identity/modules/role/invitations/email/email-outbox.service'

/**
 * Purpose workers delegate identity-owned scheduled tasks to identity through a
 * signed system-actor request. The owner services keep the task semantics; this
 * surface only lets the worker run one named task per tick.
 */
const DELEGATED_REASON =
    'purpose workers delegate identity tasks to identity through a signed system-actor request; identity owns the email outbox, notification digest/escalation, report delivery and auth-audit retention state and applies each task once'

/**
 * Internal worker task surface.
 *
 * Not part of `identityContract`: every procedure requires a signed system-actor
 * claim, so publishing it on the public router would advertise an endpoint no
 * session can reach.
 */
@Controller()
export class IdentityWorkerTasksController {
    @Implement(identityWorkerTasksContract.run)
    run() {
        return procedure(identityWorkerTasksContract.run)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                switch (input.task) {
                    case 'email-outbox-flush': {
                        const outbox = yield* EmailOutboxService
                        return { result: yield* outbox.flush(50) }
                    }
                    case 'notifications-digest': {
                        const digest = yield* NotificationDigest
                        yield* digest.flushDue()
                        return { result: null }
                    }
                    case 'notifications-escalation': {
                        const escalation = yield* NotificationEscalation
                        yield* escalation.reconcile()
                        return { result: null }
                    }
                    case 'analytics-reports-run': {
                        const scheduler = yield* ReportScheduler
                        return { result: yield* scheduler.runDue() }
                    }
                    case 'auth-audit-retention-run': {
                        const scheduler = yield* AuthAuditRetentionScheduler
                        yield* scheduler.enforceOnce()
                        return { result: null }
                    }
                }
            })
    }
}
