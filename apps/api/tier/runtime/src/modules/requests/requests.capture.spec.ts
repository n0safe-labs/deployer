import { describe, expect, it } from 'vitest'

import {
    REQUEST_CAPTURE_MAX_BODY_BYTES,
    REQUEST_CAPTURE_MAX_HEADER_VALUE,
    REQUEST_CAPTURE_MAX_HEADERS,
    captureOfAccessLogRecord,
    redactBody,
    redactHeaderValue,
} from './requests.capture'
import { parseTraefikAccessLogLine } from './requests.parser'

/** Assert absence without echoing the fixture value in a failure message. */
function expectAbsent(text: string | null | undefined, marker: string): void {
    expect(
        text?.includes(marker) ?? false,
        'redacted capture retained a fixture credential'
    ).toBe(false)
}

function expectHeaderRedacted(value: string | undefined): void {
    expect(
        value === '[redacted]',
        'sensitive header value was not fully redacted'
    ).toBe(true)
}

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

    it('redacts a JWT that sits under a benign JSON key', () => {
        // Built from parts so the fixture is not itself a scannable JWT literal.
        const jwt = [
            'eyJhbGciOiJIUzI1NiJ9',
            'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
            'c2lnbmF0dXJlLXZhbHVl',
        ].join('.')
        const body = redactBody(
            JSON.stringify({ note: `session ${jwt}`, keep: 'yes' })
        )
        expect(body.text).not.toContain(jwt)
        expect(body.text).toContain('[redacted]')
        expect(body.text).toContain('keep')
    })

    it('redacts a Bearer token inside a nested JSON string', () => {
        const body = redactBody(
            JSON.stringify({
                outer: { inner: 'Authorization: Bearer abc.def.ghi' },
            })
        )
        expect(body.text).not.toContain('abc.def.ghi')
        expect(body.text).toContain('Bearer [redacted]')
    })

    it('redacts a PEM private key block', () => {
        const pem = [
            '-----BEGIN RSA PRIVATE KEY-----',
            'MIIEpAIBAAKCAQEA',
            '-----END RSA PRIVATE KEY-----',
        ].join('\n')
        const body = redactBody(JSON.stringify({ note: pem }))
        expect(body.text).not.toContain('MIIEpAIBAAKCAQEA')
        expect(body.text).toContain('[redacted private key]')
    })

    it('redacts known provider key shapes wherever they appear', () => {
        const shapes = [
            'AKIAIOSFODNN7EXAMPLE',
            `ghp_${'a'.repeat(30)}`,
            `xoxb-${'1'.repeat(12)}-${'2'.repeat(12)}`,
            `sk_live_${'a'.repeat(24)}`,
            `AIza${'A'.repeat(35)}`,
            `Basic ${Buffer.from('user:pass').toString('base64')}`,
        ]
        const body = redactBody(JSON.stringify({ values: shapes }))
        for (const shape of shapes) {
            expect(body.text).not.toContain(shape)
        }
        expect(
            (body.text ?? '').match(/\[redacted\]/g)?.length
        ).toBeGreaterThanOrEqual(shapes.length)
    })

    it('redacts sensitive values in a form-encoded body', () => {
        const body = redactBody(
            'user=alice&password=hunter2&access_token=abc123&keep=yes'
        )
        expect(body.text).toBe(
            'user=alice&password=[redacted]&access_token=[redacted]&keep=yes'
        )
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

    it('caps a JSON body after redaction, never leaving the secret in the cut', () => {
        const body = redactBody(
            JSON.stringify({
                note: 'Bearer abcdefghijklmnop',
                padding: 'x'.repeat(REQUEST_CAPTURE_MAX_BODY_BYTES + 100),
            })
        )
        expect(body.truncated).toBe(true)
        expect(body.text).not.toContain('abcdefghijklmnop')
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

    it('redacts sensitive header names regardless of spelling or casing', () => {
        const names = [
            'Authorization',
            'authorization',
            'Proxy-Authorization',
            'Cookie',
            'Set-Cookie',
            'X-Goog-Api-Key',
            'X-Api-Key',
            'Api-Key',
            'api_key',
            'X-Custom-Token',
            'X-Auth-Token',
            'X-Access-Token',
            'X-Session-Id',
            'X-CSRF-Token',
            'X-XSRF-Token',
            'X-Secret',
        ]
        const fixture = ['fixture', 'header', 'value'].join('-')
        for (const name of names) {
            expectHeaderRedacted(redactHeaderValue(name, fixture))
            expectHeaderRedacted(redactHeaderValue(name.toUpperCase(), fixture))
        }
    })

    it('redacts credentials inside non-sensitive header values', () => {
        const bearerSecret = `fixtureBearer${'B'.repeat(12)}`
        const jwt = [
            'eyJhbGciOiJIUzI1NiJ9',
            'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
            'fixtureSignatureValue',
        ].join('.')
        const jwtSignature = 'fixtureSignatureValue'
        const providerSecret = `ghp_${'f'.repeat(30)}`
        const providerMarker = 'f'.repeat(30)
        const refererToken = 'fixtureRefererToken'
        const locationKey = 'fixtureLocationApiKey'
        const noteToken = 'fixtureNoteAccessToken'

        const referer = redactHeaderValue(
            'Referer',
            `https://example.test/page?token=${refererToken}&view=full`
        )
        const location = redactHeaderValue(
            'Location',
            `https://example.test/callback?api_key=${locationKey}&state=ok`
        )
        const note = redactHeaderValue(
            'X-Note',
            `Authorization: Bearer ${bearerSecret} jwt ${jwt} key ${providerSecret} https://example.test/n?x=1&access_token=${noteToken}`
        )

        for (const value of [referer, location, note]) {
            expectAbsent(value, bearerSecret)
            expectAbsent(value, jwt)
            expectAbsent(value, jwtSignature)
            expectAbsent(value, providerMarker)
            expectAbsent(value, refererToken)
            expectAbsent(value, locationKey)
            expectAbsent(value, noteToken)
        }
        expect(referer).toBe(
            'https://example.test/page?token=[redacted]&view=full'
        )
        expect(location).toBe(
            'https://example.test/callback?api_key=[redacted]&state=ok'
        )
        expect(note.includes('Bearer [redacted]')).toBe(true)
        expect(note.includes('https://example.test/n?x=1')).toBe(true)
        expect(note.includes('&access_token=[redacted]')).toBe(true)
    })

    it('keeps ordinary non-sensitive header values intact', () => {
        expect(redactHeaderValue('Accept', 'application/json')).toBe(
            'application/json'
        )
        expect(redactHeaderValue('Accept', 'text/html; q=0.9')).toBe(
            'text/html; q=0.9'
        )
        expect(redactHeaderValue('ETag', '"abc123"')).toBe('"abc123"')
    })

    it('redacts header values before the header cap', () => {
        const providerSecret = `sk_live_${'z'.repeat(24)}`
        const longValue = `${'a'.repeat(REQUEST_CAPTURE_MAX_HEADER_VALUE - 10)} ${providerSecret}`
        const capture = captureOfAccessLogRecord({
            RequestHeaders: { 'X-Note': longValue },
        })
        const stored = capture?.requestHeaders?.['X-Note'] ?? ''
        expect(stored.length).toBe(REQUEST_CAPTURE_MAX_HEADER_VALUE)
        expectAbsent(stored, providerSecret)
        expectAbsent(stored, 'sk_live_')
        expect(capture?.truncated).toBe(true)
    })

    it('redacts body secrets before the body cap', () => {
        const providerSecret = `sk_live_${'q'.repeat(24)}`
        const body = redactBody(
            `${'x'.repeat(REQUEST_CAPTURE_MAX_BODY_BYTES - 10)} ${providerSecret}`
        )
        expect(body.truncated).toBe(true)
        expect(Buffer.byteLength(body.text ?? '', 'utf8')).toBe(
            REQUEST_CAPTURE_MAX_BODY_BYTES
        )
        expectAbsent(body.text, providerSecret)
        expectAbsent(body.text, 'sk_live_')
    })

    it('serializes no credentials from a nested record capture', () => {
        const bearerSecret = `fixtureBearer${'N'.repeat(12)}`
        const cookieSecret = 'fixtureCookieSentinel'
        const jwt = [
            'eyJhbGciOiJIUzI1NiJ9',
            'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
            'fixtureNestedSignature',
        ].join('.')
        const apiKey = `AIza${'K'.repeat(35)}`
        const refererToken = 'fixtureNestedRefererToken'
        const bodySecret = 'fixtureNestedBodySecret'
        const raw = JSON.stringify({
            ClientHost: '203.0.113.7',
            RequestHost: 'api.example.com',
            RequestMethod: 'POST',
            RequestPath: `/v1/items?token=${refererToken}`,
            DownstreamStatus: 201,
            StartUTC: '2026-12-08T12:00:00.000Z',
            Duration: 2_000_000,
            RequestHeaders: {
                Authorization: `Bearer ${bearerSecret}`,
                'proxy-authorization': `Basic ${Buffer.from('fixture:fixture').toString('base64')}`,
                Cookie: `session=${cookieSecret}`,
                'X-Goog-Api-Key': apiKey,
                Referer: `https://console.example.test/view?token=${refererToken}&page=2`,
                'X-Note': `jwt=${jwt}`,
                Accept: 'application/json',
            },
            ResponseHeaders: {
                'Set-Cookie': `refresh=${cookieSecret}; HttpOnly`,
                Location: `https://api.example.test/next?api_key=${apiKey}`,
                'Content-Type': 'application/json',
            },
            request_body: JSON.stringify({
                name: 'widget',
                password: bodySecret,
            }),
            response_body: JSON.stringify({ token: bodySecret, id: 1 }),
        })

        const parsed = parseTraefikAccessLogLine(raw)
        expect(parsed).not.toBeNull()
        const serialized = JSON.stringify(parsed)
        for (const marker of [
            bearerSecret,
            cookieSecret,
            jwt,
            'fixtureNestedSignature',
            apiKey,
            refererToken,
            bodySecret,
        ]) {
            expectAbsent(serialized, marker)
        }
        expectHeaderRedacted(parsed?.capture?.requestHeaders?.Authorization)
        expectHeaderRedacted(
            parsed?.capture?.requestHeaders?.['proxy-authorization']
        )
        expectHeaderRedacted(parsed?.capture?.requestHeaders?.Cookie)
        expectHeaderRedacted(
            parsed?.capture?.requestHeaders?.['X-Goog-Api-Key']
        )
        expectHeaderRedacted(parsed?.capture?.responseHeaders?.['Set-Cookie'])
        expect(parsed?.capture?.requestHeaders?.Accept).toBe('application/json')
        expect(parsed?.capture?.requestHeaders?.Referer).toBe(
            'https://console.example.test/view?token=[redacted]&page=2'
        )
        expect(parsed?.capture?.responseHeaders?.Location).toBe(
            'https://api.example.test/next?api_key=[redacted]'
        )
        expect(parsed?.capture?.requestBody?.includes('widget')).toBe(true)
        expect(parsed?.capture?.responseBody?.includes('"id":1')).toBe(true)
        expect(parsed?.path).toBe('/v1/items')
        expect(parsed?.method).toBe('POST')
        expect(parsed?.status).toBe(201)
    })

    it('serializes no credentials from flat request_ and response_ capture fields', () => {
        const bearerSecret = `fixtureBearer${'F'.repeat(12)}`
        const cookieSecret = 'fixtureFlatCookieSentinel'
        const refererToken = 'fixtureFlatRefererToken'
        const locationToken = 'fixtureFlatLocationToken'
        const customHeaderSecret = 'fixtureFlatCustomHeader'
        const bodyToken = 'fixtureFlatBodyToken'
        const raw = JSON.stringify({
            RequestHost: 'api.example.com',
            RequestMethod: 'GET',
            RequestPath: '/v1/health',
            DownstreamStatus: 200,
            StartUTC: '2026-12-08T12:00:00.000Z',
            'request_Authorization': `Bearer ${bearerSecret}`,
            'request_Cookie': `session=${cookieSecret}`,
            'request_X-Custom-Token': customHeaderSecret,
            'request_Referer': `https://console.example.test/?token=${refererToken}&ok=1`,
            'request_Accept': 'application/json',
            'response_Set-Cookie': `sid=${cookieSecret}`,
            'response_Location': `https://api.example.test/?access_token=${locationToken}`,
            'response_Content-Type': 'application/json',
            request_body: `token=${bodyToken}&keep=yes`,
            response_body: `Bearer ${locationToken}`,
        })

        const parsed = parseTraefikAccessLogLine(raw)
        expect(parsed).not.toBeNull()
        const serialized = JSON.stringify(parsed)
        for (const marker of [
            bearerSecret,
            cookieSecret,
            refererToken,
            locationToken,
            customHeaderSecret,
            bodyToken,
        ]) {
            expectAbsent(serialized, marker)
        }
        expectHeaderRedacted(parsed?.capture?.requestHeaders?.Authorization)
        expectHeaderRedacted(parsed?.capture?.requestHeaders?.Cookie)
        expectHeaderRedacted(
            parsed?.capture?.requestHeaders?.['X-Custom-Token']
        )
        expectHeaderRedacted(parsed?.capture?.responseHeaders?.['Set-Cookie'])
        expect(parsed?.capture?.requestHeaders?.Accept).toBe('application/json')
        expect(parsed?.capture?.requestHeaders?.Referer).toBe(
            'https://console.example.test/?token=[redacted]&ok=1'
        )
        expect(parsed?.capture?.responseHeaders?.Location).toBe(
            'https://api.example.test/?access_token=[redacted]'
        )
        expect(parsed?.capture?.responseHeaders?.['Content-Type']).toBe(
            'application/json'
        )
        expect(parsed?.capture?.requestBody).toBe(
            'token=[redacted]&keep=yes'
        )
        expect(parsed?.capture?.responseBody).toBe('Bearer [redacted]')
        expect(parsed?.path).toBe('/v1/health')
    })

    it('returns null when the log emitted no capture fields', () => {
        expect(captureOfAccessLogRecord({ RequestMethod: 'GET' })).toBeNull()
    })
})
