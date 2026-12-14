import { describe, expect, it } from 'vitest'

import {
    redactBody,
    redactSecret,
    redactSecrets,
    redactValue,
    safeMessage,
} from './redact'

const TOKEN = 'tok_live_secret_123'

describe('redactSecret', () => {
    it('removes the token and credential spellings', () => {
        const text = `Bearer abc.def Basic Zm9v AUTHORIZATION: hunter2 x-api-key=key_123 value ${TOKEN}`
        const redacted = redactSecret(text, TOKEN)

        expect(redacted).not.toContain(TOKEN)
        expect(redacted).toContain('Bearer [REDACTED]')
        expect(redacted).toContain('Basic [REDACTED]')
        expect(redacted).toContain('AUTHORIZATION: [REDACTED]')
        expect(redacted).toContain('x-api-key=[REDACTED]')
    })

    it('leaves a token shorter than four characters alone', () => {
        expect(redactSecret('abc', 'abc')).toBe('abc')
    })

    it('redacts dk_ tokens, token= and password= secrets', () => {
        const text = redactSecrets(
            'Authorization: Bearer abcdefghijk token=super-secret password="hunter2" key dk_abcdefghijklmnop'
        )
        expect(text).not.toContain('abcdefghijk')
        expect(text).not.toContain('super-secret')
        expect(text).not.toContain('hunter2')
        expect(text).not.toContain('dk_abcdefghijklmnop')
        expect(text).toContain('[REDACTED]')
    })

    it('redacts the MCP token shapes and JWTs verbatim', () => {
        const jwt = `eyJ${'a'.repeat(12)}.${'b'.repeat(12)}.${'c'.repeat(12)}`
        const text = redactSecrets(
            `sk-abcdefghijklmnop ghp_abcdefghijklmnop github_pat_abcdefghijklmnop xoxb-abcdefghijklmnop ${jwt}`
        )
        expect(text).not.toContain('sk-abcdefghijklmnop')
        expect(text).not.toContain('ghp_abcdefghijklmnop')
        expect(text).not.toContain('github_pat_abcdefghijklmnop')
        expect(text).not.toContain('xoxb-abcdefghijklmnop')
        expect(text).not.toContain(jwt)
    })

    it('does not leak the credential after Authorization: Bearer', () => {
        // The ordering guard: the bearer credential must be consumed before
        // the authorization spelling, or only the word "Bearer" is redacted.
        const redacted = redactSecret('Authorization: Bearer abcdefghijk')
        expect(redacted).not.toContain('abcdefghijk')
    })
})

describe('redactValue', () => {
    it('recurses arrays and plain records without mutating the input', () => {
        const input = {
            message: `Bearer ${TOKEN}`,
            nested: [TOKEN, 42, null, true],
            object: { authorization: TOKEN },
        }

        const output = redactValue(input, TOKEN)

        expect(output).toEqual({
            message: 'Bearer [REDACTED]',
            nested: ['[REDACTED]', 42, null, true],
            object: { authorization: '[REDACTED]' },
        })
        expect(output).not.toBe(input)
        expect(input).toEqual({
            message: `Bearer ${TOKEN}`,
            nested: [TOKEN, 42, null, true],
            object: { authorization: TOKEN },
        })
    })

    it('preserves non-plain objects by reference instead of cloning them', () => {
        const date = new Date('2026-01-01T00:00:00.000Z')
        const error = new Error(`boom ${TOKEN}`)
        const input = { when: date, cause: error, text: TOKEN }

        const output = redactValue(input, TOKEN) as {
            when: unknown
            cause: unknown
            text: unknown
        }

        // Same instances, not plain-object clones.
        expect(output.when).toBe(date)
        expect(output.cause).toBe(error)
        expect(output.text).toBe('[REDACTED]')
    })

    it('is reachable under the redactBody spelling', () => {
        expect(redactBody).toBe(redactValue)
    })
})

describe('safeMessage', () => {
    it('bounds and flattens an upstream message', () => {
        expect(safeMessage('two\nlines', 100)).toBe('two lines')
        expect(safeMessage('x'.repeat(20), 10)).toHaveLength(10)
        expect(safeMessage(42)).toBeNull()
    })

    it('redacts credentials while flattening', () => {
        expect(safeMessage('token=super-secret-value here')).not.toContain(
            'super-secret-value'
        )
        expect(safeMessage('   ')).toBeNull()
        expect(safeMessage('a\u0000b')).toBe('a b')
    })
})
