import { describe, expect, it } from 'vitest'

import {
    compareRuntimeLogTailCursors,
    decodeRuntimeLogTailCursor,
    encodeRuntimeLogTailCursor,
    matchesRuntimeLogTailText,
    parseRuntimeLogTailLine,
    projectRuntimeLogTailFields,
    redactRuntimeLogTailFields,
    redactRuntimeLogTailString,
    renderRuntimeLogTailLine,
    runtimeLogTailLevelOf,
    RUNTIME_LOG_TAIL_MAX_LINE_BYTES,
} from './runtime-log-tail.rules'

const READ_AT = new Date('2026-01-01T00:00:00.000Z')

const frame = (
    line: string,
    overrides: Partial<
        Parameters<typeof parseRuntimeLogTailLine>[0]['frame']
    > = {}
) => ({
    containerId: 'c1',
    containerName: 'api-1',
    source: 'docker' as const,
    stream: 'stdout' as const,
    line,
    ...overrides,
})

describe('runtime log tail cursor', () => {
    it('round-trips an opaque tail cursor with deployment scope', () => {
        const encoded = encodeRuntimeLogTailCursor({
            at: '2026-01-01T00:00:01.123Z',
            containerId: 'c1',
            sequence: 7,
            deploymentId: 'dep-1',
        })
        expect(encoded.startsWith('tail_')).toBe(true)
        expect(decodeRuntimeLogTailCursor(encoded)).toEqual({
            at: '2026-01-01T00:00:01.123Z',
            atMs: Date.parse('2026-01-01T00:00:01.123Z'),
            containerId: 'c1',
            sequence: 7,
            deploymentId: 'dep-1',
        })
    })

    it('rejects malformed, oversized and foreign-shaped cursors', () => {
        for (const raw of [
            '',
            'c1|2026-01-01T00:00:00Z|0',
            'tail_',
            'tail_!!!',
            `tail_${'a'.repeat(600)}`,
            `tail_${Buffer.from('not json').toString('base64url')}`,
            `tail_${Buffer.from(JSON.stringify(['bad-date', 'c1', 0, 'd'])).toString('base64url')}`,
            `tail_${Buffer.from(JSON.stringify(['2026-01-01T00:00:00Z', 'c1', -1, 'd'])).toString('base64url')}`,
            `tail_${Buffer.from(JSON.stringify(['2026-01-01T00:00:00Z', 'c1', 0])).toString('base64url')}`,
            `tail_${Buffer.from(JSON.stringify(['2026-01-01T00:00:00Z', 'c1', 0, ''])).toString('base64url')}`,
        ]) {
            expect(decodeRuntimeLogTailCursor(raw), raw).toBeNull()
        }
    })

    it('orders by time, container and sequence', () => {
        const base = {
            atMs: 1,
            containerId: 'c1',
            sequence: 1,
        }
        expect(
            compareRuntimeLogTailCursors(base, { ...base, sequence: 2 })
        ).toBeLessThan(0)
        expect(
            compareRuntimeLogTailCursors(base, { ...base, containerId: 'c2' })
        ).toBeLessThan(0)
        expect(
            compareRuntimeLogTailCursors(base, { ...base, atMs: 2 })
        ).toBeLessThan(0)
        expect(compareRuntimeLogTailCursors(base, base)).toBe(0)
    })
})

describe('runtime log tail redaction and projection', () => {
    it('redacts secret keys recursively and secret-looking values', () => {
        const secret = redactRuntimeLogTailFields({
            password: 'hunter2',
            nested: {
                apiKey: 'abc',
                Authorization: 'Bearer abc.def.ghi',
                safe: 'keep',
            },
            headers: {
                cookie: 'sid=123',
                'set-cookie': 'sid=123',
                'x-request-id': 'req-1',
            },
            dsn: 'postgres://u:p@db/app',
            notes: ['token=supersecret', 'value basic dXNlcjpwYXNz'],
            jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature',
            private_key:
                '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
        })
        const serialized = JSON.stringify(secret)
        expect(secret.nested).toMatchObject({ safe: 'keep' })
        expect(secret.headers).toMatchObject({ 'x-request-id': 'req-1' })
        expect(serialized).not.toContain('hunter2')
        expect(serialized).not.toContain('abc.def.ghi')
        expect(serialized).not.toContain('supersecret')
        expect(serialized).not.toContain('dXNlcjpwYXNz')
        expect(serialized).not.toContain('BEGIN PRIVATE KEY')
        expect(serialized).toContain('[REDACTED]')
        expect(redactRuntimeLogTailString('Bearer xyz12345')).toBe('[REDACTED]')
        expect(redactRuntimeLogTailString('plain hello')).toBe('plain hello')
    })

    it('projects dotted paths including array indexes and omits missing paths', () => {
        const fields = {
            user: { id: 'u1', name: 'Ada' },
            request: { method: 'GET' },
            items: [{ id: 'i0' }, { id: 'i1' }],
        }
        expect(
            projectRuntimeLogTailFields(fields, [
                'user.id',
                'request.method',
                'items[0].id',
                'missing.path',
            ])
        ).toEqual({
            user: { id: 'u1' },
            request: { method: 'GET' },
            items: [{ id: 'i0' }],
        })
        expect(projectRuntimeLogTailFields(fields, [])).toBe(fields)
    })

    it('drops dangerous prototype keys', () => {
        const input = JSON.parse(
            '{"__proto__":{"polluted":true},"ok":1}'
        ) as Record<string, unknown>
        const redacted = redactRuntimeLogTailFields(input)
        expect(redacted).toEqual({ ok: 1 })
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    })
})

