import { describe, expect, it } from 'vitest'

import {
    checkVitalBudgets,
    DEFAULT_WEB_VITAL_BUDGETS,
    rateVital,
    summarizeVitals,
    type WebVitalSample,
} from './web-vitals'

function sample(
    name: WebVitalSample['name'],
    value: number,
    path = '/services'
): WebVitalSample {
    return {
        name,
        value,
        rating: rateVital(name, value),
        path,
        navigationType: 'navigate',
        at: 1,
    }
}

describe('web vitals', () => {
    it('rates a metric against the Core Web Vitals bands', () => {
        expect(rateVital('LCP', 1200)).toBe('good')
        expect(rateVital('LCP', 3000)).toBe('needs-improvement')
        expect(rateVital('LCP', 4500)).toBe('poor')
        expect(rateVital('CLS', 0.05)).toBe('good')
        expect(rateVital('CLS', 0.2)).toBe('needs-improvement')
        expect(rateVital('CLS', 0.4)).toBe('poor')
    })

    it('keeps the worst sample per route and metric', () => {
        const rows = summarizeVitals([
            sample('LCP', 1000),
            sample('LCP', 2600),
            sample('LCP', 1500, '/'),
            sample('CLS', 0.08),
        ])
        expect(
            rows.map((row) => `${row.path} ${row.name} ${String(row.value)}`)
        ).toEqual(['/ LCP 1500', '/services CLS 0.08', '/services LCP 2600'])
        expect(rows[2]?.samples).toBe(2)
    })

    it('reports only samples over their budget', () => {
        const violations = checkVitalBudgets(
            [
                sample('LCP', 1000),
                sample('LCP', 3000),
                sample('CLS', 0.5, '/releases'),
            ],
            DEFAULT_WEB_VITAL_BUDGETS
        )
        expect(violations).toEqual([
            {
                path: '/releases',
                name: 'CLS',
                value: 0.5,
                budget: 0.1,
                rating: 'poor',
            },
            {
                path: '/services',
                name: 'LCP',
                value: 3000,
                budget: 2500,
                rating: 'needs-improvement',
            },
        ])
    })
})
