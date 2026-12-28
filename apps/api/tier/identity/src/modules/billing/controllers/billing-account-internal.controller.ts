import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BillingAccountRepository } from '../repositories/billing-account.repository'

const DELEGATED_REASON =
    'identity owns billing_account, billing_payment_method, billing_subscription, billing_checkout_session and billing_webhook_event; the BFF verified its caller and delegates these billing-account reads and writes'

@Controller()
export class BillingAccountInternalController {
    @Implement(identityInternalContract.findBillingAccount)
    findBillingAccount() {
        return procedure(identityInternalContract.findBillingAccount)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findAccount(input.organizationId)
            })
    }

    @Implement(identityInternalContract.findBillingAccountById)
    findBillingAccountById() {
        return procedure(identityInternalContract.findBillingAccountById)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findAccountById(input.id)
            })
    }

    @Implement(identityInternalContract.findBillingAccountByProviderCustomerId)
    findBillingAccountByProviderCustomerId() {
        return procedure(
            identityInternalContract.findBillingAccountByProviderCustomerId
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findAccountByProviderCustomerId(
                    input.provider,
                    input.customerId
                )
            })
    }

    @Implement(identityInternalContract.insertBillingAccount)
    insertBillingAccount() {
        return procedure(identityInternalContract.insertBillingAccount)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.insertAccount(
                    input.organizationId,
                    input.input
                )
            })
    }

    @Implement(identityInternalContract.updateBillingAccount)
    updateBillingAccount() {
        return procedure(identityInternalContract.updateBillingAccount)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.updateAccount(
                    input.id,
                    input.organizationId,
                    input.patch
                )
            })
    }

    @Implement(identityInternalContract.updateBillingAccountById)
    updateBillingAccountById() {
        return procedure(identityInternalContract.updateBillingAccountById)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.updateAccountById(
                    input.id,
                    input.patch
                )
            })
    }

    @Implement(identityInternalContract.listBillingPaymentMethods)
    listBillingPaymentMethods() {
        return procedure(identityInternalContract.listBillingPaymentMethods)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return {
                    methods: [
                        ...(yield* repository.listPaymentMethods(
                            input.billingAccountId
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.findBillingPaymentMethodByProviderRef)
    findBillingPaymentMethodByProviderRef() {
        return procedure(
            identityInternalContract.findBillingPaymentMethodByProviderRef
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findPaymentMethodByProviderRef(
                    input.provider,
                    input.providerPaymentMethodId
                )
            })
    }

    @Implement(identityInternalContract.insertBillingPaymentMethod)
    insertBillingPaymentMethod() {
        return procedure(identityInternalContract.insertBillingPaymentMethod)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.insertPaymentMethod(input)
            })
    }

    @Implement(identityInternalContract.updateBillingPaymentMethod)
    updateBillingPaymentMethod() {
        return procedure(identityInternalContract.updateBillingPaymentMethod)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.updatePaymentMethod(
                    input.id,
                    input.patch
                )
            })
    }

    @Implement(identityInternalContract.deleteBillingPaymentMethodByProviderRef)
    deleteBillingPaymentMethodByProviderRef() {
        return procedure(
            identityInternalContract.deleteBillingPaymentMethodByProviderRef
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return {
                    deleted: yield* repository.deletePaymentMethodByProviderRef(
                        input.provider,
                        input.providerPaymentMethodId
                    ),
                }
            })
    }

    @Implement(identityInternalContract.findCurrentBillingSubscription)
    findCurrentBillingSubscription() {
        return procedure(
            identityInternalContract.findCurrentBillingSubscription
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findCurrentSubscription(
                    input.organizationId
                )
            })
    }

    @Implement(identityInternalContract.findLatestBillingSubscription)
    findLatestBillingSubscription() {
        return procedure(identityInternalContract.findLatestBillingSubscription)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findLatestSubscription(
                    input.organizationId
                )
            })
    }

    @Implement(identityInternalContract.findBillingSubscriptionForAccount)
    findBillingSubscriptionForAccount() {
        return procedure(
            identityInternalContract.findBillingSubscriptionForAccount
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findCurrentSubscriptionForAccount(
                    input.billingAccountId
                )
            })
    }

    @Implement(identityInternalContract.findBillingSubscriptionByProviderId)
    findBillingSubscriptionByProviderId() {
        return procedure(
            identityInternalContract.findBillingSubscriptionByProviderId
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findSubscriptionByProviderId(
                    input.provider,
                    input.providerSubscriptionId
                )
            })
    }

    @Implement(identityInternalContract.insertBillingSubscription)
    insertBillingSubscription() {
        return procedure(identityInternalContract.insertBillingSubscription)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.insertSubscription(input)
            })
    }

    @Implement(identityInternalContract.updateBillingSubscription)
    updateBillingSubscription() {
        return procedure(identityInternalContract.updateBillingSubscription)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.updateSubscription(
                    input.id,
                    input.patch
                )
            })
    }

    @Implement(identityInternalContract.findBillingCheckoutById)
    findBillingCheckoutById() {
        return procedure(identityInternalContract.findBillingCheckoutById)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findCheckoutById(
                    input.id,
                    input.organizationId
                )
            })
    }

    @Implement(identityInternalContract.findBillingCheckoutByIdempotencyKey)
    findBillingCheckoutByIdempotencyKey() {
        return procedure(
            identityInternalContract.findBillingCheckoutByIdempotencyKey
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findCheckoutByIdempotencyKey(
                    input.idempotencyKey,
                    input.organizationId
                )
            })
    }

    @Implement(identityInternalContract.findBillingCheckoutByProviderSessionId)
    findBillingCheckoutByProviderSessionId() {
        return procedure(
            identityInternalContract.findBillingCheckoutByProviderSessionId
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findCheckoutByProviderSessionId(
                    input.provider,
                    input.providerSessionId
                )
            })
    }

    @Implement(identityInternalContract.insertBillingCheckout)
    insertBillingCheckout() {
        return procedure(identityInternalContract.insertBillingCheckout)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.insertCheckout(
                    input.organizationId,
                    input.input
                )
            })
    }

    @Implement(identityInternalContract.updateBillingCheckout)
    updateBillingCheckout() {
        return procedure(identityInternalContract.updateBillingCheckout)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.updateCheckout(input.id, input.patch)
            })
    }

    @Implement(identityInternalContract.insertBillingWebhookEvent)
    insertBillingWebhookEvent() {
        return procedure(identityInternalContract.insertBillingWebhookEvent)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.insertWebhookEvent(input)
            })
    }

    @Implement(identityInternalContract.findBillingWebhookEvent)
    findBillingWebhookEvent() {
        return procedure(identityInternalContract.findBillingWebhookEvent)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                return yield* repository.findWebhookEvent(
                    input.provider,
                    input.providerEventId
                )
            })
    }

    @Implement(identityInternalContract.markBillingWebhookEvent)
    markBillingWebhookEvent() {
        return procedure(identityInternalContract.markBillingWebhookEvent)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* BillingAccountRepository
                yield* repository.markWebhookEvent(
                    input.id,
                    input.status,
                    input.error
                )
                return { ok: true as const }
            })
    }
}
