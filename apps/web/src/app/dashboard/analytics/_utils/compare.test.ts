import { describe, expect, it } from 'vitest'

import { compareToPrevious } from './compare'

describe('compareToPrevious', () => {
    it('says "no prior data" instead of −100% when the baseline is zero', () => {
        expect(compareToPrevious(12, 0)).toEqual({ kind: 'no-prior' })
        expect(compareToPrevious(12, null)).toEqual({ kind: 'no-prior' })
        expect(compareToPrevious(0, undefined)).toEqual({ kind: 'no-prior' })
    })
    it('reports a real change as a signed direction and magnitude', () => {
        expect(compareToPrevious(112, 100)).toEqual({
            kind: 'change',
            percent: 12,
            direction: 'up',
        })
        expect(compareToPrevious(80, 100)).toEqual({
            kind: 'change',
            percent: 20,
            direction: 'down',
        })
    })
    it('reports equality without a percentage', () => {
        expect(compareToPrevious(38, 38)).toEqual({ kind: 'unchanged' })
    })
})
