import { describe, expect, it } from 'vitest'

import { setupClaimFromQuery } from './claim'

describe('setupClaimFromQuery', () => {
    it('reads the claim from a query string', () => {
        expect(setupClaimFromQuery('?claim=abc123')).toBe('abc123')
        expect(setupClaimFromQuery('x=1&claim=abc123')).toBe('abc123')
    })

    it('trims the value', () => {
        expect(setupClaimFromQuery('?claim=%20abc123%20')).toBe('abc123')
    })

    it('is null when there is no usable claim', () => {
        expect(setupClaimFromQuery('')).toBeNull()
        expect(setupClaimFromQuery('?claim=')).toBeNull()
        expect(setupClaimFromQuery('?claim=%20')).toBeNull()
        expect(setupClaimFromQuery('?other=1')).toBeNull()
    })
})
