import { Context, Effect } from 'effect'

import type {
    BillingAccount,
    BillingAccountCreateInput,
    BillingAccountUpdateInput,
    BillingCheckoutCreateInput,
    BillingCheckoutSession,
    BillingPaymentMethod,
    BillingPaymentMethodList,
    BillingProvider,
    BillingSubscription,
    BillingSubscriptionCancelInput,
    BillingSubscriptionPlanInput,
    BillingSubscriptionStatus,
} from '@deployer/bff-contracts/modules/billing'
import { PROJECT_PLAN_CATALOG } from '@deployer/contracts-entities'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'

import {
    BillingConflictError,
    BillingDependencyMissingError,
    BillingNotFoundError,
    BillingProviderError,
    BillingValidationError,
} from '../../billing.errors'
import {
    ignored,
    processed,
    type BillingProviderEventResult,
} from '../../billing.events'
import {
    MANUAL_CHECKOUT_INSTRUCTIONS,
    toAccount,
    toCheckoutSession,
    toPaymentMethod,
    toSubscription,
} from '../../billing.mapper'
import {
    StripeProvider,
    type StripeEvent,
} from '../../providers/stripe.provider'
import {
    BillingAccountRepository,
    type SubscriptionPatch,
} from '../../repositories/billing-account.repository'
import { CostAllocationRepository } from '../../repositories/cost-allocation.repository'

import { InvoiceService } from '../invoice/invoice.service'

/**
 * The commercial account surface: account, payment methods, subscription,
 * checkout and the provider state transitions.
 *
 * ── WHY NOTHING HERE ACTIVATES A PLAN ───────────────────────────────────────
 * An `incomplete` subscription is the honest state between "the operator
 * picked a plan" and "the money arrived". A manual checkout records
 * instructions and takes no payment; a Stripe checkout hands the browser to
 * Stripe. Activation happens only when an invoice is actually marked paid
 * (offline evidence) or a verified provider event says a payment settled.
 * Treating a successful checkout redirect as payment would grant service for a
 * charge that may still fail.
 */

const SUBSCRIPTION_STATUSES: Readonly<
    Record<string, BillingSubscriptionStatus>
> = {
    incomplete: 'incomplete',
    incomplete_expired: 'canceled',
    trialing: 'trialing',
    active: 'active',
    past_due: 'past_due',
    unpaid: 'unpaid',
    paused: 'paused',
    canceled: 'canceled',
}

function isPlanId(planId: string): boolean {
    return PROJECT_PLAN_CATALOG.some((plan) => plan.id === planId)
}

function planNameOf(planId: string): string {
    return (
        PROJECT_PLAN_CATALOG.find((plan) => plan.id === planId)?.name ?? planId
    )
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Readonly<Record<string, unknown>>)
        : {}
}

function stringField(source: Readonly<Record<string, unknown>>, key: string) {
    const value = source[key]
    return typeof value === 'string' && value !== '' ? value : null
}

