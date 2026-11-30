import { describe, expect, it } from 'vitest'

import { contentShape } from '../Skeletons'

describe('contentShape', () => {
    it('reserves the literal block heights from the layout spec', () => {
        expect(contentShape('table', 6).height).toBe(36 + 6 * 40)
        expect(contentShape('cards').height).toBe(3 * 132)
        expect(contentShape('detail', 2).height).toBe(2 * (28 + 96))
        expect(contentShape('form', 3).height).toBe(3 * (28 + 96))
        expect(contentShape('lines', 8).height).toBe(8 * 24)
    })

    it('has a default size per shape and echoes the count it reserved', () => {
        expect(contentShape('table')).toEqual({
            shape: 'table',
            count: 6,
            height: 276,
        })
        expect(contentShape('cards', 9).count).toBe(3)
    })
})
