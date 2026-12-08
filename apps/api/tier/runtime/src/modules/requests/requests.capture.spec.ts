import { describe, expect, it } from 'vitest'

import {
    REQUEST_CAPTURE_MAX_BODY_BYTES,
    REQUEST_CAPTURE_MAX_HEADERS,
    captureOfAccessLogRecord,
    redactBody,
    redactHeaderValue,
} from './requests.capture'
import { parseTraefikAccessLogLine } from './requests.parser'

function record(overrides: Record<string, unknown> = {}) {
    return {
        ClientHost: '203.0.113.7',
        RequestHost: 'api.example.com',
        RequestMethod: 'POST',
        RequestPath: '/v1/items?token=secret',
        DownstreamStatus: 201,
        StartUTC: '2026-12-08T12:00:00.000Z',
        Duration: 2_000_000,
        RequestHeaders: {
            Authorization: 'Bearer abcdefghijklmnop',
            Cookie: 'session=secret',
            Accept: 'application/json',
        },
        ResponseHeaders: { 'Content-Type': 'application/json' },
        request_body: JSON.stringify({
            name: 'widget',
            password: 'hunter2',
            nested: { apiKey: 'abc', ok: true },
        }),
        response_body: '{"token":"abcdefghijklmnop","id":1}',
        ...overrides,
    }
}

describe('request capture', () => {
    it('redacts credential headers and keeps ordinary ones', () => {
        expect(redactHeaderValue('Authorization', 'Bearer x')).toBe(
            '[redacted]'
        )
        expect(redactHeaderValue('X-Api-Key', 'x')).toBe('[redacted]')
        expect(redactHeaderValue('Accept', 'application/json')).toBe(
            'application/json'
        )
    })

    it('redacts JSON body fields before the size cap', () => {
        const body = redactBody(
            JSON.stringify({
                password: 'hunter2',
                nested: { token: 'abcdefghijklmnop' },
                keep: 'yes',
            })
        )
        expect(body.text).toContain('[redacted]')
        expect(body.text).not.toContain('hunter2')
        expect(body.text).toContain('keep')
        expect(body.truncated).toBe(false)
    })

    it('redacts bearer tokens and JWTs in non-JSON bodies', () => {
        // Built from parts so the fixture is not itself a scannable JWT literal.
        const jwt = [
            'eyJhbGciOiJIUzI1NiJ9',
            'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
            'signaturevalue',
        ].join('.')
        const body = redactBody(`Authorization: Bearer abc.def.ghi and ${jwt}`)
        expect(body.text).toContain('Bearer [redacted]')
        expect(body.text).toContain('[redacted]')
        expect(body.text).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    })

    it('caps a body and reports the truncation', () => {
        const body = redactBody(
            'x'.repeat(REQUEST_CAPTURE_MAX_BODY_BYTES + 100)
        )
        expect(body.truncated).toBe(true)
        expect(Buffer.byteLength(body.text ?? '', 'utf8')).toBe(
            REQUEST_CAPTURE_MAX_BODY_BYTES
        )
    })

    it('bounds the header count and flags the cut', () => {
        const headers = Object.fromEntries(
            Array.from(
                { length: REQUEST_CAPTURE_MAX_HEADERS + 5 },
                (_, index) => [`X-Header-${String(index)}`, 'value']
            )
        )
        const capture = captureOfAccessLogRecord({ RequestHeaders: headers })
        expect(Object.keys(capture?.requestHeaders ?? {})).toHaveLength(
            REQUEST_CAPTURE_MAX_HEADERS
        )
        expect(capture?.truncated).toBe(true)
    })

    it('is read by the parser and never carries the query string', () => {
        const parsed = parseTraefikAccessLogLine(JSON.stringify(record()))
        expect(parsed).not.toBeNull()
        expect(parsed?.path).toBe('/v1/items')
        expect(parsed?.capture?.requestHeaders?.Authorization).toBe(
            '[redacted]'
        )
        expect(parsed?.capture?.requestHeaders?.Accept).toBe('application/json')
        expect(parsed?.capture?.requestBody).not.toContain('hunter2')
        expect(parsed?.capture?.responseBody).not.toContain('abcdefghijklmnop')
    })

    it('returns null when the log emitted no capture fields', () => {
        expect(captureOfAccessLogRecord({ RequestMethod: 'GET' })).toBeNull()
    })
})
