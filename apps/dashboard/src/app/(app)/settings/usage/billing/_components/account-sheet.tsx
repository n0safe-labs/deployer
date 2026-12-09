'use client'

import type { BillingAccount } from '@deployer/bff-contracts/modules/billing'
import {
    Field,
    FormSheet,
    Select,
    Switch,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useCreateBillingAccount,
    useUpdateBillingAccount,
} from '@/domains/usage/billing/hooks'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type AccountValues = {
    displayName: string
    billingEmail: string
    currency: string
    taxId: string
    taxRateBps: string
    taxExempt: boolean
}

function initialValues(
    account: BillingAccount | null,
    currencies: readonly string[]
): AccountValues {
    return {
        displayName: account?.displayName ?? '',
        billingEmail: account?.billingEmail ?? '',
        currency: account?.currency ?? currencies[0] ?? 'usd',
        taxId: account?.taxId ?? '',
        taxRateBps: String(account?.taxRateBps ?? 0),
        taxExempt: account?.taxExempt ?? false,
    }
}

function optionalText(value: string): string | null {
    return value.trim() === '' ? null : value.trim()
}

/**
 * Create or edit the tenant's one billing account. Rendered only while it is
 * open, so its initial values are the account as it was opened.
 */
export function AccountSheet({
    account,
    currencies,
    onClose,
}: {
    account: BillingAccount | null
    currencies: readonly string[]
    onClose: () => void
}) {
    const create = useCreateBillingAccount()
    const update = useUpdateBillingAccount()
    const mutation = account === null ? create : update

    const form = useFormState<AccountValues>({
        initial: initialValues(account, currencies),
        rules: {
            displayName: [rules.required('Enter the legal name for invoices')],
            billingEmail: [
                (value) =>
                    value.trim() === '' ? undefined : rules.email()(value),
            ],
            taxRateBps: [
                (value) => {
                    const parsed = Number(value.trim())
                    return Number.isInteger(parsed) &&
                        parsed >= 0 &&
                        parsed <= 10_000
                        ? undefined
                        : 'Use a whole number between 0 and 10000'
                },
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
                account === null
                    ? 'Create a billing account'
                    : 'Billing account'
            }
            description={
                account === null
                    ? 'The account is the tenant’s billing identity: the name and address invoices are issued to, and the currency they quote.'
                    : 'These details appear on every invoice this tenant issues.'
            }
            submitLabel={
                account === null ? 'Create billing account' : 'Save account'
            }
            pending={mutation.pending}
            onSubmit={form.submit((values) => {
                const taxRateBps = Number(values.taxRateBps.trim())
                if (!Number.isInteger(taxRateBps)) return
                const common = {
                    displayName: values.displayName.trim(),
                    currency: values.currency,
                    taxId: optionalText(values.taxId),
                    taxRateBps,
                    taxExempt: values.taxExempt,
                }
                if (account === null) {
                    create.mutate(
                        {
                            ...common,
                            ...(optionalText(values.billingEmail) === null
                                ? {}
                                : { billingEmail: values.billingEmail.trim() }),
                        },
                        { onSuccess: onClose }
                    )
                    return
                }
                update.mutate(
                    {
                        ...common,
                        billingEmail: optionalText(values.billingEmail),
                    },
                    { onSuccess: onClose }
                )
            })}
        >
            <Field
                label="Display name"
                hint="The legal name that appears on the invoice."
                error={form.error('displayName')}
                required
            >
                <TextInput {...form.bind('displayName')} autoComplete="off" />
            </Field>
            <Field
                label="Billing email"
                hint="Where invoices are sent. Optional."
                error={form.error('billingEmail')}
                optional
            >
                <TextInput
                    {...form.bind('billingEmail')}
                    type="email"
                    autoComplete="off"
                    placeholder="finance@example.com"
                />
            </Field>
            <Field label="Currency" hint="Invoices quote in this currency.">
                <Select
                    value={form.values.currency}
                    onValueChange={(value) => {
                        form.set('currency', value)
                    }}
                    options={currencies.map((currency) => ({
                        value: currency,
                        label: currency.toUpperCase(),
                    }))}
                />
            </Field>
            <Field
                label="Tax id"
                hint="The tenant’s VAT or tax registration number, when it has one."
                optional
            >
                <TextInput {...form.bind('taxId')} autoComplete="off" mono />
            </Field>
            <Field
                label="Tax rate (basis points)"
                hint="1000 bps is 10%. Applied to taxable invoice lines."
                error={form.error('taxRateBps')}
            >
                <TextInput {...form.bind('taxRateBps')} inputMode="numeric" />
            </Field>
            <Switch
                checked={form.values.taxExempt}
                onCheckedChange={(checked) => {
                    form.set('taxExempt', checked)
                }}
                label="Tax exempt"
                description="No tax is added to this tenant’s invoices."
            />
        </FormSheet>
    )
}
