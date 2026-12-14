import { describe, expect, it } from 'vitest'

import type { BillingReconciliationLine } from '@deployer/bff-contracts/modules/billing'

import {
    budgetState,
    budgetUtilizationBps,
    csvDownloadName,
    currencyExponent,
    decodePdfFileText,
    formatMinor,
    invoiceStatusTone,
    majorInputFromMinor,
    manualInstructions,
    missingTaxIdentityFromUnknown,
    parseMajorAmount,
    pdfDownloadName,
    planChangeExceedsFromUnknown,
    planChangeRefusalCodeFromUnknown,
    providerConfiguredLabel,
    reconciliationRateLabel,
    reconciliationWindowLabel,
    showbackRowLabel,
    subscriptionStatusTone,
} from './model'

describe('currencyExponent', () => {
    it('follows the contract map, case-insensitively', () => {
        expect(currencyExponent('usd')).toBe(2)
        expect(currencyExponent('JPY')).toBe(0)
        expect(currencyExponent('kwd')).toBe(3)
    })

    it('uses the ISO default of 2 for a currency the map does not list', () => {
        expect(currencyExponent('sek')).toBe(2)
    })
})

describe('formatMinor', () => {
    it('renders integer minor units with exactly the currency exponent', () => {
        expect(formatMinor(1234, 'usd')).toBe('$12.34')
        expect(formatMinor(1, 'usd')).toBe('$0.01')
        expect(formatMinor(0, 'usd')).toBe('$0.00')
        expect(formatMinor(999_999_999_999, 'usd')).toBe('$9,999,999,999.99')
    })

    it('renders a zero-decimal currency without a fractional part', () => {
        expect(formatMinor(1500, 'jpy')).toBe('¥1,500')
        expect(formatMinor(0, 'jpy')).toBe('¥0')
    })

    it('renders a three-decimal currency with three digits', () => {
        expect(formatMinor(1_234_567, 'kwd')).toContain('1,234.567')
    })

    it('keeps null as null: an unpriced figure is not zero', () => {
        expect(formatMinor(null, 'usd')).toBeNull()
    })

    it('formats a negative amount without losing the sign', () => {
        expect(formatMinor(-1234, 'usd')).toBe('-$12.34')
    })
})

describe('majorInputFromMinor', () => {
    it('round-trips through parseMajorAmount with the currency exponent', () => {
        expect(majorInputFromMinor(1234, 'usd')).toBe('12.34')
        expect(parseMajorAmount(majorInputFromMinor(1234, 'usd'), 'usd')).toBe(
            1234
        )
        expect(majorInputFromMinor(1200, 'jpy')).toBe('1200')
        expect(majorInputFromMinor(0, 'usd')).toBe('0.00')
    })
})

describe('parseMajorAmount', () => {
    it('converts major units to integer minor units', () => {
        expect(parseMajorAmount('12.34', 'usd')).toBe(1234)
        expect(parseMajorAmount('12.3', 'usd')).toBe(1230)
        expect(parseMajorAmount('12', 'usd')).toBe(1200)
        expect(parseMajorAmount('1,234.56', 'usd')).toBe(123456)
    })

    it('rounds an extra decimal half-up and never returns a fraction', () => {
        expect(parseMajorAmount('12.345', 'usd')).toBe(1235)
        expect(parseMajorAmount('12.344', 'usd')).toBe(1234)
        expect(parseMajorAmount('12.5', 'jpy')).toBe(13)
        expect(parseMajorAmount('12.4', 'jpy')).toBe(12)
    })

    it('treats an unparseable or negative value as no amount', () => {
        expect(parseMajorAmount('', 'usd')).toBeNull()
        expect(parseMajorAmount('abc', 'usd')).toBeNull()
        expect(parseMajorAmount('-1.00', 'usd')).toBeNull()
        expect(parseMajorAmount('1.2.3', 'usd')).toBeNull()
    })
})

describe('budgetUtilizationBps', () => {
    it('is observed over amount in basis points', () => {
        expect(budgetUtilizationBps(5000, 10_000)).toBe(5000)
        expect(budgetUtilizationBps(15_000, 10_000)).toBe(15_000)
    })

    it('is null when the observation is missing or the amount is zero', () => {
        expect(budgetUtilizationBps(null, 10_000)).toBeNull()
        expect(budgetUtilizationBps(500, 0)).toBeNull()
    })
})

