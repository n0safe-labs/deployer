import { describe, expect, it } from 'vitest'

import { boundAiLogExcerpt, redactAiText } from './ai.redaction'

const SECRETS: readonly { name: string; text: string; secret: string }[] = [
    {
        name: 'an OpenAI-style key',
        text: 'Using sk-abcdefgh1234567890 for the call',
        secret: 'sk-abcdefgh1234567890',
    },
    {
        name: 'a GitHub token',
        text: 'token ghp_abcdefghijklmnopqrstuvwxyz0123',
        secret: 'ghp_abcdefghijklmnopqrstuvwxyz0123',
    },
    {
        name: 'a Slack token',
        text: 'xoxb-1234567890-abcdefghij',
        secret: 'xoxb-1234567890-abcdefghij',
    },
    {
        name: 'an AWS key id',
        text: 'key AKIAIOSFODNN7EXAMPLE',
        secret: 'AKIAIOSFODNN7EXAMPLE',
    },
    {
        name: 'a bearer token',
        text: 'Authorization: Bearer abcdefghijklmnop1234',
        secret: 'abcdefghijklmnop1234',
    },
    {
        name: 'a password assignment',
        text: 'DB_PASSWORD=hunter2-but-long',
        secret: 'hunter2-but-long',
    },
    {
        name: 'an api_key assignment',
        text: 'api_key: abcdef123456',
        secret: 'abcdef123456',
    },
    {
        name: 'a PEM private key',
        text: '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----',
        secret: 'MIIEow',
    },
    {
        name: 'URL credentials',
        text: 'postgres://admin:s3cr3tpassword@db.internal:5432/app',
        secret: 's3cr3tpassword',
    },
    {
        name: 'a long base64 blob',
        text: `blob ${'A'.repeat(120)} end`,
        secret: 'A'.repeat(120),
    },
]

describe('AI redaction', () => {
    for (const sample of SECRETS) {
        it(`removes ${sample.name}`, () => {
            const result = redactAiText(sample.text)
            expect(result.text).not.toContain(sample.secret)
            expect(result.text).toContain('<redacted:')
            expect(result.count).toBeGreaterThan(0)
        })
    }

    it('is idempotent and does not inflate the count on a second pass', () => {
        const once = redactAiText(
            'password=hunter2-but-long and sk-abcdefgh1234567890'
        )
        const twice = redactAiText(once.text)
        expect(twice.text).toBe(once.text)
        expect(twice.count).toBe(0)
    })

    it('leaves ordinary prose alone', () => {
        const result = redactAiText(
            'The container exited with code 137 after the health check failed.'
        )
        expect(result.count).toBe(0)
        expect(result.text).toBe(
            'The container exited with code 137 after the health check failed.'
        )
    })

    it('keeps the surrounding assignment readable', () => {
        const result = redactAiText('token=abcd1234efgh')
        expect(result.text).toContain('token=')
        expect(result.text).not.toContain('abcd1234efgh')
    })
})

describe('log excerpt bounds', () => {
    const lines = Array.from(
        { length: 250 },
        (_, index) => `line ${String(index)}`
    )

    it('keeps the newest 200 lines and records the truncation', () => {
        const bounded = boundAiLogExcerpt(lines.join('\n'))
        expect(bounded.truncated).toBe(true)
        const kept = bounded.text.split('\n')
        expect(kept).toHaveLength(200)
        expect(kept.at(-1)).toBe('line 249')
        expect(kept[0]).toBe('line 50')
    })

    it('returns a short excerpt unchanged', () => {
        const bounded = boundAiLogExcerpt('one\ntwo')
        expect(bounded).toEqual({ text: 'one\ntwo', truncated: false })
    })

    it('normalizes CRLF before counting lines', () => {
        const bounded = boundAiLogExcerpt('one\r\ntwo\r\nthree')
        expect(bounded.truncated).toBe(false)
        expect(bounded.text.split('\n')).toHaveLength(3)
    })
})
