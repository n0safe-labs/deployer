import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { billingContract } from '@deployer/bff-contracts/modules/billing'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BillingAccountService } from '../services/billing-account/billing-account.service'

const BILLING_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the billing module owns these rows; identity decides platform roles and the BFF enforces the tenant'

/**
 * The tenant's commercial account: one account per organization, its payment
 * methods, the current subscription and the checkout hand-off.
 *
 * The account is resolved from the session's organization, never from an id in
 * the body, so a caller cannot address another tenant's account.
 */
@Controller()
export class BillingAccountController {
    @Implement(billingContract.accounts.get)
    accountGet() {
        return procedure(billingContract.accounts.get)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const billing = yield* BillingAccountService
                return yield* billing.account()
            })
    }

    @Implement(billingContract.accounts.create)
    accountCreate() {
        return procedure(billingContract.accounts.create)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingAccountService
                return yield* billing.createAccount(input)
            })
    }

    @Implement(billingContract.accounts.update)
    accountUpdate() {
        return procedure(billingContract.accounts.update)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingAccountService
                return yield* billing.updateAccount(input)
            })
    }

    @Implement(billingContract.accounts.paymentMethods)
    paymentMethods() {
        return procedure(billingContract.accounts.paymentMethods)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const billing = yield* BillingAccountService
                return yield* billing.paymentMethods()
            })
    }

    @Implement(billingContract.subscriptions.get)
    subscriptionGet() {
        return procedure(billingContract.subscriptions.get)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const billing = yield* BillingAccountService
                return yield* billing.subscription()
            })
    }

    @Implement(billingContract.subscriptions.changePlan)
    changePlan() {
        return procedure(billingContract.subscriptions.changePlan)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingAccountService
                return yield* billing.changePlan(input)
            })
    }

    @Implement(billingContract.subscriptions.cancel)
    cancelSubscription() {
        return procedure(billingContract.subscriptions.cancel)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingAccountService
                return yield* billing.cancelSubscription(input)
            })
    }

    @Implement(billingContract.subscriptions.resume)
    resumeSubscription() {
        return procedure(billingContract.subscriptions.resume)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const billing = yield* BillingAccountService
                return yield* billing.resumeSubscription()
            })
    }

    @Implement(billingContract.checkout.create)
    checkoutCreate() {
        return procedure(billingContract.checkout.create)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingAccountService
                return yield* billing.createCheckout(input)
            })
    }

    @Implement(billingContract.checkout.get)
    checkoutGet() {
        return procedure(billingContract.checkout.get)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* BillingAccountService
                return yield* billing.checkoutSession(input.query.id)
            })
    }
}
