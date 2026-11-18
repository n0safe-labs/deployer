import { describe, expect, it } from 'vitest'

import { readingOf } from './reading'

const runs = (success: number, failed: number) => [
    ...Array.from({ length: success }, (_, i) => ({
        id: `ok-${String(i)}`,
        serviceName: 'api',
        status: 'success',
        createdAt: '2026-10-01T05:00:00Z',
    })),
    ...Array.from({ length: failed }, (_, i) => ({
        id: `bad-${String(i)}`,
        serviceName: 'api',
        status: 'failed',
        createdAt: '2026-10-01T05:00:00Z',
    })),
]

const base = {
    total: 12,
    rollbacks: 1,
    rangeLabel: 'Last 7 days',
    bucketWords: 'one hour',
}

describe('analytics reading sentence', () => {
    it('states every figure with a unit and the bucket in words', () => {
        const text = readingOf({
            ...base,
            runs: runs(6, 2),
            compare: 'none',
            previousRuns: undefined,
        })
        expect(text).toContain('12 runs')
        expect(text).toContain('75% success of 8 finished runs')
        expect(text).toContain('1 rollback')
        expect(text).toContain('Last 7 days, per one hour, UTC')
    })

    it('withholds the rate below five finished runs', () => {
        const text = readingOf({
            ...base,
            runs: runs(1, 2),
            compare: 'none',
            previousRuns: undefined,
        })
        expect(text).toContain('3 finished runs — too few for a rate')
        expect(text).not.toContain('%')
    })

    it('prints a delta only when the previous window was carried', () => {
        const none = readingOf({
            ...base,
            runs: runs(6, 2),
            compare: 'previous',
            previousRuns: undefined,
        })
        expect(none).not.toContain('previous period')

        const delta = readingOf({
            ...base,
            runs: runs(6, 2),
            compare: 'previous',
            previousRuns: 10,
        })
        expect(delta).toContain('up 20% vs the previous period (10 runs)')
    })

    it('never fabricates −100% from a zero baseline', () => {
        const text = readingOf({
            ...base,
            runs: runs(6, 2),
            compare: 'previous',
            previousRuns: 0,
        })
        expect(text).toContain('no runs in the previous period')
        expect(text).not.toContain('-100')
    })
})
