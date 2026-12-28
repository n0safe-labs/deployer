import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { InvoiceRepository } from '../repositories/invoice.repository'

const DELEGATED_REASON =
    'identity owns billing_invoice, billing_invoice_line, billing_invoice_event and billing_dunning_attempt; the BFF verified its caller and delegates these invoice reads and writes'

@Controller()
export class BillingInvoiceInternalController {
    @Implement(identityInternalContract.listBillingInvoices)
    listBillingInvoices() {
        return procedure(identityInternalContract.listBillingInvoices)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return yield* repository.listInvoices(input.organizationId, {
                    ...(input.filter.status === null
                        ? {}
                        : { status: input.filter.status }),
                    offset: input.filter.offset,
                    limit: input.filter.limit,
                })
            })
    }

    @Implement(identityInternalContract.findBillingInvoice)
    findBillingInvoice() {
        return procedure(identityInternalContract.findBillingInvoice)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return yield* repository.findInvoice(
                    input.id,
                    input.organizationId
                )
            })
    }

    @Implement(identityInternalContract.findLiveBillingInvoiceForPeriod)
    findLiveBillingInvoiceForPeriod() {
        return procedure(
            identityInternalContract.findLiveBillingInvoiceForPeriod
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return yield* repository.findLiveInvoiceForPeriod(
                    input.organizationId,
                    {
                        billingAccountId: input.billingAccountId,
                        periodStart: input.periodStart,
                        periodEnd: input.periodEnd,
                    }
                )
            })
    }

    @Implement(identityInternalContract.findBillingInvoiceByProviderId)
    findBillingInvoiceByProviderId() {
        return procedure(
            identityInternalContract.findBillingInvoiceByProviderId
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return yield* repository.findInvoiceByProviderId(
                    input.providerInvoiceId
                )
            })
    }

    @Implement(identityInternalContract.insertBillingInvoiceWithLines)
    insertBillingInvoiceWithLines() {
        return procedure(identityInternalContract.insertBillingInvoiceWithLines)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return yield* repository.insertInvoiceWithLines(
                    input.invoice,
                    input.lines,
                    input.actor,
                    input.reason
                )
            })
    }

    @Implement(identityInternalContract.updateBillingInvoice)
    updateBillingInvoice() {
        return procedure(identityInternalContract.updateBillingInvoice)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return yield* repository.updateInvoice(input.id, input.patch)
            })
    }

    @Implement(identityInternalContract.listBillingInvoiceLines)
    listBillingInvoiceLines() {
        return procedure(identityInternalContract.listBillingInvoiceLines)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return {
                    lines: yield* repository.listLines(input.invoiceId),
                }
            })
    }

    @Implement(identityInternalContract.listBillingInvoiceEvents)
    listBillingInvoiceEvents() {
        return procedure(identityInternalContract.listBillingInvoiceEvents)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return {
                    events: yield* repository.listEvents(input.invoiceId),
                }
            })
    }

    @Implement(identityInternalContract.insertBillingInvoiceEvent)
    insertBillingInvoiceEvent() {
        return procedure(identityInternalContract.insertBillingInvoiceEvent)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                yield* repository.insertEvent(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.listBillingDunning)
    listBillingDunning() {
        return procedure(identityInternalContract.listBillingDunning)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return {
                    attempts: yield* repository.listDunning(input.invoiceId),
                }
            })
    }

    @Implement(identityInternalContract.nextBillingDunningAttemptNumber)
    nextBillingDunningAttemptNumber() {
        return procedure(
            identityInternalContract.nextBillingDunningAttemptNumber
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return {
                    attemptNumber: yield* repository.nextDunningAttemptNumber(
                        input.invoiceId
                    ),
                }
            })
    }

    @Implement(identityInternalContract.insertBillingDunning)
    insertBillingDunning() {
        return procedure(identityInternalContract.insertBillingDunning)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                return yield* repository.insertDunning(input)
            })
    }

    @Implement(identityInternalContract.updateBillingDunning)
    updateBillingDunning() {
        return procedure(identityInternalContract.updateBillingDunning)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InvoiceRepository
                yield* repository.updateDunning(
                    input.invoiceId,
                    input.fromStatuses,
                    input.patch
                )
                return { ok: true as const }
            })
    }
}
