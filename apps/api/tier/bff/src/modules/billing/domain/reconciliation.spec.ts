import { describe, expect, it } from 'vitest'

import type { BillingInvoiceLine } from '@deployer/bff-contracts/modules/billing'
import type { MeteringBucket } from '@deployer/runtime-contracts'

import { PROJECT, SERVICE, meteringBucket } from '../testing/billing.fakes'

import { reconcileInvoice, type ReconciliationInput } from './reconciliation'

const LINE_ID = 'line-1'

function line(overrides: Partial<BillingInvoiceLine> = {}): BillingInvoiceLine {
    return {
        id: LINE_ID,
        kind: 'usage',
        description: 'Platform / production - CPU',
        metric: 'cpu_core_seconds',
        quantity: 3600,
        unit: 'core-hour',
        unitSize: 3600,
        unitPriceMinor: 1_000_000,
        amountMinor: 1_000_000,
        currency: 'usd',
        projectId: PROJECT,
        environment: 'production',
        costCentreId: null,
        ...overrides,
    }
}

function bucket(overrides: Record<string, unknown> = {}): MeteringBucket {
    return meteringBucket(overrides) as MeteringBucket
}

function input(
    overrides: Partial<ReconciliationInput> = {}
): ReconciliationInput {
    return {
        invoice: {
            id: '55555555-5555-4555-8555-555555555555',
            number: 'INV-2026-ABC123',
            currency: 'usd',
            periodStart: new Date('2026-12-01T00:00:00.000Z'),
            periodEnd: new Date('2027-01-01T00:00:00.000Z'),
            priceSheetId: 'sheet-1',
            subtotalMinor: 1_000_000,
            taxRateBps: 0,
            taxBehavior: 'exclusive',
        },
        lines: [line()],
        buckets: [bucket()],
        sheets: [
            {
                id: 'sheet-1',
                currency: 'usd',
                effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
                effectiveTo: null,
                rates: [
                    {
                        metric: 'cpu_core_seconds',
                        unitSize: 3600,
                        priceMinor: 1_000_000,
                    },
                ],
            },
        ],
        generatedAt: new Date('2026-12-13T00:00:00.000Z'),
        ...overrides,
    }
}

describe('reconcileInvoice', () => {
    it('explains a usage line when metering, quantity and amount all replay', () => {
        const result = reconcileInvoice(input())

        expect(result.fullyReconciled).toBe(true)
        expect(result.lines[0]?.status).toBe('explained')
        expect(result.lines[0]?.meteredQuantity).toBe(3600)
        expect(result.lines[0]?.computedAmountMinor).toBe(1_000_000)
        expect(result.lines[0]?.arithmetic).toContain('3600 cpu_core_seconds')
        expect(result.lines[0]?.reason).toBeNull()
    })

    it('reports no matching metering rows instead of calling it reconciled', () => {
        const result = reconcileInvoice(input({ buckets: [] }))

        expect(result.fullyReconciled).toBe(false)
        expect(result.lines[0]?.status).toBe('unexplained')
        expect(result.lines[0]?.reason).toContain('no_matching_metering_rows')
    })

    it('names a quantity mismatch when metering sums differently', () => {
        const result = reconcileInvoice(
            input({ buckets: [bucket({ cpuCoreSeconds: 7200 })] })
        )

        expect(result.lines[0]?.status).toBe('unexplained')
        expect(result.lines[0]?.reason).toContain('quantity_mismatch')
        expect(result.lines[0]?.meteredQuantity).toBe(7200)
    })

    it('names an amount mismatch when the replayed price differs', () => {
        const result = reconcileInvoice(
            input({ lines: [line({ amountMinor: 999 })] })
        )

        expect(result.lines[0]?.status).toBe('unexplained')
        expect(result.lines[0]?.reason).toContain('amount_mismatch')
    })

    it('flags a rate that changed mid-window from another sheet', () => {
        const sheets: ReconciliationInput['sheets'] = [
            ...input().sheets,
            {
                id: 'sheet-2',
                currency: 'usd',
                effectiveFrom: new Date('2026-12-15T00:00:00.000Z'),
                effectiveTo: null,
                rates: [
                    {
                        metric: 'cpu_core_seconds',
                        unitSize: 3600,
                        priceMinor: 500_000,
                    },
                ],
            },
        ]
        const result = reconcileInvoice(input({ sheets }))

        expect(result.fullyReconciled).toBe(false)
        expect(result.lines[0]?.reason).toContain('rate_changed_mid_window')
    })

    it('explains the tax line from the header, and a subscription line never', () => {
        const result = reconcileInvoice(
            input({
                invoice: {
                    ...input().invoice,
                    subtotalMinor: 10_000,
                    taxRateBps: 2000,
                },
                lines: [
                    line({
                        id: LINE_ID,
                        amountMinor: 10_000,
                        unitPriceMinor: 10_000,
                        quantity: 1,
                        unitSize: 1,
                    }),
                    line({
                        id: 'line-2',
                        kind: 'tax',
                        metric: null,
                        quantity: 0,
                        unit: null,
                        unitSize: null,
                        unitPriceMinor: null,
                        amountMinor: 2000,
                    }),
                    line({
                        id: 'line-3',
                        kind: 'subscription',
                        metric: null,
                        quantity: 1,
                        unit: 'month',
                        unitSize: 1,
                        unitPriceMinor: 10_000,
                        amountMinor: 10_000,
                    }),
                ],
                buckets: [
                    bucket({
                        memoryByteSeconds: 0,
                        cpuCoreSeconds: 1,
                    }),
                ],
            })
        )

        const byId = new Map(result.lines.map((l) => [l.invoiceLineId, l]))
        expect(byId.get('line-2')?.status).toBe('explained')
        expect(byId.get('line-3')?.status).toBe('unexplained')
        expect(byId.get('line-3')?.reason).toContain('not_a_usage_line')
        expect(result.fullyReconciled).toBe(false)
    })

    it('cannot explain storage byte-seconds from a maximum byte count', () => {
        const result = reconcileInvoice({
            ...input(),
            lines: [
                line({
                    metric: 'storage_byte_seconds',
                    quantity: 123,
                    unitSize: 1,
                    unitPriceMinor: 1,
                    amountMinor: 123,
                }),
            ],
        })

        expect(result.lines[0]?.status).toBe('unexplained')
        expect(result.lines[0]?.reason).toContain(
            'storage_not_metered_as_byte_seconds'
        )
    })

    it('keeps the sample bucket shape honest for other environments', () => {
        const result = reconcileInvoice(
            input({
                buckets: [
                    bucket({ environment: 'staging', serviceId: SERVICE }),
                ],
            })
        )

        expect(result.lines[0]?.reason).toContain('no_matching_metering_rows')
    })
})
