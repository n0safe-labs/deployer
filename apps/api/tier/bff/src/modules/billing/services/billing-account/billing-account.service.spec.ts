import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { BillingDependencyMissingError } from '../../billing.errors'
import { BillingClientsPort } from '../../billing.clients.port'
import { StripeProvider } from '../../providers/stripe.provider'
import { BillingAccountRepository } from '../../repositories/billing-account.repository'
import { CostAllocationRepository } from '../../repositories/cost-allocation.repository'
import { InvoiceRepository } from '../../repositories/invoice.repository'
import {
    ACCOUNT,
    CHECKOUT,
    accountRow,
    checkoutRow,
    fakeAccounts,
    fakeCostAllocation,
    fakeInvoices,
    fakeStripe,
    paymentMethodRow,
    planPriceRow,
    subscriptionRow,
} from '../../testing/billing.fakes'

import { BillingAccountService } from './billing-account.service'
import { InvoiceService } from '../invoice/invoice.service'

function makeService(
    options: {
        readonly account?: ReturnType<typeof accountRow> | null
        readonly subscription?: ReturnType<typeof subscriptionRow> | null
        readonly stripeConfigured?: boolean
        readonly insertSubscription?: (input: unknown) => Effect.Effect<unknown>
        readonly updateSubscription?: (
            id: string,
            patch: Record<string, unknown>
        ) => Effect.Effect<unknown>
        readonly cancelProvider?: (id: string) => Effect.Effect<void>
        readonly checkout?: ReturnType<typeof checkoutRow> | null
        readonly paymentMethods?: readonly ReturnType<typeof paymentMethodRow>[]
    } = {}
) {
    const insertSubscription = vi.fn(
        options.insertSubscription ??
            ((input: unknown) =>
                Effect.succeed(subscriptionRow(input as never)))
    )
    const updateSubscription = vi.fn(
        options.updateSubscription ??
            ((id: string, patch: Record<string, unknown>) =>
                Effect.succeed(
                    subscriptionRow({
                        ...(options.subscription ?? {}),
                        id,
                        ...patch,
                    })
                ))
    )
    const accounts = fakeAccounts({
        findAccount: () =>
            Effect.succeed(
                options.account === undefined ? accountRow() : options.account
            ),
        insertAccount: (input) =>
            Effect.succeed(accountRow({ ...input, id: ACCOUNT })),
        findCheckoutByIdempotencyKey: () => Effect.succeed(null),
        insertCheckout: (input) =>
            Effect.succeed(checkoutRow({ ...input, id: CHECKOUT })),
        findCurrentSubscription: () =>
            Effect.succeed(
                options.subscription === undefined ? null : options.subscription
            ),
        findLatestSubscription: () =>
            Effect.succeed(
                options.subscription === undefined ? null : options.subscription
            ),
        insertSubscription: insertSubscription as never,
        updateSubscription: updateSubscription as never,
        listPaymentMethods: () =>
            Effect.succeed(options.paymentMethods ?? [paymentMethodRow()]),
        findCheckoutById: () =>
            Effect.succeed(
                options.checkout === undefined ? null : options.checkout
            ),
    })
    const costs = fakeCostAllocation({
        findPlanPrice: () => Effect.succeed(planPriceRow()),
    })
    const stripe = fakeStripe({
        status: () => ({
            provider: 'stripe',
            configured: options.stripeConfigured ?? false,
            reason: 'test',
        }),
        cancelSubscription:
            options.cancelProvider ?? vi.fn(() => Effect.succeed(undefined)),
    })
    const service = new BillingAccountService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(BillingAccountRepository, accounts),
                Effect.provideService(CostAllocationRepository, costs),
                Effect.provideService(InvoiceService, {
                    applyStripeInvoiceEvent: () =>
                        Effect.succeed({
                            outcome: 'ignored',
                            detail: 'no invoice',
                        }),
                } as never),
                Effect.provideService(InvoiceRepository, fakeInvoices()),
                Effect.provideService(BillingClientsPort, {} as never),
                Effect.provideService(StripeProvider, stripe)
            ) as Effect.Effect<A, E>
        )
    return {
        service,
        run,
        accounts,
        stripe,
        insertSubscription,
        updateSubscription,
    }
}

const CHECKOUT_INPUT = {
    planId: 'team',
    successUrl: 'https://example.test/ok',
    cancelUrl: 'https://example.test/cancel',
    idempotencyKey: 'checkout-key-1',
}

