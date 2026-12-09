'use client'

import type {
    BillingBudget,
    BillingBudgetPeriod,
    BillingBudgetScope,
    BillingCostCentre,
} from '@deployer/bff-contracts/modules/billing'
import {
    Field,
    FormSheet,
    Select,
    Switch,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { useCreateBudget, useUpdateBudget } from '@/domains/usage/billing/hooks'
import {
    BUDGET_PERIOD_LABELS,
    BUDGET_SCOPE_LABELS,
} from '@/domains/usage/billing/labels'
import {
    majorInputFromMinor,
    parseMajorAmount,
} from '@/domains/usage/billing/model'

const BUDGET_SCOPES = Object.keys(BUDGET_SCOPE_LABELS) as BillingBudgetScope[]
const BUDGET_PERIODS = Object.keys(
    BUDGET_PERIOD_LABELS
) as BillingBudgetPeriod[]

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type BudgetValues = {
    name: string
    scope: BillingBudgetScope
    projectId: string
    costCentreId: string
    environment: string
    amountMajor: string
    currency: string
    period: BillingBudgetPeriod
    thresholds: string
    notifyEmails: string
    enabled: boolean
}

function initialValues(
    budget: BillingBudget | null,
    currency: string
): BudgetValues {
    return {
        name: budget?.name ?? '',
        scope: budget?.scope ?? 'organization',
        projectId: budget?.projectId ?? '',
        costCentreId: budget?.costCentreId ?? '',
        environment: budget?.environment ?? '',
        amountMajor:
            budget === null
                ? ''
                : majorInputFromMinor(budget.amountMinor, budget.currency),
        currency: budget?.currency ?? currency,
        period: budget?.period ?? 'monthly',
        thresholds: budget === null ? '50, 80' : budget.thresholds.join(', '),
        notifyEmails: budget?.notifyEmails.join(', ') ?? '',
        enabled: budget?.enabled ?? true,
    }
}

/** A comma/space list of whole percentages, or null when any entry is not one. */
function parseThresholds(value: string): number[] | null {
    const parts = value
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter((part) => part !== '')
    const parsed: number[] = []
    for (const part of parts) {
        const percent = Number(part)
        if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
            return null
        }
        if (!parsed.includes(percent)) parsed.push(percent)
    }
    return parsed.sort((left, right) => left - right)
}

/** A comma list of addresses, or null when any entry is not an address. */
function parseEmails(value: string): string[] | null {
    const parts = value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '')
    const pattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    return parts.every((part) => pattern.test(part)) ? parts : null
}

/**
 * Create or edit one budget. The scope is fixed after creation because the
 * contract's update input does not carry it; moving a budget means removing it
 * and creating it against the other scope.
 */