describe('runtime log tail parsing and levels', () => {
    it('parses JSON fields, extracts message and derives explicit levels', () => {
        const parsed = parseRuntimeLogTailLine({
            frame: frame(
                '2026-01-01T00:00:01.123456789Z {"level":"debug","message":"hello","user":{"id":"u1"},"password":"secret"}'
            ),
            readAt: READ_AT,
            selectors: [],
        })
        expect(parsed).toMatchObject({
            at: '2026-01-01T00:00:01.123Z',
            level: 'debug',
            message: 'hello',
            fields: {
                level: 'debug',
                message: 'hello',
                user: { id: 'u1' },
                password: '[REDACTED]',
            },
        })
        expect(parsed?.redactedText).not.toContain('secret')
    })

    it('keeps malformed JSON as raw message with empty fields and never throws', () => {
        const parsed = parseRuntimeLogTailLine({
            frame: frame('{"message": "broken"'),
            readAt: READ_AT,
            selectors: [],
        })
        expect(parsed).toMatchObject({
            at: READ_AT.toISOString(),
            message: '{"message": "broken"',
            fields: {},
            level: 'info',
        })
    })

    it('supports debug, trace and fatal levels from words and numeric severity', () => {
        expect(runtimeLogTailLevelOf({ text: 'debug connecting' })).toBe(
            'debug'
        )
        expect(runtimeLogTailLevelOf({ text: 'trace span' })).toBe('trace')
        expect(runtimeLogTailLevelOf({ text: 'fatal crash' })).toBe('fatal')
        expect(runtimeLogTailLevelOf({ text: 'ok', explicit: 60 })).toBe(
            'fatal'
        )
        expect(runtimeLogTailLevelOf({ text: 'ok', explicit: 'warning' })).toBe(
            'warn'
        )
        expect(runtimeLogTailLevelOf({ text: 'ok' })).toBe('info')
    })

    it('searches only the redacted text, never raw secrets', () => {
        const parsed = parseRuntimeLogTailLine({
            frame: frame('password=supersecret user=ada'),
            readAt: READ_AT,
            selectors: [],
        })
        expect(parsed?.redactedText).toBe('password=[REDACTED] user=ada')
        expect(matchesRuntimeLogTailText(parsed!, 'supersecret')).toBe(false)
        expect(matchesRuntimeLogTailText(parsed!, 'ADA')).toBe(true)
        expect(matchesRuntimeLogTailText(parsed!, 'password')).toBe(true)
    })

    it('bounds and truncates huge lines', () => {
        const parsed = parseRuntimeLogTailLine({
            frame: frame('x'.repeat(RUNTIME_LOG_TAIL_MAX_LINE_BYTES + 100)),
            readAt: READ_AT,
            selectors: [],
        })
        expect(parsed?.truncated).toBe(true)
        expect(
            Buffer.byteLength(parsed?.redactedText ?? '', 'utf8')
        ).toBeLessThanOrEqual(RUNTIME_LOG_TAIL_MAX_LINE_BYTES)
    })

    it('drops blank lines and trims trailing whitespace only', () => {
        expect(
            parseRuntimeLogTailLine({
                frame: frame('   '),
                readAt: READ_AT,
                selectors: [],
            })
        ).toBeNull()
        expect(
            parseRuntimeLogTailLine({
                frame: frame('  kept  '),
                readAt: READ_AT,
                selectors: [],
            })?.message
        ).toBe('  kept')
    })
})

describe('runtime log tail rendering modes', () => {
    const parsed = parseRuntimeLogTailLine({
        frame: frame('{"message":"hi","user":{"id":"u1"},"token":"abc"}'),
        readAt: READ_AT,
        selectors: ['user.id'],
    })!

    const base = {
        parsed,
        id: 'c1:at:0',
        cursor: 'tail_c',
        containerId: 'c1',
        containerName: 'api-1',
        source: 'docker' as const,
        stream: 'stdout' as const,
    }

    it('uses the redacted original line in text mode', () => {
        const line = renderRuntimeLogTailLine({ ...base, mode: 'text' })
        expect(line.format).toBe('text')
        expect(line.text).toContain('[REDACTED]')
        expect(line.fields).toBeUndefined()
    })

    it('returns message and projected fields in structured and fields modes', () => {
        const structured = renderRuntimeLogTailLine({
            ...base,
            mode: 'structured',
        })
        expect(structured.message).toBe('hi')
        expect(structured.fields).toEqual({ user: { id: 'u1' } })
        expect(structured.text).toBeUndefined()
        const fields = renderRuntimeLogTailLine({ ...base, mode: 'fields' })
        expect(fields.fields).toEqual({ user: { id: 'u1' } })
        expect(fields.text).toBeUndefined()
    })

    it('returns JSON text of the structured object in json mode', () => {
        const line = renderRuntimeLogTailLine({ ...base, mode: 'json' })
        expect(line.format).toBe('json')
        expect(JSON.parse(line.text ?? '')).toEqual({
            user: { id: 'u1' },
        })
        expect(line.fields).toEqual({ user: { id: 'u1' } })
    })
})