function numberField(source: Readonly<Record<string, unknown>>, key: string) {
    const value = source[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function booleanField(source: Readonly<Record<string, unknown>>, key: string) {
    const value = source[key]
    return typeof value === 'boolean' ? value : null
}

/** Stripe timestamps are unix seconds; an ISO string is tolerated for fixtures. */
function dateField(value: unknown): Date | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return new Date(value * 1000)
    }
    if (typeof value === 'string' && value !== '') {
        const parsed = new Date(value)
        return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    return null
}

function last4Of(value: string | null): string | null {
    return value !== null && /^[0-9]{4}$/.test(value) ? value : null
}

function expMonthOf(value: number | null): number | null {
    return value !== null &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= 12
        ? value
        : null
}

class BillingAccountServiceImpl {
    account(): Effect.Effect<
        BillingAccount | null,
        StorageFailure,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const row = yield* repository.findAccount()
            return row === null ? null : toAccount(row)
        })
    }

    createAccount(
        input: BillingAccountCreateInput
    ): Effect.Effect<
        BillingAccount,
        StorageFailure | BillingConflictError | BillingDependencyMissingError,
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | StripeProvider
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const stripe = yield* StripeProvider
            const existing = yield* repository.findAccount()
            if (existing !== null) {
                return yield* new BillingConflictError({
                    reason: 'This organization already has a billing account.',
                })
            }
            const provider: BillingProvider =
                input.provider ??
                (stripe.status().configured ? 'stripe' : 'manual')
            if (provider === 'stripe' && !stripe.status().configured) {
                return yield* new BillingDependencyMissingError({
                    dependency: 'STRIPE_SECRET_KEY',
                    reason: 'Stripe billing was requested, but STRIPE_SECRET_KEY is not set on this installation.',
                })
            }
            const row = yield* repository.insertAccount({
                displayName: input.displayName,
                billingEmail: input.billingEmail ?? null,
                currency: input.currency,
                provider,
                taxId: input.taxId ?? null,
                taxRateBps: input.taxRateBps ?? 0,
                taxExempt: input.taxExempt ?? false,
                address: input.address ?? {},
                metadata: {},
            })
            return toAccount(row)
        })
    }

    updateAccount(
        input: BillingAccountUpdateInput
    ): Effect.Effect<
        BillingAccount,
        StorageFailure | BillingNotFoundError,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const existing = yield* repository.findAccount()
            if (existing === null) {
                return yield* new BillingNotFoundError({
                    entity: 'account',
                    id: 'current',
                })
            }
            const row = yield* repository.updateAccount(existing.id, {
                ...(input.displayName === undefined
                    ? {}
                    : { displayName: input.displayName }),
                ...(input.billingEmail === undefined
                    ? {}
                    : { billingEmail: input.billingEmail }),
                ...(input.currency === undefined
                    ? {}
                    : { currency: input.currency }),
                ...(input.taxId === undefined ? {} : { taxId: input.taxId }),
                ...(input.taxRateBps === undefined
                    ? {}
                    : { taxRateBps: input.taxRateBps }),
                ...(input.taxExempt === undefined
                    ? {}
                    : { taxExempt: input.taxExempt }),
                ...(input.address === undefined
                    ? {}
                    : { address: input.address }),
                ...(input.metadata === undefined
                    ? {}
                    : { metadata: input.metadata }),
            })
            if (row === null) {
                return yield* new BillingNotFoundError({
                    entity: 'account',
                    id: existing.id,
                })
            }
            return toAccount(row)
        })
    }

    paymentMethods(): Effect.Effect<
        BillingPaymentMethodList,
        StorageFailure,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const account = yield* repository.findAccount()
            if (account === null) return { paymentMethods: [], total: 0 }
            const rows = yield* repository.listPaymentMethods(account.id)
            const methods: BillingPaymentMethod[] = rows.map(toPaymentMethod)
            return { paymentMethods: methods, total: methods.length }
        })
    }

    subscription(): Effect.Effect<
        BillingSubscription | null,
        StorageFailure,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const row = yield* repository.findCurrentSubscription()
            return row === null ? null : toSubscription(row)
        })
    }

    changePlan(
        input: BillingSubscriptionPlanInput
    ): Effect.Effect<
        BillingSubscription,
        | StorageFailure
        | BillingValidationError
        | BillingNotFoundError
        | BillingDependencyMissingError,
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | StripeProvider
    > {
        return Effect.gen(function* () {
            if (!isPlanId(input.planId)) {
                return yield* new BillingValidationError({
                    reason: `'${input.planId}' is not a sold plan.`,
                })
            }
            const repository = yield* BillingAccountRepository
            const stripe = yield* StripeProvider
            const account = yield* repository.findAccount()
            if (account === null) {
                return yield* new BillingNotFoundError({
                    entity: 'account',
                    id: 'current',
                })
            }
            if (account.provider === 'stripe' && !stripe.status().configured) {
                return yield* new BillingDependencyMissingError({
                    dependency: 'STRIPE_SECRET_KEY',
                    reason: 'This account is billed through Stripe, but STRIPE_SECRET_KEY is not set.',
                })
            }
            const current = yield* repository.findCurrentSubscription()
            if (account.provider === 'stripe') {
                // A live Stripe subscription is the provider's record; a plan
                // change is a pending checkout, not a local rewrite. Abandoning
                // the checkout must leave the active plan untouched.
                if (current !== null) return toSubscription(current)
                const inserted = yield* repository.insertSubscription({
                    organizationId: account.organizationId,
                    billingAccountId: account.id,
                    planId: input.planId,
                    status: 'incomplete',
                    provider: 'stripe',
                    providerSubscriptionId: null,
                    quantity: 1,
                    currentPeriodStart: null,
                    currentPeriodEnd: null,
                    cancelAtPeriodEnd: false,
                    canceledAt: null,
                    trialEndsAt: null,
                })
                return toSubscription(inserted)
            }
            if (current !== null) {
                const updated = yield* repository.updateSubscription(
                    current.id,
                    {
                        planId: input.planId,
                        status: 'incomplete',
                        cancelAtPeriodEnd: false,
                        canceledAt: null,
                    }
                )
                if (updated !== null) return toSubscription(updated)
            }
            const inserted = yield* repository.insertSubscription({
                organizationId: account.organizationId,
                billingAccountId: account.id,
                planId: input.planId,
                status: 'incomplete',
                provider: account.provider,
                providerSubscriptionId: null,
                quantity: 1,
                currentPeriodStart: null,
                currentPeriodEnd: null,
                cancelAtPeriodEnd: false,
                canceledAt: null,
                trialEndsAt: null,
            })
            return toSubscription(inserted)
        })
    }

    cancelSubscription(
        input: BillingSubscriptionCancelInput
    ): Effect.Effect<
        BillingSubscription,
        | StorageFailure
        | BillingNotFoundError
        | BillingConflictError
        | BillingDependencyMissingError
        | BillingProviderError,
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | StripeProvider
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const stripe = yield* StripeProvider
            const current = yield* repository.findCurrentSubscription()
            if (current === null) {
                return yield* new BillingNotFoundError({
                    entity: 'subscription',
                    id: 'current',
                })
            }
            if (input.atPeriodEnd) {
                const updated = yield* repository.updateSubscription(
                    current.id,
                    { cancelAtPeriodEnd: true }
                )
                if (updated === null) {
                    return yield* new BillingNotFoundError({
                        entity: 'subscription',
                        id: current.id,
                    })
                }
                return toSubscription(updated)
            }
            if (
                current.provider === 'stripe' &&
                current.providerSubscriptionId !== null
            ) {
                yield* stripe.cancelSubscription(current.providerSubscriptionId)
            }
            const updated = yield* repository.updateSubscription(current.id, {
                status: 'canceled',
                cancelAtPeriodEnd: false,
                canceledAt: new Date(),
            })
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'subscription',
                    id: current.id,
                })
            }
            return toSubscription(updated)
        })
    }

    resumeSubscription(): Effect.Effect<
        BillingSubscription,
        StorageFailure | BillingNotFoundError | BillingConflictError,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const current = yield* repository.findLatestSubscription()
            if (current === null) {
                return yield* new BillingNotFoundError({
                    entity: 'subscription',
                    id: 'current',
                })
            }
            if (current.status === 'canceled') {
                return yield* new BillingConflictError({
                    reason: 'A canceled subscription cannot be resumed; choose a plan to start a new one.',
                })
            }
            const updated = yield* repository.updateSubscription(current.id, {
                cancelAtPeriodEnd: false,
            })
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'subscription',
                    id: current.id,
                })
            }
            return toSubscription(updated)
        })
    }

    createCheckout(
        input: BillingCheckoutCreateInput
    ): Effect.Effect<
        BillingCheckoutSession,
        | StorageFailure
        | BillingValidationError
        | BillingNotFoundError
        | BillingDependencyMissingError
        | BillingProviderError,
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | CostAllocationRepository
        | StripeProvider
    > {
        return Effect.gen(function* () {
            if (!isPlanId(input.planId)) {
                return yield* new BillingValidationError({
                    reason: `'${input.planId}' is not a sold plan.`,
                })
            }
            const repository = yield* BillingAccountRepository
            const costs = yield* CostAllocationRepository
            const stripe = yield* StripeProvider
            const account = yield* repository.findAccount()
            if (account === null) {
                return yield* new BillingNotFoundError({
                    entity: 'account',
                    id: 'current',
                })
            }
            const existing = yield* repository.findCheckoutByIdempotencyKey(
                input.idempotencyKey
            )
            if (existing !== null) return toCheckoutSession(existing)

            const price = yield* costs.findPlanPrice(
                input.planId,
                account.currency,
                'month'
            )
            if (account.provider === 'manual') {
                const row = yield* repository.insertCheckout({
                    billingAccountId: account.id,
                    planId: input.planId,
                    provider: 'manual',
                    providerSessionId: null,
                    status: 'open',
                    url: null,
                    amountMinor: price === null ? null : price.amountMinor,
                    currency: account.currency,
                    idempotencyKey: input.idempotencyKey,
                    expiresAt: null,
                    metadata: {
                        manual: true,
                        instructions: MANUAL_CHECKOUT_INSTRUCTIONS,
                    },
                })
                return toCheckoutSession(row)
            }

            if (!stripe.status().configured) {
                return yield* new BillingDependencyMissingError({
                    dependency: 'STRIPE_SECRET_KEY',
                    reason: 'This account is billed through Stripe, but STRIPE_SECRET_KEY is not set.',
                })
            }
            if (price === null) {
                return yield* new BillingValidationError({
                    reason: `Set a monthly price for the ${planNameOf(input.planId)} plan in ${account.currency.toUpperCase()} before starting checkout.`,
                })
            }
            const session = yield* stripe.createCheckoutSession({
                planId: input.planId,
                planName: planNameOf(input.planId),
                currency: account.currency,
                amountMinor: price.amountMinor,
                interval: 'month',
                successUrl: input.successUrl,
                cancelUrl: input.cancelUrl,
                idempotencyKey: input.idempotencyKey,
                customerId: account.providerCustomerId,
                customerEmail: account.billingEmail,
                organizationId: account.organizationId,
                billingAccountId: account.id,
            })
            const row = yield* repository.insertCheckout({
                billingAccountId: account.id,
                planId: input.planId,
                provider: 'stripe',
                providerSessionId: session.providerSessionId,
                status: 'open',
                url: session.url,
                amountMinor: session.amountMinor,
                currency: session.currency,
                idempotencyKey: input.idempotencyKey,
                expiresAt: session.expiresAt,
                metadata: {},
            })
            return toCheckoutSession(row)
        })
    }

    checkoutSession(
        id: string
    ): Effect.Effect<
        BillingCheckoutSession,
        StorageFailure | BillingNotFoundError,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const row = yield* repository.findCheckoutById(id)
            if (row === null) {
                return yield* new BillingNotFoundError({
                    entity: 'checkout',
                    id,
                })
            }
            return toCheckoutSession(row)
        })
    }

    handleStripeEvent(event: StripeEvent) {
        return Effect.gen({ self: this }, function* () {
            if (event.type.startsWith('invoice.')) {
                const invoices = yield* InvoiceService
                return yield* invoices.applyStripeInvoiceEvent(event)
            }
            const object = event.data.object
            if (
                event.type === 'customer.subscription.created' ||
                event.type === 'customer.subscription.updated' ||
                event.type === 'customer.subscription.deleted'
            ) {
                return yield* this.applySubscriptionEvent(event.type, object)
            }
            if (event.type === 'checkout.session.completed') {
                return yield* this.applyCheckoutCompleted(object)
            }
            if (event.type === 'payment_method.attached') {
                return yield* this.applyPaymentMethodAttached(object)
            }
            if (event.type === 'payment_method.detached') {
                return yield* this.applyPaymentMethodDetached(object)
            }
            return ignored(
                `The billing module does not act on '${event.type}'.`
            )
        })
    }

    private applySubscriptionEvent(
        type: string,
        object: Readonly<Record<string, unknown>>
    ): Effect.Effect<
        BillingProviderEventResult,
        StorageFailure,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const providerSubscriptionId = stringField(object, 'id')
            if (providerSubscriptionId === null) {
                return ignored('The event names no subscription id.')
            }
            const customerId = stringField(object, 'customer')
            const metadata = asRecord(object.metadata)
            const existing = yield* repository.findSubscriptionByProviderId(
                'stripe',
                providerSubscriptionId
            )
            let account =
                customerId === null
                    ? null
                    : yield* repository.findAccountByProviderCustomerId(
                          'stripe',
                          customerId
                      )
            const metadataPlanId = stringField(metadata, 'plan_id')
            const status =
                SUBSCRIPTION_STATUSES[stringField(object, 'status') ?? ''] ??
                existing?.status ??
                'incomplete'
            const canceled = type.endsWith('.deleted') || status === 'canceled'
            const patch: SubscriptionPatch = {
                status: canceled ? 'canceled' : status,
                provider: 'stripe',
                providerSubscriptionId,
                cancelAtPeriodEnd: canceled
                    ? false
                    : (booleanField(object, 'cancel_at_period_end') ?? false),
                canceledAt: canceled
                    ? (dateField(object.canceled_at) ?? new Date())
                    : null,
                currentPeriodStart: dateField(object.current_period_start),
                currentPeriodEnd: dateField(object.current_period_end),
                trialEndsAt: dateField(object.trial_end),
                ...(metadataPlanId !== null && isPlanId(metadataPlanId)
                    ? { planId: metadataPlanId }
                    : {}),
            }
            if (existing === null) {
                if (account === null) {
                    return ignored(
                        'No billing account matches the provider customer.'
                    )
                }
                const planId = metadataPlanId
                if (planId === null || !isPlanId(planId)) {
                    return ignored(
                        'The provider subscription names no sold plan.'
                    )
                }
                if (
                    customerId !== null &&
                    account.providerCustomerId === null
                ) {
                    yield* repository.updateAccountById(account.id, {
                        providerCustomerId: customerId,
                    })
                }
                // A checkout intent may already exist without a provider id;
                // updating it is the only way to avoid a second non-terminal
                // subscription for the same account.
                const intent =
                    yield* repository.findCurrentSubscriptionForAccount(
                        account.id
                    )
                if (intent !== null) {
                    const updated = yield* repository.updateSubscription(
                        intent.id,
                        { ...patch, planId }
                    )
                    return processed(
                        `Applied Stripe subscription ${providerSubscriptionId} to the pending intent (${updated?.status ?? status}).`
                    )
                }
                const inserted = yield* repository.insertSubscription({
                    organizationId: account.organizationId,
                    billingAccountId: account.id,
                    planId,
                    status: patch.status ?? status,
                    provider: 'stripe',
                    providerSubscriptionId,
                    quantity: numberField(object, 'quantity') ?? 1,
                    currentPeriodStart: patch.currentPeriodStart ?? null,
                    currentPeriodEnd: patch.currentPeriodEnd ?? null,
                    cancelAtPeriodEnd: patch.cancelAtPeriodEnd ?? false,
                    canceledAt: patch.canceledAt ?? null,
                    trialEndsAt: patch.trialEndsAt ?? null,
                })
                return processed(
                    `Created ${inserted.status} subscription ${inserted.id} from Stripe.`
                )
            }

            const updated = yield* repository.updateSubscription(
                existing.id,
                patch
            )
            account ??= yield* repository.findAccountById(
                existing.billingAccountId
            )
            if (
                account !== null &&
                customerId !== null &&
                account.providerCustomerId === null
            ) {
                yield* repository.updateAccountById(account.id, {
                    providerCustomerId: customerId,
                })
            }
            return processed(
                `Applied Stripe subscription ${providerSubscriptionId} (${updated?.status ?? status}).`
            )
        })
    }

    private applyCheckoutCompleted(
        object: Readonly<Record<string, unknown>>
    ): Effect.Effect<
        BillingProviderEventResult,
        StorageFailure,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const providerSessionId = stringField(object, 'id')
            if (providerSessionId === null) {
                return ignored('The event names no checkout session id.')
            }
            const checkout = yield* repository.findCheckoutByProviderSessionId(
                'stripe',
                providerSessionId
            )
            if (checkout === null) {
                return ignored('No checkout session matches the provider id.')
            }
            const metadata = asRecord(object.metadata)
            const customerId = stringField(object, 'customer')
            const providerSubscriptionId = stringField(object, 'subscription')
            const accountId =
                stringField(metadata, 'billing_account_id') ??
                checkout.billingAccountId
            yield* repository.updateCheckout(checkout.id, {
                status: 'completed',
                completedAt: new Date(),
                metadata: { ...checkout.metadata, ...metadata },
            })
            const account = yield* repository.findAccountById(accountId)
            if (account === null) {
                return processed(
                    'Checkout completed; no local account matched the session.'
                )
            }
            if (customerId !== null && account.providerCustomerId === null) {
                yield* repository.updateAccountById(account.id, {
                    providerCustomerId: customerId,
                })
            }
            const planId = stringField(metadata, 'plan_id') ?? checkout.planId
            if (isPlanId(planId)) {
                const current =
                    yield* repository.findCurrentSubscriptionForAccount(
                        account.id
                    )
                if (current === null) {
                    yield* repository.insertSubscription({
                        organizationId: account.organizationId,
                        billingAccountId: account.id,
                        planId,
                        status: 'incomplete',
                        provider: 'stripe',
                        providerSubscriptionId,
                        quantity: 1,
                        currentPeriodStart: null,
                        currentPeriodEnd: null,
                        cancelAtPeriodEnd: false,
                        canceledAt: null,
                        trialEndsAt: null,
                    })
                } else {
                    const patch: SubscriptionPatch = {
                        ...(providerSubscriptionId !== null &&
                        current.providerSubscriptionId === null
                            ? { providerSubscriptionId }
                            : {}),
                        // The checkout is the pending intent; record its plan
                        // on an existing intent row so a later verified event
                        // activates the plan the buyer actually chose.
                        ...(current.status === 'incomplete' &&
                        current.planId !== planId
                            ? { planId }
                            : {}),
                    }
                    if (Object.keys(patch).length > 0) {
                        yield* repository.updateSubscription(current.id, patch)
                    }
                }
            }
            return processed(
                'Checkout completed; the subscription stays incomplete until a verified payment is recorded.'
            )
        })
    }

    private applyPaymentMethodAttached(
        object: Readonly<Record<string, unknown>>
    ): Effect.Effect<
        BillingProviderEventResult,
        StorageFailure,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const providerPaymentMethodId = stringField(object, 'id')
            const customerId = stringField(object, 'customer')
            if (providerPaymentMethodId === null || customerId === null) {
                return ignored(
                    'The payment-method event names no method or customer.'
                )
            }
            const account = yield* repository.findAccountByProviderCustomerId(
                'stripe',
                customerId
            )
            if (account === null) {
                return ignored(
                    'No billing account matches the provider customer.'
                )
            }
            const card = asRecord(object.card)
            const stripeType = stringField(object, 'type')
            const type =
                stripeType === 'card'
                    ? 'card'
                    : stripeType === 'us_bank_account'
                      ? 'bank_transfer'
                      : 'manual'
            const existing = yield* repository.findPaymentMethodByProviderRef(
                'stripe',
                providerPaymentMethodId
            )
            const fields = {
                brand: stringField(card, 'brand'),
                last4: last4Of(stringField(card, 'last4')),
                expMonth: expMonthOf(numberField(card, 'exp_month')),
                expYear: numberField(card, 'exp_year'),
            }
            if (existing !== null) {
                yield* repository.updatePaymentMethod(existing.id, fields)
            } else {
                yield* repository.insertPaymentMethod({
                    billingAccountId: account.id,
                    provider: 'stripe',
                    providerPaymentMethodId,
                    type,
                    ...fields,
                    isDefault: false,
                })
            }
            return processed('Stored the provider payment-method reference.')
        })
    }

    private applyPaymentMethodDetached(
        object: Readonly<Record<string, unknown>>
    ): Effect.Effect<
        BillingProviderEventResult,
        StorageFailure,
        BillingAccountRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* BillingAccountRepository
            const providerPaymentMethodId = stringField(object, 'id')
            if (providerPaymentMethodId === null) {
                return ignored('The event names no payment-method id.')
            }
            const deleted = yield* repository.deletePaymentMethodByProviderRef(
                'stripe',
                providerPaymentMethodId
            )
            return deleted
                ? processed('Removed the provider payment-method reference.')
                : ignored('No stored payment method matches the provider id.')
        })
    }
}

export type BillingAccountServiceShape = BillingAccountServiceImpl

export class BillingAccountService extends Context.Service<
    BillingAccountService,
    BillingAccountServiceShape
>()('bff/BillingAccountService') {
    static readonly live = BillingAccountServiceImpl
}