describe('budgetState', () => {
    it('is not_checked, never under, when the observation is missing', () => {
        expect(budgetState(null, 10_000, [50, 80])).toBe('not_checked')
        expect(budgetState(null, 10_000, [100])).not.toBe('under')
    })

    it('is under below the first threshold', () => {
        expect(budgetState(0, 10_000, [50, 80])).toBe('under')
        expect(budgetState(4_999, 10_000, [50, 80])).toBe('under')
    })

    it('is warning at the highest threshold and before 100 %', () => {
        expect(budgetState(5_000, 10_000, [50, 80])).toBe('warning')
        expect(budgetState(8_000, 10_000, [50, 80])).toBe('warning')
        expect(budgetState(9_999, 10_000, [50, 80])).toBe('warning')
    })

    it('is exceeded at 100 % and above', () => {
        expect(budgetState(10_000, 10_000, [50, 80])).toBe('exceeded')
        expect(budgetState(12_000, 10_000, [50, 80])).toBe('exceeded')
    })

    it('handles a zero budget without dividing by it', () => {
        expect(budgetState(0, 0, [50])).toBe('under')
        expect(budgetState(1, 0, [50])).toBe('exceeded')
    })
})

describe('showbackRowLabel', () => {
    it('appends a real environment and drops the every-environment marker', () => {
        expect(
            showbackRowLabel({
                label: 'web',
                projectName: 'web',
                environment: 'production',
            })
        ).toBe('web · production')
        expect(
            showbackRowLabel({
                label: 'web',
                projectName: 'web',
                environment: '*',
            })
        ).toBe('web')
        expect(
            showbackRowLabel({
                label: 'web',
                projectName: 'web',
                environment: null,
            })
        ).toBe('web')
    })

    it('falls back to the project name when the server label is empty', () => {
        expect(
            showbackRowLabel({
                label: ' ',
                projectName: 'api',
                environment: null,
            })
        ).toBe('api')
        expect(
            showbackRowLabel({
                label: '',
                projectName: null,
                environment: null,
            })
        ).toBe('Unassigned')
    })
})

describe('invoiceStatusTone', () => {
    it('is live only for paid and a fault for a failed collection', () => {
        expect(invoiceStatusTone('paid')).toBe('live')
        expect(invoiceStatusTone('past_due')).toBe('fault')
        expect(invoiceStatusTone('uncollectible')).toBe('fault')
    })

    it('keeps every other standing neutral', () => {
        expect(invoiceStatusTone('draft')).toBe('idle')
        expect(invoiceStatusTone('open')).toBe('idle')
        expect(invoiceStatusTone('void')).toBe('idle')
    })
})

describe('subscriptionStatusTone', () => {
    it('marks an active plan live, failures faulty and setup in motion', () => {
        expect(subscriptionStatusTone('active')).toBe('live')
        expect(subscriptionStatusTone('past_due')).toBe('fault')
        expect(subscriptionStatusTone('unpaid')).toBe('fault')
        expect(subscriptionStatusTone('incomplete')).toBe('motion')
        expect(subscriptionStatusTone('canceled')).toBe('idle')
    })
})

describe('providerConfiguredLabel', () => {
    it('says manual mode takes no payment in the console', () => {
        expect(providerConfiguredLabel('manual', true)).toContain(
            'No payment is taken in the console'
        )
    })

    it('names a configured provider and explains an unconfigured one', () => {
        expect(providerConfiguredLabel('stripe', true)).toBe(
            'Stripe is configured.'
        )
        expect(providerConfiguredLabel('stripe', false)).toContain(
            'no provider key is configured'
        )
    })
})

describe('manualInstructions', () => {
    it('is null for a provider-hosted checkout', () => {
        expect(
            manualInstructions({ manual: false, instructions: null })
        ).toBeNull()
    })

    it('uses the provider instructions when present', () => {
        expect(
            manualInstructions({
                manual: true,
                instructions:
                    'Pay by bank transfer and reply with the reference.',
            })
        ).toBe('Pay by bank transfer and reply with the reference.')
    })

    it('states that no payment was taken when there are no instructions', () => {
        expect(
            manualInstructions({ manual: true, instructions: null })
        ).toContain('no payment was taken by the platform')
    })
})

describe('csvDownloadName', () => {
    it('keeps a returned CSV name', () => {
        expect(csvDownloadName('showback-2026-01.csv')).toBe(
            'showback-2026-01.csv'
        )
    })

    it('adds the extension when the API omitted it', () => {
        expect(csvDownloadName('showback')).toBe('showback.csv')
    })

    it('strips directories and unsafe characters', () => {
        expect(csvDownloadName('../../etc/passwd')).toBe('passwd.csv')
        expect(csvDownloadName('invoice 0142.csv')).toBe('invoice-0142.csv')
    })

    it('falls back when there is no name at all', () => {
        expect(csvDownloadName(null)).toBe('billing-export.csv')
        expect(csvDownloadName('', 'showback')).toBe('showback.csv')
    })
})

