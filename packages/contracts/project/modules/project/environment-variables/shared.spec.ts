import { describe, expect, it } from 'vitest'

import { MASKED_ENV_VALUE, environmentVariableInputSchema } from './shared'

/**
 * The write boundary for a secret: a clear-text secret can never be persisted.
 * The value is either a real value (`null` keeps the stored one) — never the
 * mask sentinel and never empty, both of which would be stored unmasked.
 */
describe('environment variable input', () => {
    const accept = (value: unknown) =>
        environmentVariableInputSchema.safeParse(value).success

    it('accepts a real secret value, and null to keep the stored one', () => {
        expect(
            accept({ key: 'TOKEN', value: 'tok_live', isSecret: true })
        ).toBe(true)
        expect(accept({ key: 'TOKEN', value: null, isSecret: true })).toBe(true)
    })

    it('rejects the mask sentinel as a secret value', () => {
        expect(
            accept({ key: 'TOKEN', value: MASKED_ENV_VALUE, isSecret: true })
        ).toBe(false)
    })

    it('rejects an empty secret value', () => {
        expect(accept({ key: 'TOKEN', value: '', isSecret: true })).toBe(false)
    })

    it('leaves a non-secret value alone', () => {
        expect(
            accept({
                key: 'LOG_LEVEL',
                value: MASKED_ENV_VALUE,
                isSecret: false,
            })
        ).toBe(true)
    })
})
