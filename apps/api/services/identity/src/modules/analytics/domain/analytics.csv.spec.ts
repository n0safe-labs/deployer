import { describe, expect, it } from 'vitest'

import { csvOfReportContent } from './analytics.csv'

describe('csvOfReportContent', () => {
    it('uses the union of section columns and leaves gaps blank', () => {
        const csv = csvOfReportContent({
            resourceUsage: [{ timestamp: 't1', cpu: 10 }],
            deploymentAnalytics: [{ timestamp: 't1', deploymentsCount: 1 }],
        })

        const [header, usage, deployment] = csv.trim().split(/\r?\n/)
        expect(header).toBe(
            'section,timestamp,cpu,deploymentsCount'
        )
        expect(usage).toBe('resourceUsage,t1,10,')
        expect(deployment).toBe('deploymentAnalytics,t1,,1')
    })

    it('quotes commas, quotes and newlines so the file stays parseable', () => {
        const csv = csvOfReportContent({
            serviceHealth: [{ message: 'a,"b"\nc' }],
        })

        expect(csv).toContain('"a,""b""\nc"')
    })

    it('returns a header-only file for content with no section arrays', () => {
        expect(csvOfReportContent(null)).toBe('section\r\n')
    })
})
