import { describe, expect, it } from 'vitest'

import { diagnosticsText, statusWord, toDiagnostics } from './error-diagnostics'

const WHEN = new Date('2026-12-08T10:15:30.000Z')

describe('toDiagnostics', () => {
    it('treats an unknown value as an empty failure', () => {
        expect(toDiagnostics(null)).toEqual({ notFound: false })
        expect(toDiagnostics(undefined)).toEqual({ notFound: false })
        expect(toDiagnostics('boom')).toEqual({ notFound: false })
        expect(toDiagnostics(42)).toEqual({ notFound: false })
    })

    it('reads a plain Error as sanitized details only', () => {
        const diagnostics = toDiagnostics(
            new Error('The connection to the runtime was refused')
        )
        expect(diagnostics).toEqual({
            details: 'The connection to the runtime was refused',
            notFound: false,
        })
    })

    it('reads the oRPC status, code and correlation id', () => {
        const diagnostics = toDiagnostics({
            code: 'UPSTREAM_UNAVAILABLE',
            data: {
                status: 503,
                correlationId: 'corr_1234',
            },
            message: 'Upstream is unavailable',
        })
        expect(diagnostics).toEqual({
            status: 503,
            code: 'UPSTREAM_UNAVAILABLE',
            correlationId: 'corr_1234',
            details: 'Upstream is unavailable',
            notFound: false,
        })
    })

    it('reads fields nested one level down the cause', () => {
        const diagnostics = toDiagnostics({
            message: 'Could not load the previews',
            cause: {
                data: {
                    status: 502,
                    code: 'BAD_GATEWAY',
                    correlationId: 'corr_99',
                },
            },
        })
        expect(diagnostics.status).toBe(502)
        expect(diagnostics.code).toBe('BAD_GATEWAY')
        expect(diagnostics.correlationId).toBe('corr_99')
    })

    it('carries a digest from Next', () => {
        const diagnostics = toDiagnostics(
            Object.assign(new Error('Unable to render'), { digest: '123456' })
        )
        expect(diagnostics.digest).toBe('123456')
    })

    it('maps NOT_FOUND and 404 to a missing page', () => {
        expect(toDiagnostics({ code: 'NOT_FOUND' }).notFound).toBe(true)
        expect(toDiagnostics({ status: 404 }).notFound).toBe(true)
        expect(toDiagnostics({ data: { status: 404 } }).notFound).toBe(true)
        expect(toDiagnostics({ cause: { code: 'NOT_FOUND' } }).notFound).toBe(
            true
        )
        expect(toDiagnostics({ status: 500 }).notFound).toBe(false)
    })
})

describe('details sanitization', () => {
    const rejected = [
        'First line\nsecond line',
        'First line\rsecond line',
        '{"error":"leaked"}',
        'Request failed with Bearer abc',
        'The password was wrong',
        'Retried with token=abc',
        'GET http://internal.example/api failed',
        'GET https://internal.example/api failed',
        'Error: boom\n    at handler (/app/server.js:1:1)',
    ]

    it.each(rejected)('rejects %s', (message) => {
        expect(toDiagnostics({ message }).details).toBeUndefined()
    })

    it('keeps an ordinary sentence untouched, apart from the length cap', () => {
        const message = 'The runtime did not answer (ECONNREFUSED)'
        expect(toDiagnostics({ message }).details).toBe(message)
    })

    it('caps a long message at 160 characters', () => {
        const details = toDiagnostics({ message: 'x'.repeat(400) }).details
        expect(details).toHaveLength(160)
        expect(details).toBe('x'.repeat(160))
    })

    it('falls through to a safe cause message when the top one is unsafe', () => {
        const diagnostics = toDiagnostics({
            message: 'See https://internal.example for details',
            cause: { message: 'The API refused the request' },
        })
        expect(diagnostics.details).toBe('The API refused the request')
    })
})

describe('statusWord', () => {
    const cases: [number | undefined, string][] = [
        [401, 'Sign-in required'],
        [403, 'Not allowed'],
        [404, 'Not found'],
        [408, 'Timed out'],
        [429, 'Too many requests'],
        [500, 'Server error'],
        [599, 'Server error'],
        [418, 'Failed'],
        [undefined, 'Failed'],
    ]

    it.each(cases)('%s becomes %s', (status, word) => {
        expect(statusWord(status)).toBe(word)
    })
})

describe('diagnosticsText', () => {
    it('is deterministic and lists only the fields that exist', () => {
        const diagnostics = {
            status: 502,
            code: 'BAD_GATEWAY',
            digest: 'digest_1',
            correlationId: 'corr_1',
            details: 'The runtime did not answer',
            notFound: false,
        }
        const text = diagnosticsText(diagnostics, '/releases/previews', WHEN)
        expect(text).toBe(
            [
                'Error diagnostics',
                'When: 2026-12-08T10:15:30.000Z',
                'Path: /releases/previews',
                'Status: 502 (Server error)',
                'Code: BAD_GATEWAY',
                'Reference: digest_1',
                'Correlation: corr_1',
                'Details: The runtime did not answer',
            ].join('\n')
        )
        expect(diagnosticsText(diagnostics, '/releases/previews', WHEN)).toBe(
            text
        )
    })

    it('omits absent fields', () => {
        expect(diagnosticsText({ notFound: false }, '/status', WHEN)).toBe(
            [
                'Error diagnostics',
                'When: 2026-12-08T10:15:30.000Z',
                'Path: /status',
            ].join('\n')
        )
    })

    it('never carries a query string or fragment from the path', () => {
        const text = diagnosticsText(
            { status: 500, notFound: false },
            '/releases/previews?project=secret#top',
            WHEN
        )
        expect(text).toContain('Path: /releases/previews')
        expect(text).not.toContain('?')
        expect(text).not.toContain('project=secret')
        expect(text).not.toContain('#')
    })
})
