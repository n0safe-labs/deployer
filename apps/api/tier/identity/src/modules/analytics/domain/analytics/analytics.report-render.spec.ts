import { describe, expect, it } from 'vitest'

import { csvOfReportContent } from './analytics.csv'
import { pdfOfReportContent, renderReportFile } from './analytics.report-render'

const CONTENT = {
    deploymentAnalytics: [
        { timestamp: '2026-12-01T00:00:00.000Z', deploymentsCount: 2 },
        { timestamp: '2026-12-02T00:00:00.000Z', deploymentsCount: 1 },
    ],
}

describe('report rendering', () => {
    it('renders CSV through the existing section writer', () => {
        const rendered = renderReportFile({
            format: 'csv',
            content: CONTENT,
            title: 'Weekly',
            baseName: 'weekly',
        })
        expect(rendered.filename).toBe('weekly.csv')
        expect(rendered.mediaType).toContain('text/csv')
        expect(rendered.text).toBe(csvOfReportContent(CONTENT))
        expect(rendered.sizeBytes).toBeGreaterThan(0)
    })

    it('renders a valid PDF with a trailer and xref', () => {
        const pdf = pdfOfReportContent(CONTENT, 'Weekly report')
        expect(pdf.startsWith('%PDF-1.4')).toBe(true)
        expect(pdf).toContain('/Type /Catalog')
        expect(pdf).toContain('Weekly report')
        expect(pdf).toContain('deploymentAnalytics')
        expect(pdf).toContain('startxref')
        expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true)
        const rendered = renderReportFile({
            format: 'pdf',
            content: CONTENT,
            title: 'Weekly report',
            baseName: 'weekly',
        })
        expect(rendered.filename).toBe('weekly.pdf')
        expect(rendered.mediaType).toBe('application/pdf')
        expect(rendered.text).toBe(pdf)
    })

    it('keeps JSON available for an explicit caller', () => {
        const rendered = renderReportFile({
            format: 'json',
            content: CONTENT,
            title: 'Weekly',
            baseName: 'weekly',
        })
        expect(JSON.parse(rendered.text)).toEqual(CONTENT)
    })
})
