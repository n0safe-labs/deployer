import { describe, expect, it } from 'vitest'

import { coerceGroupBy, foldBreakdown } from './breakdown'

const entry = (key: string, deploymentsCount: number, rollbackCount = 0) => ({
    key,
    deploymentsCount,
    rollbackCount,
})

describe('coerceGroupBy', () => {
    it('accepts only the two declared dimensions', () => {
        expect(coerceGroupBy('service')).toBe('service')
        expect(coerceGroupBy('project')).toBe('project')
    })
    it('treats anything else as no breakdown', () => {
        expect(coerceGroupBy(null)).toBe('none')
        expect(coerceGroupBy('node')).toBe('none')
    })
})

describe('foldBreakdown', () => {
    it('passes a short list through unchanged', () => {
        const rows = foldBreakdown([entry('api', 3), entry('web', 1)])
        expect(rows.map((r) => r.key)).toEqual(['api', 'web'])
        expect(rows.every((r) => !r.other)).toBe(true)
    })

    it('shows six keys by name rather than hiding one behind "Other · 1"', () => {
        const rows = foldBreakdown(
            Array.from({ length: 6 }, (_, i) => entry(`s${String(i)}`, 6 - i))
        )
        expect(rows).toHaveLength(6)
        expect(rows.some((r) => r.other)).toBe(false)
    })

    it('folds a longer tail into one aggregate Other row', () => {
        const rows = foldBreakdown(
            Array.from({ length: 9 }, (_, i) =>
                entry(`s${String(i)}`, 9 - i, i)
            )
        )
        const other = rows.at(-1)
        expect(rows).toHaveLength(6)
        expect(other).toEqual({
            key: 'Other',
            // keys s5..s8 → 4 + 3 + 2 + 1
            deployments: 10,
            rollbacks: 5 + 6 + 7 + 8,
            other: true,
        })
    })
})
