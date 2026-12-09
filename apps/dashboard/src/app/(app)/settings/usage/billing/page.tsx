'use client'

import { ExternalLink, Pencil, Plus } from 'lucide-react'
import { useState } from 'react'

import type {
    BillingCheckoutSession,
    BillingPlan,
} from '@deployer/bff-contracts/modules/billing'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useActiveOrganization } from '@/domains/organizations/hooks'
import {
    useBillingAccount,
    useBillingMeta,
    useBillingSubscription,
    useCancelSubscription,
    useChangePlan,
    useCreateCheckout,
    usePaymentMethods,
    useResumeSubscription,
} from '@/domains/usage/billing/hooks'
import {
    PROVIDER_LABELS,
    SUBSCRIPTION_STATUS_LABELS,
    planPriceLabel,
} from '@/domains/usage/billing/labels'
import {
    formatMinor,
    manualInstructions,
    providerConfiguredLabel,
    subscriptionStatusTone,
} from '@/domains/usage/billing/model'

import { AccountSheet } from './_components/account-sheet'
import { PlanPriceSheet } from './_components/plan-price-sheet'
import { TenantLine } from './_components/tenant-line'

/** A fresh idempotency key per checkout attempt (the contract wants at least 8 chars). */
function newCheckoutKey(): string {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
        return crypto.randomUUID()
    }
    return `${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`
}

function taxRateLabel(bps: number): string {
    const percent = bps / 100
    return `${percent % 1 === 0 ? String(percent) : percent.toFixed(2)}%`
}

function planPrice(
    plan: BillingPlan,
    currency: string,
    interval: 'month' | 'year'
) {
    return plan.prices.find(
        (price) => price.currency === currency && price.interval === interval
    )
}

function PriceCell({
    plan,
    currency,
    interval,
}: {
    plan: BillingPlan
    currency: string
    interval: 'month' | 'year'
}) {
    const price = planPrice(plan, currency, interval)
    const formatted =
        price === undefined ? null : formatMinor(price.amountMinor, currency)
    if (formatted === null) {
        return (
            <span className="text-muted-foreground">
                No price set for {currency.toUpperCase()}
            </span>
        )
    }
    return <span className="font-medium">{formatted}</span>
}

/**
 * The tenant's billing identity and its plan.
 *
 * The provider panel is the honesty contract of this page: manual mode is a
 * complete mode. When no provider key is configured, nothing here charges
 * anyone, and the page says so instead of drawing a "paid" state.
 */
