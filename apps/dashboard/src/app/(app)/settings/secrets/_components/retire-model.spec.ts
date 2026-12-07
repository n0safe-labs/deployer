import { describe, expect, it } from 'vitest'

import { retireBlock, retireBlockText } from './retire-model'

const data = {
    byGeneration: [
        { generation: 2, rows: 3 },
        { generation: 1, rows: 0 },
    ],
    legacy: 0,
    plaintext: 0,
}

describe('retireBlock', () => {
    it('waits while counting and blocks when the count cannot be read', () => {
        expect(
            retireBlock(2, { pending: true, failed: false, data: undefined })
        ).toEqual({
            kind: 'counting',
        })
        expect(
            retireBlock(2, { pending: false, failed: true, data: undefined })
        ).toEqual({
            kind: 'unreadable',
        })
    })

    it('blocks while values are still sealed under the generation', () => {
        expect(retireBlock(2, { pending: false, failed: false, data })).toEqual(
            {
                kind: 'sealed',
                rows: 3,
            }
        )
    })

    it('allows a generation with nothing left, or one that is not in the count', () => {
        expect(
            retireBlock(1, { pending: false, failed: false, data })
        ).toBeNull()
        expect(
            retireBlock(9, { pending: false, failed: false, data })
        ).toBeNull()
    })
})

describe('retireBlockText', () => {
    it('names the count and the way out', () => {
        expect(retireBlockText({ kind: 'sealed', rows: 1 }, 2)).toContain(
            '1 stored value is'
        )
    })
})
