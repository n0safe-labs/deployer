'use client'

import type {
    BillingPlan,
    BillingPlanInterval,
    BillingPlanPrice,
} from '@deployer/bff-contracts/modules/billing'
import {
    Field,
    FormSheet,
    Select,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { useSetPlanPrice } from '@/domains/usage/billing/hooks'
import { PLAN_INTERVAL_LABELS } from '@/domains/usage/billing/labels'
import {
    majorInputFromMinor,
    parseMajorAmount,
} from '@/domains/usage/billing/model'

const INTERVALS: readonly BillingPlanInterval[] = ['month', 'year']

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type PlanPriceValues = {
    planId: string
    currency: string
    interval: BillingPlanInterval
    amountMajor: string
}

function priceFor(
    plan: BillingPlan,
    currency: string,
    interval: BillingPlanInterval
): BillingPlanPrice | undefined {
    return plan.prices.find(
        (price) => price.currency === currency && price.interval === interval
    )
}

/**
 * Set one plan's price for one currency and interval.
 *
 * The operator types major units; the submit path converts with the currency's
 * own exponent (JPY has no minor unit) and sends an integer, because every money
 * value in the contract and the database is minor units.
 */
export function PlanPriceSheet({
    plan,
    plans,
    currencies,
    accountCurrency,
    onClose,
}: {
    plan: BillingPlan | null
    plans: readonly BillingPlan[]
    currencies: readonly string[]
    accountCurrency: string
    onClose: () => void
}) {
    const setPrice = useSetPlanPrice()
    const initialPlanId = plan?.id ?? plans[0]?.id ?? ''

    /** The amount already stored for one plan/currency/interval, as editable major-unit text. */
    function existingAmountFor(
        planId: string,
        currency: string,
        interval: BillingPlanInterval
    ): string {
        const entry = plans.find((candidate) => candidate.id === planId)
        const price =
            entry === undefined
                ? undefined
                : priceFor(entry, currency, interval)
        return price === undefined
            ? ''
            : majorInputFromMinor(price.amountMinor, currency)
    }

    const form = useFormState<PlanPriceValues>({
        initial: {
            planId: initialPlanId,
            currency: accountCurrency,
            interval: 'month',
            amountMajor: existingAmountFor(
                initialPlanId,
                accountCurrency,
                'month'
            ),
        },
        rules: {
            planId: [rules.required('Select a plan')],
        },
        validate: (values) =>
            values.amountMajor.trim() !== '' &&
            parseMajorAmount(values.amountMajor, values.currency) === null
                ? { amountMajor: 'Enter an amount like 25.00; zero is allowed' }
                : {},
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                plan === null ? 'Set a plan price' : `Price for ${plan.name}`
            }
            description="The amount is stored as integer minor units. Checkout and invoice preview read this row; a plan with no price for the account currency cannot be sold."
            submitLabel="Save price"
            pending={setPrice.pending}
            onSubmit={form.submit((values) => {
                const amountMinor = parseMajorAmount(
                    values.amountMajor,
                    values.currency
                )
                if (amountMinor === null) {
                    form.setServerErrors({
                        amountMajor:
                            'Enter an amount like 25.00; zero is allowed',
                    })
                    return
                }
                setPrice.mutate(
                    {
                        planId: values.planId,
                        currency: values.currency,
                        amountMinor,
                        interval: values.interval,
                    },
                    { onSuccess: onClose }
                )
            })}
        >
            <Field label="Plan" error={form.error('planId')} required>
                <Select
                    value={form.values.planId}
                    onValueChange={(value) => {
                        form.setValues({
                            planId: value,
                            amountMajor: existingAmountFor(
                                value,
                                form.values.currency,
                                form.values.interval
                            ),
                        })
                    }}
                    options={plans.map((entry) => ({
                        value: entry.id,
                        label: entry.name,
                    }))}
                    placeholder="Select a plan"
                />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Currency">
                    <Select
                        value={form.values.currency}
                        onValueChange={(value) => {
                            form.setValues({
                                currency: value,
                                amountMajor: existingAmountFor(
                                    form.values.planId,
                                    value,
                                    form.values.interval
                                ),
                            })
                        }}
                        options={currencies.map((currency) => ({
                            value: currency,
                            label: currency.toUpperCase(),
                        }))}
                    />
                </Field>
                <Field label="Interval">
                    <Select
                        value={form.values.interval}
                        onValueChange={(value) => {
                            const interval = value as BillingPlanInterval
                            form.setValues({
                                interval,
                                amountMajor: existingAmountFor(
                                    form.values.planId,
                                    form.values.currency,
                                    interval
                                ),
                            })
                        }}
                        options={INTERVALS.map((interval) => ({
                            value: interval,
                            label: PLAN_INTERVAL_LABELS[interval],
                        }))}
                    />
                </Field>
            </div>
            <Field
                label="Amount"
                hint="In major units of the selected currency; converted to integer minor units on save."
                error={form.error('amountMajor')}
                required
            >
                <TextInput
                    {...form.bind('amountMajor')}
                    inputMode="decimal"
                    placeholder="25.00"
                />
            </Field>
        </FormSheet>
    )
}
