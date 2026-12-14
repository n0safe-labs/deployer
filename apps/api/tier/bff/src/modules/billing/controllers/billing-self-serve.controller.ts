import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { billingContract } from '@deployer/bff-contracts/modules/billing'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { platformAuditActor } from '../../platform-audit/platform-audit.actor'
import { BillingSelfServeService } from '../services/billing-self-serve.service'

const BILLING_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the billing module owns these rows; identity decides platform roles and the BFF enforces the tenant'

/**
 * Billing self-serve (`D07`): plan/seat preview and apply, the applied-change
 * history, the stored invoice PDF (and its artifact metadata) and the
 * usage-to-invoice reconciliation.
 *
 * Every procedure carries the billing module's standard gate — session auth,
 * a platform billing role and exactly one access declaration — so a PDF or
 * reconciliation for a foreign invoice id reads as not-found behind the same
 * permission check as the invoice itself. The apply procedure passes the
 * session actor to the service so the change is written to the platform
 * audit trail as the person who confirmed it.
 */
@Controller()
export class BillingSelfServeController {
    @Implement(billingContract.plans.previewChange)
    previewChange() {
        return procedure(billingContract.plans.previewChange)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingSelfServeService
                return yield* billing.previewPlanChange(input.query)
            })
    }

    @Implement(billingContract.plans.applyChange)
    applyChange() {
        return procedure(billingContract.plans.applyChange)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const billing = yield* BillingSelfServeService
                return yield* billing.applyPlanChange(
                    platformAuditActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(billingContract.plans.changeHistory)
    changeHistory() {
        return procedure(billingContract.plans.changeHistory)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingSelfServeService
                return yield* billing.listPlanChanges(input.query)
            })
    }

    @Implement(billingContract.invoices.pdf)
    invoicePdf() {
        return procedure(billingContract.invoices.pdf)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingSelfServeService
                return yield* billing.invoicePdf(input.id)
            })
    }

    @Implement(billingContract.invoices.pdfArtifact)
    invoicePdfArtifact() {
        return procedure(billingContract.invoices.pdfArtifact)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingSelfServeService
                return yield* billing.invoiceArtifact(input.query.id)
            })
    }

    @Implement(billingContract.invoices.reconciliation)
    invoiceReconciliation() {
        return procedure(billingContract.invoices.reconciliation)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingSelfServeService
                return yield* billing.reconcile(input.query.id)
            })
    }
}
