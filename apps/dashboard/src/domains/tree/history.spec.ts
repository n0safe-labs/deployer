import { describe, expect, it } from 'vitest'

import { popHistory, pushHistory } from './history'

describe('pushHistory', () => {
    it('puts the newest entry last', () => {
        expect(pushHistory([1, 2], 3)).toEqual([1, 2, 3])
    })

    it('drops the oldest entries beyond the limit', () => {
        // [1,2,3] + 4 = [1,2,3,4]; keep the last 3 -> [2,3,4]
        expect(pushHistory([1, 2, 3], 4, 3)).toEqual([2, 3, 4])
    })

    it('does not mutate its input', () => {
        const stack = [1]
        pushHistory(stack, 2)
        expect(stack).toEqual([1])
    })

    it('keeps 20 entries by default', () => {
        let stack: number[] = []
        for (let index = 1; index <= 25; index += 1)
            stack = pushHistory(stack, index)
        expect(stack).toHaveLength(20)
        expect(stack[0]).toBe(6)
        expect(stack[19]).toBe(25)
    })
})

describe('popHistory', () => {
    it('returns the newest entry and the rest', () => {
        expect(popHistory([1, 2, 3])).toEqual({ stack: [1, 2], entry: 3 })
    })

    it('returns nothing for an empty stack', () => {
        expect(popHistory([])).toEqual({ stack: [], entry: undefined })
    })
})