describe('BillingAccountService.createAccount', () => {
    it('defaults to manual when Stripe is not configured', async () => {
        const { service, run, accounts } = makeService({ account: null })
        const insert = vi.spyOn(accounts, 'insertAccount')

        const account = await run(
            service.createAccount({ displayName: 'Acme', currency: 'usd' })
        )

        expect(account.provider).toBe('manual')
        expect(insert).toHaveBeenCalledTimes(1)
        expect(
            (insert.mock.calls[0]?.[0] as { provider: string }).provider
        ).toBe('manual')
    })

    it('refuses a second account for the organization', async () => {
        const { service, run } = makeService()

        const result = await run(
            Effect.result(
                service.createAccount({ displayName: 'Acme', currency: 'usd' })
            )
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure.message).toContain('already has a billing')
        }
    })

    it('names the missing Stripe key instead of silently going manual', async () => {
        const { service, run } = makeService({
            account: null,
            stripeConfigured: false,
        })

        const result = await run(
            Effect.result(
                service.createAccount({
                    displayName: 'Acme',
                    currency: 'usd',
                    provider: 'stripe',
                })
            )
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure).toBeInstanceOf(BillingDependencyMissingError)
            expect(result.failure.message).toContain('STRIPE_SECRET_KEY')
        }
    })
})

describe('BillingAccountService subscription lifecycle', () => {
    it('changes plan to incomplete and never activates it', async () => {
        const { service, run, insertSubscription } = makeService({
            subscription: null,
        })

        const subscription = await run(service.changePlan({ planId: 'team' }))

        expect(subscription.status).toBe('incomplete')
        expect(subscription.planId).toBe('team')
        expect(insertSubscription).toHaveBeenCalledTimes(1)
        expect(
            (insertSubscription.mock.calls[0]?.[0] as { status: string }).status
        ).toBe('incomplete')
    })

    it('does not rewrite a live Stripe subscription when a plan change is requested', async () => {
        const { service, run, insertSubscription, updateSubscription } =
            makeService({
                account: accountRow({
                    provider: 'stripe',
                    providerCustomerId: 'cus_1',
                }),
                subscription: subscriptionRow({
                    planId: 'team',
                    status: 'active',
                    provider: 'stripe',
                    providerSubscriptionId: 'sub_1',
                }),
                stripeConfigured: true,
            })

        const subscription = await run(
            service.changePlan({ planId: 'enterprise' })
        )

        expect(subscription.planId).toBe('team')
        expect(subscription.status).toBe('active')
        expect(updateSubscription).not.toHaveBeenCalled()
        expect(insertSubscription).not.toHaveBeenCalled()
    })

    it('still makes a manual plan change an incomplete intent', async () => {
        const { service, run } = makeService({
            subscription: subscriptionRow({
                planId: 'team',
                status: 'active',
                provider: 'manual',
            }),
        })

        const subscription = await run(
            service.changePlan({ planId: 'enterprise' })
        )

        expect(subscription.planId).toBe('enterprise')
        expect(subscription.status).toBe('incomplete')
    })

    it('creates a manual checkout with instructions and no URL', async () => {
        const { service, run, insertSubscription } = makeService({
            subscription: null,
        })

        const checkout = await run(service.createCheckout(CHECKOUT_INPUT))

        expect(checkout.manual).toBe(true)
        expect(checkout.provider).toBe('manual')
        expect(checkout.url).toBeNull()
        expect(checkout.status).toBe('open')
        expect(checkout.instructions).toContain('no payment was taken')
        expect(insertSubscription).not.toHaveBeenCalled()
    })

    it('schedules cancellation at period end without canceling now', async () => {
        const { service, run } = makeService({
            subscription: subscriptionRow({ status: 'active' }),
        })

        const subscription = await run(
            service.cancelSubscription({ atPeriodEnd: true })
        )

        expect(subscription.cancelAtPeriodEnd).toBe(true)
        expect(subscription.status).toBe('active')
        expect(subscription.canceledAt).toBeNull()
    })

    it('cancels a Stripe subscription through the provider and locally', async () => {
        const cancelProvider = vi.fn(() => Effect.succeed(undefined))
        const { service, run } = makeService({
            subscription: subscriptionRow({
                status: 'active',
                provider: 'stripe',
                providerSubscriptionId: 'sub_1',
            }),
            stripeConfigured: true,
            cancelProvider,
        })

        const subscription = await run(
            service.cancelSubscription({ atPeriodEnd: false })
        )

        expect(cancelProvider).toHaveBeenCalledWith('sub_1')
        expect(subscription.status).toBe('canceled')
        expect(subscription.canceledAt).not.toBeNull()
    })

    it('refuses to resume a canceled subscription', async () => {
        const { service, run } = makeService({
            subscription: subscriptionRow({ status: 'canceled' }),
        })

        const result = await run(Effect.result(service.resumeSubscription()))

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure.message).toContain('cannot be resumed')
        }
    })
})