export function BudgetSheet({
    budget,
    costCentres,
    projects,
    currency,
    currencies,
    onClose,
}: {
    budget: BillingBudget | null
    costCentres: readonly BillingCostCentre[]
    projects: readonly { value: string; label: string }[]
    currency: string
    currencies: readonly string[]
    onClose: () => void
}) {
    const create = useCreateBudget()
    const update = useUpdateBudget()
    const mutation = budget === null ? create : update

    const form = useFormState<BudgetValues>({
        initial: initialValues(budget, currency),
        rules: {
            name: [rules.required('Enter a budget name')],
            thresholds: [
                (value) =>
                    parseThresholds(value) === null
                        ? 'Use whole percentages from 1 to 100, separated by commas'
                        : undefined,
            ],
            notifyEmails: [
                (value) =>
                    parseEmails(value) === null
                        ? 'Use comma-separated email addresses'
                        : undefined,
            ],
        },
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                budget === null ? 'Create a budget' : `Budget: ${budget.name}`
            }
            description="A budget compares rated cost in one window with an amount. Crossing a threshold records an alert; it does not email anyone by itself."
            submitLabel={budget === null ? 'Create budget' : 'Save budget'}
            pending={mutation.pending}
            onSubmit={form.submit((values) => {
                const thresholds = parseThresholds(values.thresholds)
                const notifyEmails = parseEmails(values.notifyEmails)
                const amountMinor = parseMajorAmount(
                    values.amountMajor,
                    values.currency
                )
                const errors: Record<string, string> = {}
                if (amountMinor === null) {
                    errors.amountMajor = 'Enter an amount like 250.00'
                }
                if (thresholds === null) {
                    errors.thresholds =
                        'Use whole percentages from 1 to 100, separated by commas'
                }
                if (notifyEmails === null) {
                    errors.notifyEmails = 'Use comma-separated email addresses'
                }
                if (
                    budget === null &&
                    values.scope === 'project' &&
                    values.projectId === ''
                ) {
                    errors.projectId = 'Select the project this budget covers'
                }
                if (
                    budget === null &&
                    values.scope === 'cost_centre' &&
                    values.costCentreId === ''
                ) {
                    errors.costCentreId =
                        'Select the cost centre this budget covers'
                }
                if (Object.keys(errors).length > 0) {
                    form.setServerErrors(errors)
                    return
                }
                if (
                    amountMinor === null ||
                    thresholds === null ||
                    notifyEmails === null
                ) {
                    return
                }

                if (budget === null) {
                    create.mutate(
                        {
                            name: values.name.trim(),
                            scope: values.scope,
                            ...(values.scope === 'project' &&
                            values.projectId !== ''
                                ? { projectId: values.projectId }
                                : {}),
                            ...(values.scope === 'cost_centre' &&
                            values.costCentreId !== ''
                                ? { costCentreId: values.costCentreId }
                                : {}),
                            ...(values.environment.trim() === ''
                                ? {}
                                : { environment: values.environment.trim() }),
                            amountMinor,
                            currency: values.currency,
                            period: values.period,
                            ...(thresholds.length === 0 ? {} : { thresholds }),
                            ...(notifyEmails.length === 0
                                ? {}
                                : { notifyEmails }),
                        },
                        { onSuccess: onClose }
                    )
                    return
                }

                update.mutate(
                    {
                        id: budget.id,
                        name: values.name.trim(),
                        environment:
                            values.environment.trim() === ''
                                ? null
                                : values.environment.trim(),
                        amountMinor,
                        currency: values.currency,
                        period: values.period,
                        thresholds,
                        notifyEmails,
                        enabled: values.enabled,
                    },
                    { onSuccess: onClose }
                )
            })}
        >
            <Field
                label="Name"
                hint="What this budget is for, e.g. “Production”. Unique in the organization."
                error={form.error('name')}
                required
            >
                <TextInput {...form.bind('name')} autoComplete="off" />
            </Field>

            {budget === null ? (
                <>
                    <Field
                        label="Scope"
                        hint="What the budget measures against."
                    >
                        <Select
                            value={form.values.scope}
                            onValueChange={(value) => {
                                form.set('scope', value as BillingBudgetScope)
                            }}
                            options={BUDGET_SCOPES.map((scope) => ({
                                value: scope,
                                label: BUDGET_SCOPE_LABELS[scope],
                            }))}
                        />
                    </Field>
                    {form.values.scope === 'project' ? (
                        <Field
                            label="Project"
                            error={form.error('projectId')}
                            required
                        >
                            <Select
                                value={form.values.projectId}
                                onValueChange={(value) => {
                                    form.set('projectId', value)
                                }}
                                options={projects}
                                placeholder="Select a project"
                            />
                        </Field>
                    ) : null}
                    {form.values.scope === 'cost_centre' ? (
                        <Field
                            label="Cost centre"
                            error={form.error('costCentreId')}
                            required
                        >
                            <Select
                                value={form.values.costCentreId}
                                onValueChange={(value) => {
                                    form.set('costCentreId', value)
                                }}
                                options={costCentres.map((centre) => ({
                                    value: centre.id,
                                    label: `${centre.name} (${centre.code})`,
                                }))}
                                placeholder="Select a cost centre"
                            />
                        </Field>
                    ) : null}
                </>
            ) : (
                <p className="text-muted-foreground text-sm">
                    Scope: {BUDGET_SCOPE_LABELS[budget.scope]}. The scope cannot
                    change after creation; remove the budget and create it again
                    to move it.
                </p>
            )}

            <Field
                label="Environment"
                hint="Leave blank to cover every environment of the scope."
                optional
            >
                <TextInput
                    {...form.bind('environment')}
                    autoComplete="off"
                    placeholder="production"
                />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Amount"
                    hint="In major units of the currency below."
                    error={form.error('amountMajor')}
                    required
                >
                    <TextInput
                        {...form.bind('amountMajor')}
                        inputMode="decimal"
                        placeholder="250.00"
                    />
                </Field>
                <Field label="Currency">
                    <Select
                        value={form.values.currency}
                        onValueChange={(value) => {
                            form.set('currency', value)
                        }}
                        options={currencies.map((entry) => ({
                            value: entry,
                            label: entry.toUpperCase(),
                        }))}
                    />
                </Field>
            </div>

            <Field label="Period">
                <Select
                    value={form.values.period}
                    onValueChange={(value) => {
                        form.set('period', value as BillingBudgetPeriod)
                    }}
                    options={BUDGET_PERIODS.map((period) => ({
                        value: period,
                        label: BUDGET_PERIOD_LABELS[period],
                    }))}
                />
            </Field>

            <Field
                label="Alert thresholds"
                hint="Percentages of the amount that record an alert, e.g. 50, 80, 100."
                error={form.error('thresholds')}
            >
                <TextInput {...form.bind('thresholds')} />
            </Field>

            <Field
                label="Notify"
                hint="Addresses recorded with the alert. Nothing is emailed by the console."
                error={form.error('notifyEmails')}
                optional
            >
                <TextInput
                    {...form.bind('notifyEmails')}
                    placeholder="finance@example.com"
                />
            </Field>

            {budget === null ? (
                <p className="text-muted-foreground text-sm">
                    A new budget is enabled when it is created.
                </p>
            ) : (
                <Switch
                    checked={form.values.enabled}
                    onCheckedChange={(checked) => {
                        form.set('enabled', checked)
                    }}
                    label="Enabled"
                    description="A disabled budget keeps its amount and stops being evaluated."
                />
            )}
        </FormSheet>
    )
}
