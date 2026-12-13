import { describe, expect, it } from 'vitest'

import { hashSecretValue, parseSecretReference } from './secret-reference'

describe('secret references', () => {
    it('accepts exactly one lowercase segment', () => {
        expect(parseSecretReference('secret://api-key')).toEqual({
            name: 'api-key',
        })
        expect(parseSecretReference('secret://a.b_c-1')).toEqual({
            name: 'a.b_c-1',
        })
    })

    it('rejects multi-segment and malformed refs', () => {
        expect(parseSecretReference('secret://provider/key')).toBeNull()
        expect(parseSecretReference('secret://')).toBeNull()
        expect(parseSecretReference('secret://UPPER')).toBeNull()
        expect(parseSecretReference('secret://-dash')).toBeNull()
        expect(parseSecretReference(`secret://${'a'.repeat(65)}`)).toBeNull()
        expect(parseSecretReference(undefined)).toBeNull()
    })

    it('hashes deterministically, one-way, as 64 hex characters', () => {
        const hash = hashSecretValue('super-secret')
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(hashSecretValue('super-secret')).toBe(hash)
        expect(hashSecretValue('other-secret')).not.toBe(hash)
        expect(hash).not.toContain('super-secret')
    })
})