describe('BillingAccountService payment methods', () => {
    it('returns only display metadata, never a card number', async () => {
        const { service, run } = makeService()

        const methods = await run(service.paymentMethods())

        expect(methods.total).toBe(1)
        expect(methods.paymentMethods[0]).toMatchObject({
            provider: 'stripe',
            type: 'card',
            brand: 'visa',
            last4: '4242',
            expMonth: 12,
            expYear: 2030,
        })
        expect(JSON.stringify(methods)).not.toContain('424242')
    })
})

describe('BillingAccountService.handleStripeEvent', () => {
    it('applies a subscription update from the provider', async () => {
        const updateSubscription = vi.fn(
            (_id: string, patch: Record<string, unknown>) =>
                Effect.succeed(subscriptionRow({ ...patch }))
        )
        const { service, run, accounts } = makeService({
            subscription: subscriptionRow({
                provider: 'stripe',
                providerSubscriptionId: 'sub_1',
            }),
            updateSubscription,
        })
        vi.spyOn(accounts, 'findSubscriptionByProviderId').mockReturnValue(
            Effect.succeed(
                subscriptionRow({
                    provider: 'stripe',
                    providerSubscriptionId: 'sub_1',
                })
            )
        )
        vi.spyOn(accounts, 'findAccountByProviderCustomerId').mockReturnValue(
            Effect.succeed(
                accountRow({
                    provider: 'stripe',
                    providerCustomerId: 'cus_1',
                })
            )
        )

        const result = await run(
            service.handleStripeEvent({
                id: 'evt_1',
                type: 'customer.subscription.updated',
                data: {
                    object: {
                        id: 'sub_1',
                        customer: 'cus_1',
                        status: 'active',
                        cancel_at_period_end: false,
                    },
                },
            })
        )

        expect(result.outcome).toBe('processed')
        expect(updateSubscription).toHaveBeenCalledTimes(1)
        expect(
            (updateSubscription.mock.calls[0]?.[1] as { status: string }).status
        ).toBe('active')
    })

    it('keeps a subscription incomplete after checkout completes', async () => {
        const insertSubscription = vi.fn((input: unknown) =>
            Effect.succeed(subscriptionRow(input as never))
        )
        const accounts = fakeAccounts({
            findCheckoutByProviderSessionId: () =>
                Effect.succeed(
                    checkoutRow({
                        provider: 'stripe',
                        providerSessionId: 'cs_1',
                        status: 'open',
                    })
                ),
            updateCheckout: (id, patch) =>
                Effect.succeed(checkoutRow({ id, ...patch })),
            findAccountById: () =>
                Effect.succeed(
                    accountRow({
                        provider: 'stripe',
                        providerCustomerId: 'cus_1',
                    })
                ),
            findCurrentSubscriptionForAccount: () => Effect.succeed(null),
            insertSubscription,
            findAccountByProviderCustomerId: () =>
                Effect.succeed(
                    accountRow({
                        provider: 'stripe',
                        providerCustomerId: 'cus_1',
                    })
                ),
        })
        const service = new BillingAccountService.live()
        const result = await Effect.runPromise(
            service
                .handleStripeEvent({
                    id: 'evt_2',
                    type: 'checkout.session.completed',
                    data: {
                        object: {
                            id: 'cs_1',
                            customer: 'cus_1',
                            subscription: 'sub_1',
                            metadata: {
                                billing_account_id: ACCOUNT,
                                plan_id: 'team',
                            },
                        },
                    },
                })
                .pipe(
                    Effect.provideService(BillingAccountRepository, accounts),
                    Effect.provideService(
                        CostAllocationRepository,
                        fakeCostAllocation()
                    ),
                    Effect.provideService(InvoiceService, {
                        applyStripeInvoiceEvent: () =>
                            Effect.succeed({
                                outcome: 'ignored',
                                detail: 'no invoice',
                            }),
                    } as never),
                    Effect.provideService(InvoiceRepository, fakeInvoices()),
                    Effect.provideService(BillingClientsPort, {} as never),
                    Effect.provideService(StripeProvider, fakeStripe()),
                    Effect.provideService(ServiceClients, {} as never),
                    Effect.provideService(PlatformSecret, {
                        get: () => Effect.succeed('platform-secret'),
                        accepted: () => Effect.succeed([]),
                    } as never)
                )
        )

        expect(result.outcome).toBe('processed')
        expect(insertSubscription).toHaveBeenCalledTimes(1)
        expect(
            (insertSubscription.mock.calls[0]?.[0] as { status: string }).status
        ).toBe('incomplete')
    })
})
