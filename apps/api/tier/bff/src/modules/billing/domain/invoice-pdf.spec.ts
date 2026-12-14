import { describe, expect, it } from 'vitest'

import { renderInvoicePdf, type InvoicePdfDocument } from './invoice-pdf'

function document(
    overrides: Partial<InvoicePdfDocument> = {}
): InvoicePdfDocument {
    return {
        number: 'INV-2026-ABC123',
        status: 'open',
        currency: 'usd',
        periodStart: '2026-12-01T00:00:00.000Z',
        periodEnd: '2027-01-01T00:00:00.000Z',
        issuedAt: '2026-12-02T00:00:00.000Z',
        dueAt: '2027-01-01T00:00:00.000Z',
        seller: {
            name: 'Seller Co',
            taxId: 'SELLER-TAX-1',
            addressText: 'street: 1 Way',
            email: null,
        },
        buyer: {
            name: 'Acme',
            taxId: 'BUYER-TAX-1',
            addressText: null,
            email: 'billing@acme.test',
        },
        lines: [
            {
                description: 'Platform / production - CPU',
                quantity: 3600,
                unit: 'core-hour',
                unitPriceMinor: 1000,
                amountMinor: 1000,
                currency: 'usd',
            },
        ],
        subtotalMinor: 1000,
        taxMinor: 200,
        taxRateBps: 2000,
        taxReverseCharge: false,
        totalMinor: 1200,
        amountPaidMinor: 0,
        amountDueMinor: 1200,
        notes: null,
        ...overrides,
    }
}

describe('renderInvoicePdf', () => {
    it('renders real PDF bytes carrying number, both tax ids and totals', () => {
        const buffer = renderInvoicePdf(document())
        const text = buffer.toString('latin1')

        expect(buffer.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
        expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
        expect(text).toContain('INVOICE INV-2026-ABC123')
        expect(text).toContain('Tax ID: SELLER-TAX-1')
        expect(text).toContain('Tax ID: BUYER-TAX-1')
        expect(text).toContain('10.00 USD')
        expect(text).toContain('Total: 12.00 USD')
    })

    it('points its xref table at real object offsets', () => {
        const buffer = renderInvoicePdf(document())
        const text = buffer.toString('latin1')
        const marker = text.lastIndexOf('startxref\n')
        const start = Number(
            text.slice(marker + 'startxref\n'.length).split('\n')[0]
        )

        expect(Number.isInteger(start)).toBe(true)
        expect(text.slice(start, start + 4)).toBe('xref')
        const firstObject = text.indexOf('1 0 obj')
        expect(firstObject).toBeGreaterThan(0)
    })

    it('paginates long invoices instead of truncating them', () => {
        const lines = Array.from({ length: 120 }, (_, index) => ({
            description: `Line ${String(index + 1)}`,
            quantity: 1,
            unit: 'unit',
            unitPriceMinor: 100,
            amountMinor: 100,
            currency: 'usd',
        }))
        const buffer = renderInvoicePdf(document({ lines }))
        const text = buffer.toString('latin1')

        expect(text).toContain('/Type /Page')
        expect(text).toContain('Line 120')
        expect(text).toContain('Total: 12.00 USD')
    })
})