export default function BillingOverviewPage() {
    const scope = useActiveOrganization()
    const meta = useBillingMeta()
    const account = useBillingAccount()
    const subscription = useBillingSubscription()
    const paymentMethods = usePaymentMethods()

    const [accountSheet, setAccountSheet] = useState(false)
    const [planPriceDraft, setPlanPriceDraft] = useState<{
        plan: BillingPlan | null
    } | null>(null)
    const [planChoice, setPlanChoice] = useState('')
    const [checkout, setCheckout] = useState<BillingCheckoutSession | null>(
        null
    )
    const [notice, setNotice] = useState<string | null>(null)
    const [cancelOpen, setCancelOpen] = useState(false)
    const [checkoutKey, setCheckoutKey] = useState(newCheckoutKey)

    const changePlan = useChangePlan((changed) => {
        if (changed.provider === 'manual') {
            setNotice(manualInstructions({ manual: true, instructions: null }))
        } else {
            setNotice(null)
        }
    })
    const cancel = useCancelSubscription()
    const resume = useResumeSubscription()
    const createCheckout = useCreateCheckout((session) => {
        setCheckout(session)
        setCheckoutKey(newCheckoutKey())
    })

    const currencies = meta.data?.currencies ?? []
    const plans = meta.data?.plans ?? []
    const accountCurrency =
        account.data?.currency ?? meta.data?.currency ?? 'usd'
    const stripe = meta.data?.providers.find(
        (provider) => provider.provider === 'stripe'
    )
    const stripeReady = stripe?.configured ?? false
    const currentPlanId = subscription.data?.planId ?? ''
    const selectedPlan =
        planChoice !== ''
            ? planChoice
            : currentPlanId !== ''
              ? currentPlanId
              : (plans[0]?.id ?? '')
    const manualCheckout =
        checkout !== null ? manualInstructions(checkout) : null

    return (
        <PageFrame>
            <PageHeader
                title="Billing"
                description="The tenant’s billing account and plan. Cost is rated from stored metering rollups by the active price sheet; payment is taken by the provider, or recorded by hand in manual mode."
                meta={<TenantLine name={scope.active?.name ?? null} />}
            />

            <Panel
                title="Billing account"
                description="The name, address and currency invoices are issued under."
                actions={
                    account.data === null ||
                    account.data === undefined ? null : (
                        <Button
                            size="sm"
                            iconStart={<Pencil aria-hidden />}
                            onClick={() => {
                                setAccountSheet(true)
                            }}
                        >
                            Edit account
                        </Button>
                    )
                }
            >
                {account.isError && account.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the billing account"
                            onRetry={() => void account.refetch()}
                        />
                    </div>
                ) : account.data === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the billing account…
                    </p>
                ) : account.data === null ? (
                    <EmptyState
                        title="No billing account yet"
                        hint="Create one to record the name and currency invoices are issued to. No payment is taken here."
                        action={
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setAccountSheet(true)
                                }}
                            >
                                Create billing account
                            </Button>
                        }
                    />
                ) : (
                    <div className="p-4">
                        <KeyValueList
                            items={[
                                {
                                    label: 'Name',
                                    value: account.data.displayName,
                                },
                                {
                                    label: 'Billing email',
                                    value: account.data.billingEmail,
                                },
                                {
                                    label: 'Currency',
                                    value: account.data.currency.toUpperCase(),
                                },
                                {
                                    label: 'Status',
                                    value: (
                                        <StatusMark
                                            tone={
                                                account.data.status === 'active'
                                                    ? 'live'
                                                    : 'fault'
                                            }
                                            word={
                                                account.data.status === 'active'
                                                    ? 'Active'
                                                    : account.data.status ===
                                                        'suspended'
                                                      ? 'Suspended'
                                                      : 'Closed'
                                            }
                                        />
                                    ),
                                },
                                {
                                    label: 'Provider',
                                    value: PROVIDER_LABELS[
                                        account.data.provider
                                    ],
                                },
                                {
                                    label: 'Tax id',
                                    value: account.data.taxId,
                                },
                                {
                                    label: 'Tax rate',
                                    value: taxRateLabel(
                                        account.data.taxRateBps
                                    ),
                                },
                                {
                                    label: 'Tax treatment',
                                    value: account.data.taxExempt
                                        ? 'Exempt'
                                        : 'Taxable at the rate above',
                                },
                            ]}
                        />
                    </div>
                )}
            </Panel>

            <Panel
                title="Payment provider"
                description="Which provider would take a payment, and whether it is ready."
            >
                {meta.isError && meta.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the provider configuration"
                            onRetry={() => void meta.refetch()}
                        />
                    </div>
                ) : meta.data === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the provider configuration…
                    </p>
                ) : (
                    <div className="space-y-4 p-4">
                        <ul className="divide-border divide-y">
                            {meta.data.providers.map((provider) => (
                                <li
                                    key={provider.provider}
                                    className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0"
                                >
                                    <StatusMark
                                        tone={
                                            provider.configured ||
                                            provider.provider === 'manual'
                                                ? 'live'
                                                : 'idle'
                                        }
                                        word={
                                            PROVIDER_LABELS[provider.provider]
                                        }
                                    />
                                    <p className="text-muted-foreground text-sm">
                                        {providerConfiguredLabel(
                                            provider.provider,
                                            provider.configured
                                        )}
                                    </p>
                                    {provider.reason === '' ? null : (
                                        <p className="text-muted-foreground text-xs">
                                            {provider.reason}
                                        </p>
                                    )}
                                </li>
                            ))}
                        </ul>
                        {stripeReady ? null : (
                            <InlineAlert
                                tone="info"
                                title="Manual/offline billing"
                            >
                                Manual/offline billing: no provider key is
                                configured. No payment is taken in the console.
                            </InlineAlert>
                        )}
                    </div>
                )}
            </Panel>

            <Panel
                title="Subscription"
                description="The plan this tenant is on. Changing it here records the change; a provider-hosted checkout is the only path that takes a payment."
            >
                {meta.isError && meta.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the plan catalogue"
                            onRetry={() => void meta.refetch()}
                        />
                    </div>
                ) : meta.data === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the plan catalogue…
                    </p>
                ) : (
                    <div className="space-y-4 p-4">
                        {subscription.isError &&
                        subscription.data === undefined ? (
                            <ReadError
                                what="the subscription"
                                onRetry={() => void subscription.refetch()}
                            />
                        ) : (
                            <>
                                {subscription.data === null ||
                                subscription.data === undefined ? (
                                    <EmptyState
                                        title="No plan recorded"
                                        hint="Choose a plan to record the tenant’s subscription. In manual mode no payment is taken here."
                                    />
                                ) : (
                                    <KeyValueList
                                        items={[
                                            {
                                                label: 'Plan',
                                                value: subscription.data
                                                    .planName,
                                            },
                                            {
                                                label: 'Status',
                                                value: (
                                                    <StatusMark
                                                        tone={subscriptionStatusTone(
                                                            subscription.data
                                                                .status
                                                        )}
                                                        word={
                                                            SUBSCRIPTION_STATUS_LABELS[
                                                                subscription
                                                                    .data.status
                                                            ]
                                                        }
                                                    />
                                                ),
                                            },
                                            {
                                                label: 'Current period',
                                                value:
                                                    subscription.data
                                                        .currentPeriodStart ===
                                                        null ||
                                                    subscription.data
                                                        .currentPeriodEnd ===
                                                        null ? null : (
                                                        <span className="flex flex-wrap items-center gap-x-2">
                                                            <Time
                                                                value={
                                                                    subscription
                                                                        .data
                                                                        .currentPeriodStart
                                                                }
                                                            />
                                                            <span aria-hidden>
                                                                →
                                                            </span>
                                                            <Time
                                                                value={
                                                                    subscription
                                                                        .data
                                                                        .currentPeriodEnd
                                                                }
                                                            />
                                                        </span>
                                                    ),
                                            },
                                            {
                                                label: 'Renewal',
                                                value: subscription.data
                                                    .cancelAtPeriodEnd
                                                    ? 'Cancels at the end of this period'
                                                    : 'Renews automatically',
                                            },
                                            {
                                                label: 'Trial ends',
                                                value:
                                                    subscription.data
                                                        .trialEndsAt ===
                                                    null ? null : (
                                                        <Time
                                                            value={
                                                                subscription
                                                                    .data
                                                                    .trialEndsAt
                                                            }
                                                        />
                                                    ),
                                                hidden:
                                                    subscription.data
                                                        .trialEndsAt === null,
                                            },
                                        ]}
                                    />
                                )}

                                <div className="flex flex-wrap items-end gap-3">
                                    <div className="min-w-56 flex-1">
                                        <Select
                                            aria-label="Plan"
                                            value={selectedPlan}
                                            onValueChange={setPlanChoice}
                                            options={plans.map((plan) => {
                                                const price = plan.prices.find(
                                                    (entry) =>
                                                        entry.currency ===
                                                        (account.data
                                                            ?.currency ??
                                                            meta.data.currency)
                                                )
                                                return {
                                                    value: plan.id,
                                                    label:
                                                        price === undefined
                                                            ? plan.name
                                                            : `${plan.name} · ${planPriceLabel(price)}`,
                                                }
                                            })}
                                        />
                                    </div>
                                    <Button
                                        variant="secondary"
                                        loading={changePlan.pending}
                                        disabled={selectedPlan === ''}
                                        onClick={() => {
                                            changePlan.mutate(selectedPlan)
                                        }}
                                    >
                                        {currentPlanId === ''
                                            ? 'Start this plan'
                                            : 'Change plan'}
                                    </Button>
                                    {stripeReady ? (
                                        <Button
                                            variant="secondary"
                                            iconStart={
                                                <ExternalLink aria-hidden />
                                            }
                                            loading={createCheckout.pending}
                                            disabled={selectedPlan === ''}
                                            onClick={() => {
                                                createCheckout.mutate({
                                                    planId: selectedPlan,
                                                    successUrl: `${window.location.origin}/settings/usage/billing`,
                                                    cancelUrl: `${window.location.origin}/settings/usage/billing`,
                                                    idempotencyKey: checkoutKey,
                                                })
                                            }}
                                        >
                                            Open hosted checkout
                                        </Button>
                                    ) : null}
                                    {subscription.data !== null &&
                                    subscription.data !== undefined ? (
                                        subscription.data.status ===
                                        'canceled' ? (
                                            <p className="text-muted-foreground text-sm">
                                                Canceled. Choose a plan to start
                                                a new subscription.
                                            </p>
                                        ) : subscription.data
                                              .cancelAtPeriodEnd ? (
                                            <Button
                                                variant="secondary"
                                                loading={resume.pending}
                                                onClick={() => {
                                                    resume.mutate()
                                                }}
                                            >
                                                Resume subscription
                                            </Button>
                                        ) : (
                                            <Button
                                                variant="quiet"
                                                onClick={() => {
                                                    setCancelOpen(true)
                                                }}
                                            >
                                                Cancel at period end
                                            </Button>
                                        )
                                    ) : null}
                                </div>

                                {notice === null ? null : (
                                    <InlineAlert title="Manual change">
                                        {notice}
                                    </InlineAlert>
                                )}

                                {checkout === null ? null : checkout.manual ? (
                                    <InlineAlert title="Manual checkout">
                                        {manualCheckout}
                                    </InlineAlert>
                                ) : checkout.url === null ? (
                                    <InlineAlert
                                        tone="warn"
                                        title="No checkout URL"
                                    >
                                        The provider answered without a hosted
                                        URL. The session is {checkout.status};
                                        nothing was charged here.
                                    </InlineAlert>
                                ) : (
                                    <InlineAlert
                                        title="Checkout is ready"
                                        action={
                                            <a
                                                href={checkout.url}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="text-primary font-medium underline-offset-2 hover:underline"
                                            >
                                                Open checkout
                                            </a>
                                        }
                                    >
                                        The payment is completed on the
                                        provider’s hosted page. The subscription
                                        updates when the provider confirms it.
                                    </InlineAlert>
                                )}
                            </>
                        )}
                    </div>
                )}
            </Panel>

            <Panel
                title="Plan prices"
                description={`The amount each plan costs per interval, in ${accountCurrency.toUpperCase()}. A plan with no price for this currency cannot be checked out or invoiced.`}
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        iconStart={<Plus aria-hidden />}
                        onClick={() => {
                            setPlanPriceDraft({ plan: null })
                        }}
                    >
                        Set a price
                    </Button>
                }
            >
                {meta.isError && meta.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the plan catalogue"
                            onRetry={() => void meta.refetch()}
                        />
                    </div>
                ) : meta.data === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the plan catalogue…
                    </p>
                ) : plans.length === 0 ? (
                    <EmptyState
                        title="No plan in the catalogue"
                        hint="The billing meta did not return a sellable plan. Check the server configuration before setting a price."
                    />
                ) : (
                    <DataTable
                        caption="Plan prices"
                        rows={plans}
                        getRowId={(plan) => plan.id}
                        columns={[
                            {
                                id: 'plan',
                                header: 'Plan',
                                primary: true,
                                cell: (plan) => plan.name,
                            },
                            {
                                id: 'monthly',
                                header: 'Monthly',
                                align: 'end',
                                cell: (plan) => (
                                    <PriceCell
                                        plan={plan}
                                        currency={accountCurrency}
                                        interval="month"
                                    />
                                ),
                            },
                            {
                                id: 'yearly',
                                header: 'Yearly',
                                align: 'end',
                                hideBelow: 'sm',
                                cell: (plan) => (
                                    <PriceCell
                                        plan={plan}
                                        currency={accountCurrency}
                                        interval="year"
                                    />
                                ),
                            },
                            {
                                id: 'actions',
                                header: '',
                                align: 'end',
                                cell: (plan) => (
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => {
                                            setPlanPriceDraft({ plan })
                                        }}
                                    >
                                        Set price
                                    </Button>
                                ),
                            },
                        ]}
                    />
                )}
            </Panel>

            <Panel
                title="Payment methods"
                description="Only the brand, last four digits and expiry are stored. No card number is ever sent to or kept by the console."
            >
                {paymentMethods.isError && paymentMethods.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the payment methods"
                            onRetry={() => void paymentMethods.refetch()}
                        />
                    </div>
                ) : paymentMethods.data === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the payment methods…
                    </p>
                ) : paymentMethods.data.paymentMethods.length === 0 ? (
                    <EmptyState
                        title="No payment method is stored"
                        hint="A card is added on the provider’s hosted page, never here. In manual mode payment happens outside the console."
                    />
                ) : (
                    <DataTable
                        caption="Stored payment methods"
                        rows={paymentMethods.data.paymentMethods}
                        getRowId={(method) => method.id}
                        columns={[
                            {
                                id: 'type',
                                header: 'Method',
                                primary: true,
                                cell: (method) =>
                                    method.brand ??
                                    (method.type === 'bank_transfer'
                                        ? 'Bank transfer'
                                        : method.type === 'manual'
                                          ? 'Manual'
                                          : 'Card'),
                            },
                            {
                                id: 'last4',
                                header: 'Last four',
                                cell: (method) =>
                                    method.last4 === null ? (
                                        <span className="text-muted-foreground">
                                            —
                                        </span>
                                    ) : (
                                        <span className="font-mono">
                                            •••• {method.last4}
                                        </span>
                                    ),
                            },
                            {
                                id: 'expiry',
                                header: 'Expires',
                                cell: (method) =>
                                    method.expMonth === null ||
                                    method.expYear === null ? (
                                        <span className="text-muted-foreground">
                                            —
                                        </span>
                                    ) : (
                                        `${String(method.expMonth).padStart(2, '0')}/${String(method.expYear)}`
                                    ),
                            },
                            {
                                id: 'default',
                                header: 'Default',
                                cell: (method) =>
                                    method.isDefault ? 'Yes' : 'No',
                            },
                        ]}
                        empty={
                            <EmptyState
                                title="No payment method is stored"
                                hint="A card is added on the provider’s hosted page."
                            />
                        }
                    />
                )}
            </Panel>

            {accountSheet ? (
                <AccountSheet
                    account={account.data ?? null}
                    currencies={currencies}
                    onClose={() => {
                        setAccountSheet(false)
                    }}
                />
            ) : null}

            {planPriceDraft === null ? null : (
                <PlanPriceSheet
                    plan={planPriceDraft.plan}
                    plans={plans}
                    currencies={
                        currencies.length === 0 ? [accountCurrency] : currencies
                    }
                    accountCurrency={accountCurrency}
                    onClose={() => {
                        setPlanPriceDraft(null)
                    }}
                />
            )}

            <ConfirmDialog
                open={cancelOpen}
                onOpenChange={setCancelOpen}
                title="Cancel this subscription?"
                consequence="The plan stays active until the end of the current period. No further period is charged, and the subscription can be resumed before it ends."
                confirmLabel="Cancel at period end"
                destructive={false}
                pending={cancel.pending}
                onConfirm={() => {
                    cancel.mutate(true)
                }}
            />
        </PageFrame>
    )
}
