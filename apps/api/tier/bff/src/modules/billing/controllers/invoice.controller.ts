import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { billingContract } from '@deployer/bff-contracts/modules/billing'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { InvoiceService } from '../services/invoice/invoice.service'

const BILLING_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the billing module owns these rows; identity decides platform roles and the BFF enforces the tenant'

/**
 * Invoices: the period preview, the draft/issue lifecycle, payment evidence,
 * void/uncollectible, dunning retry and the CSV export.
 *
 * A foreign invoice id reads as not-found; every mutation re-loads the invoice
 * through the tenant-scoped repository before writing, so the state machine is
 * the second gate behind the id check.
 */
@Controller()
export class InvoiceController {
    @Implement(billingContract.invoices.list)
    list() {
        return procedure(billingContract.invoices.list)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.list(input.query)
            })
    }

    @Implement(billingContract.invoices.get)
    get() {
        return procedure(billingContract.invoices.get)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.get(input.query.id)
            })
    }

    @Implement(billingContract.invoices.preview)
    preview() {
        return procedure(billingContract.invoices.preview)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.preview(input.query)
            })
    }

    @Implement(billingContract.invoices.createDraft)
    createDraft() {
        return procedure(billingContract.invoices.createDraft)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.createDraft(input)
            })
    }

    @Implement(billingContract.invoices.issue)
    issue() {
        return procedure(billingContract.invoices.issue)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.issue(input.id)
            })
    }

    @Implement(billingContract.invoices.markPaid)
    markPaid() {
        return procedure(billingContract.invoices.markPaid)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.markPaid(input)
            })
    }

    @Implement(billingContract.invoices.void)
    voidInvoice() {
        return procedure(billingContract.invoices.void)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.voidInvoice(input)
            })
    }

    @Implement(billingContract.invoices.markUncollectible)
    markUncollectible() {
        return procedure(billingContract.invoices.markUncollectible)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.markUncollectible(input)
            })
    }

    @Implement(billingContract.invoices.retry)
    retry() {
        return procedure(billingContract.invoices.retry)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.retry(input.id)
            })
    }

    @Implement(billingContract.invoices.exportCsv)
    exportCsv() {
        return procedure(billingContract.invoices.exportCsv)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const invoices = yield* InvoiceService
                return yield* invoices.exportCsv(input.id)
            })
    }
}