describe('pdfDownloadName and decodePdfFileText', () => {
    it('forces the .pdf extension and strips directories', () => {
        expect(pdfDownloadName('invoice INV-1')).toBe('invoice-INV-1.pdf')
        expect(pdfDownloadName('../../etc/passwd.pdf')).toBe('passwd.pdf')
        expect(pdfDownloadName(null)).toBe('invoice.pdf')
    })

    it('decodes a base64 payload and leaves a raw %PDF payload intact', () => {
        const fromBase64 = decodePdfFileText('JVBERi0xLjc=')
        expect(new TextDecoder().decode(fromBase64)).toBe('%PDF-1.7')
        const raw = decodePdfFileText('%PDF-1.7\nbody')
        expect(new TextDecoder().decode(raw)).toBe('%PDF-1.7\nbody')
    })
})

describe('planChangeExceedsFromUnknown', () => {
    it('names seats/services/storage current vs limit from the CONFLICT payload', () => {
        const exceeds = planChangeExceedsFromUnknown({
            data: {
                refusalCode: 'below_current_usage',
                exceeding: [
                    { kind: 'seats', current: 25, limit: 10 },
                    { kind: 'storage', current: 500, limit: 100 },
                ],
            },
        })
        expect(exceeds).toHaveLength(2)
        expect(exceeds[0]).toMatchObject({
            kind: 'seats',
            current: 25,
            limit: 10,
        })
        expect(exceeds[1]).toMatchObject({
            kind: 'storage',
            current: 500,
            limit: 100,
        })
    })

    it('is empty when the reply names no blocker with both figures', () => {
        expect(planChangeExceedsFromUnknown({ message: 'no' })).toEqual([])
        expect(planChangeExceedsFromUnknown(null)).toEqual([])
        expect(
            planChangeExceedsFromUnknown({ code: 'usage_not_checked' })
        ).toEqual([])
    })

    it('reads the refusal code beside the exceeding list', () => {
        expect(
            planChangeRefusalCodeFromUnknown({
                data: { refusalCode: 'usage_not_checked' },
            })
        ).toBe('usage_not_checked')
        expect(
            planChangeRefusalCodeFromUnknown({ data: { code: 'CONFLICT' } })
        ).toBeNull()
    })
})

describe('missingTaxIdentityFromUnknown', () => {
    it('returns the exact setting the backend named in the payload', () => {
        expect(
            missingTaxIdentityFromUnknown({
                data: {
                    code: 'FAILED_DEPENDENCY',
                    missingSetting: 'billing_account.tax_id',
                    message: 'Invoice tax identity is not configured',
                },
            })
        ).toEqual({
            code: 'FAILED_DEPENDENCY',
            missingSetting: 'billing_account.tax_id',
            message: 'Invoice tax identity is not configured',
        })
    })

    it('falls back to the seller key named in the message', () => {
        expect(
            missingTaxIdentityFromUnknown({
                message:
                    'Invoice tax identity is not configured: billing.seller.taxId is missing',
            })?.missingSetting
        ).toBe('billing.seller.taxId')
    })

    it('is null when no missing setting is named', () => {
        expect(missingTaxIdentityFromUnknown({ code: 'OTHER' })).toBeNull()
        expect(missingTaxIdentityFromUnknown(null)).toBeNull()
    })
})

describe('reconciliation labels', () => {
    const line: BillingReconciliationLine = {
        invoiceLineId: '8f2c6f04-0000-4000-8000-000000000001',
        description: 'CPU core-seconds',
        kind: 'usage',
        meteredQuantity: 3600,
        unit: 'core-seconds',
        rateMinorPerUnit: 12,
        unitSize: 3600,
        priceSheetRef: 'price_sheet:sheet-1/rate:cpu',
        window: {
            from: '2026-12-01T00:00:00.000Z',
            to: '2026-12-31T00:00:00.000Z',
        },
        arithmetic: '3600 core-seconds / 3600 × $0.12',
        amountMinor: 12,
        computedAmountMinor: 12,
        status: 'explained',
        reason: null,
    }

    it('formats the applied rate and the window without inventing either', () => {
        expect(reconciliationRateLabel(line, 'usd')).toBe('$0.12 per 3600')
        expect(reconciliationWindowLabel(line)).toBe('2026-12-01 → 2026-12-31')
    })

    it('keeps a null rate null for a line with no metered dimension', () => {
        expect(
            reconciliationRateLabel(
                { ...line, rateMinorPerUnit: null, unitSize: null },
                'usd'
            )
        ).toBeNull()
    })
})
