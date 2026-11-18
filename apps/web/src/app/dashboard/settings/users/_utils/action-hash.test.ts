// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { actionHash } from './action-hash'

describe('actionHash', () => {
    it('matches the server canonicalisation', async () => {
        // sha256('user.delete\0abc'), computed with node:crypto — the API's implementation.
        expect(await actionHash('user.delete', 'abc')).toBe(
            'a3bf22f2593dba4344289fde844f895f2b536760794388634ece87d7725a3ba3'
        )
    })

    it('separates the parts, so concatenation is not a collision', async () => {
        expect(await actionHash('user.delete', 'ab', 'c')).not.toBe(
            await actionHash('user.delete', 'a', 'bc')
        )
    })
})
