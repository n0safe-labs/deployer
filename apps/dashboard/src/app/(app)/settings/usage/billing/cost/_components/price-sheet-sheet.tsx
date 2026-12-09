'use client'

import type {
    BillingMetric,
    BillingPriceSheet,
    BillingRate,
} from '@deployer/bff-contracts/modules/billing'
import {
    Field,
    FormSheet,
    Select,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { useCreatePriceSheet } from '@/domains/usage/billing/hooks'
import {
    METRIC_LABELS,
    METRIC_UNIT_DEFAULTS,
} from '@/domains/usage/billing/labels'
import { parseMajorAmount } from '@/domains/usage/billing/model'

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- useFormState's Record constraint needs the implicit index signature of an object-literal type
type PriceSheetValues = {
    name: string
    currency: string
    cpuUnit: string
    cpuUnitSize: string
    cpuPrice: string
    memoryUnit: string
    memoryUnitSize: string
    memoryPrice: string
    egressUnit: string
    egressUnitSize: string
    egressPrice: string
    storageUnit: string
    storageUnitSize: string
    storagePrice: string
}

function initialValues(
    sheets: readonly BillingPriceSheet[],
    currency: string
): PriceSheetValues {
    const nextVersion =
        sheets.reduce((max, sheet) => Math.max(max, sheet.version), 0) + 1
    return {
        name: `Price sheet v${String(nextVersion)}`,
        currency,
        cpuUnit: METRIC_UNIT_DEFAULTS.cpu_core_seconds.unit,
        cpuUnitSize: String(METRIC_UNIT_DEFAULTS.cpu_core_seconds.unitSize),
        cpuPrice: '0.00',
        memoryUnit: METRIC_UNIT_DEFAULTS.memory_byte_seconds.unit,
        memoryUnitSize: String(
            METRIC_UNIT_DEFAULTS.memory_byte_seconds.unitSize
        ),
        memoryPrice: '0.00',
        egressUnit: METRIC_UNIT_DEFAULTS.egress_bytes.unit,
        egressUnitSize: String(METRIC_UNIT_DEFAULTS.egress_bytes.unitSize),
        egressPrice: '0.00',
        storageUnit: METRIC_UNIT_DEFAULTS.storage_byte_seconds.unit,
        storageUnitSize: String(
            METRIC_UNIT_DEFAULTS.storage_byte_seconds.unitSize
        ),
        storagePrice: '0.00',
    }
}

/** One row of the four-rate editor. */
function RateFields({
    metric,
    unit,
    unitSize,
    price,
    onUnit,
    onUnitSize,
    onPrice,
    unitError,
    unitSizeError,
    priceError,
    note,
}: {
    metric: BillingMetric
    unit: string
    unitSize: string
    price: string
    onUnit: (value: string) => void
    onUnitSize: (value: string) => void
    onPrice: (value: string) => void
    unitError?: string
    unitSizeError?: string
    priceError?: string
    note?: string
}) {
    return (
        <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">
                {METRIC_LABELS[metric]}
            </legend>
            <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Unit label" error={unitError} required>
                    <TextInput
                        value={unit}
                        onChange={(event) => {
                            onUnit(event.target.value)
                        }}
                        placeholder="core-hour"
                    />
                </Field>
                <Field
                    label="Unit size"
                    hint="Base units in one unit."
                    error={unitSizeError}
                    required
                >
                    <TextInput
                        value={unitSize}
                        inputMode="numeric"
                        onChange={(event) => {
                            onUnitSize(event.target.value)
                        }}
                    />
                </Field>
                <Field
                    label="Price per unit"
                    hint="In major units."
                    error={priceError}
                    required
                >
                    <TextInput
                        value={price}
                        inputMode="decimal"
                        onChange={(event) => {
                            onPrice(event.target.value)
                        }}
                    />
                </Field>
            </div>
            {note === undefined ? null : (
                <p className="text-muted-foreground text-sm">{note}</p>
            )}
        </fieldset>
    )
}

/**
 * Create a draft price sheet. Rates are immutable once a sheet exists, so a new
 * rate card is always a new version: the form starts from the latest version's
 * number and every default unit.
 */
export function PriceSheetSheet({
    sheets,
    currency,
    currencies,
    onClose,
}: {
    sheets: readonly BillingPriceSheet[]
    currency: string
    currencies: readonly string[]
    onClose: () => void
}) {
    const create = useCreatePriceSheet()

    const form = useFormState<PriceSheetValues>({
        initial: initialValues(sheets, currency),
        rules: {
            name: [rules.required('Enter a name for the sheet')],
            cpuUnit: [rules.required('Enter the unit label')],
            memoryUnit: [rules.required('Enter the unit label')],
            egressUnit: [rules.required('Enter the unit label')],
            storageUnit: [rules.required('Enter the unit label')],
        },
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Create a draft price sheet"
            description="A sheet is a versioned rate card. Creating it as a draft prices nothing until it is activated, and an active sheet is never edited in place."
            submitLabel="Create draft"
            pending={create.pending}
            onSubmit={form.submit((values) => {
                const errors: Record<string, string> = {}
                const rates: BillingRate[] = []
                const rows: readonly {
                    metric: BillingMetric
                    unit: string
                    unitSize: string
                    price: string
                    keys: readonly [string, string, string]
                }[] = [
                    {
                        metric: 'cpu_core_seconds',
                        unit: values.cpuUnit,
                        unitSize: values.cpuUnitSize,
                        price: values.cpuPrice,
                        keys: ['cpuUnit', 'cpuUnitSize', 'cpuPrice'],
                    },
                    {
                        metric: 'memory_byte_seconds',
                        unit: values.memoryUnit,
                        unitSize: values.memoryUnitSize,
                        price: values.memoryPrice,
                        keys: ['memoryUnit', 'memoryUnitSize', 'memoryPrice'],
                    },
                    {
                        metric: 'egress_bytes',
                        unit: values.egressUnit,
                        unitSize: values.egressUnitSize,
                        price: values.egressPrice,
                        keys: ['egressUnit', 'egressUnitSize', 'egressPrice'],
                    },
                    {
                        metric: 'storage_byte_seconds',
                        unit: values.storageUnit,
                        unitSize: values.storageUnitSize,
                        price: values.storagePrice,
                        keys: [
                            'storageUnit',
                            'storageUnitSize',
                            'storagePrice',
                        ],
                    },
                ]

                for (const row of rows) {
                    const unitSize = Number(row.unitSize)
                    const priceMinor = parseMajorAmount(
                        row.price,
                        values.currency
                    )
                    if (!Number.isInteger(unitSize) || unitSize <= 0) {
                        errors[row.keys[1]] =
                            'Use a whole number of base units, above zero'
                    }
                    if (priceMinor === null) {
                        errors[row.keys[2]] =
                            'Enter a price like 0.05; zero is allowed'
                    }
                    if (
                        errors[row.keys[1]] === undefined &&
                        errors[row.keys[2]] === undefined &&
                        priceMinor !== null
                    ) {
                        rates.push({
                            metric: row.metric,
                            unit: row.unit.trim(),
                            unitSize,
                            priceMinor,
                        })
                    }
                }

                if (Object.keys(errors).length > 0) {
                    form.setServerErrors(errors)
                    return
                }

                create.mutate(
                    {
                        version:
                            sheets.reduce(
                                (max, sheet) => Math.max(max, sheet.version),
                                0
                            ) + 1,
                        name: values.name.trim(),
                        currency: values.currency,
                        rates,
                    },
                    { onSuccess: onClose }
                )
            })}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" error={form.error('name')} required>
                    <TextInput {...form.bind('name')} autoComplete="off" />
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

            <RateFields
                metric="cpu_core_seconds"
                unit={form.values.cpuUnit}
                unitSize={form.values.cpuUnitSize}
                price={form.values.cpuPrice}
                onUnit={(value) => {
                    form.set('cpuUnit', value)
                }}
                onUnitSize={(value) => {
                    form.set('cpuUnitSize', value)
                }}
                onPrice={(value) => {
                    form.set('cpuPrice', value)
                }}
                unitError={form.error('cpuUnit')}
                unitSizeError={form.error('cpuUnitSize')}
                priceError={form.error('cpuPrice')}
            />
            <RateFields
                metric="memory_byte_seconds"
                unit={form.values.memoryUnit}
                unitSize={form.values.memoryUnitSize}
                price={form.values.memoryPrice}
                onUnit={(value) => {
                    form.set('memoryUnit', value)
                }}
                onUnitSize={(value) => {
                    form.set('memoryUnitSize', value)
                }}
                onPrice={(value) => {
                    form.set('memoryPrice', value)
                }}
                unitError={form.error('memoryUnit')}
                unitSizeError={form.error('memoryUnitSize')}
                priceError={form.error('memoryPrice')}
            />
            <RateFields
                metric="egress_bytes"
                unit={form.values.egressUnit}
                unitSize={form.values.egressUnitSize}
                price={form.values.egressPrice}
                onUnit={(value) => {
                    form.set('egressUnit', value)
                }}
                onUnitSize={(value) => {
                    form.set('egressUnitSize', value)
                }}
                onPrice={(value) => {
                    form.set('egressPrice', value)
                }}
                unitError={form.error('egressUnit')}
                unitSizeError={form.error('egressUnitSize')}
                priceError={form.error('egressPrice')}
            />
            <RateFields
                metric="storage_byte_seconds"
                unit={form.values.storageUnit}
                unitSize={form.values.storageUnitSize}
                price={form.values.storagePrice}
                onUnit={(value) => {
                    form.set('storageUnit', value)
                }}
                onUnitSize={(value) => {
                    form.set('storageUnitSize', value)
                }}
                onPrice={(value) => {
                    form.set('storagePrice', value)
                }}
                unitError={form.error('storageUnit')}
                unitSizeError={form.error('storageUnitSize')}
                priceError={form.error('storagePrice')}
                note="Storage is not rated from metering: the collector stores a maximum byte count, not byte-seconds, so a storage rate has no measured quantity to multiply."
            />
        </FormSheet>
    )
}
