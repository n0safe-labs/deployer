import { describe, expect, it } from 'vitest'

import {
    hostWithoutPort,
    parseTraefikAccessLogLine,
    redactRequestPath,
} from './requests.parser'

function line(overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({
        ClientAddr: '203.0.113.7:53124',
        ClientHost: '203.0.113.7',
        RequestHost: 'api.example.com',
        RequestMethod: 'GET',
        RequestPath: '/v1/items?token=super-secret&password=hunter2',
        DownstreamStatus: 200,
        OriginStatus: 200,
        StartUTC: '2026-12-08T12:34:56.789Z',
        Duration: 12_345_678,
        DownstreamContentSize: 4096,
        RouterName: 'api@docker',
        ServiceName: 'api-svc@docker',
        EntryPointName: 'public',
        'request_User-Agent': 'curl/8.5.0',
        'request_X-Request-Id': 'req-123',
        ...overrides,
    })
}

describe('parseTraefikAccessLogLine', () => {
    it('parses an access-log line and removes the query string', () => {
        const event = parseTraefikAccessLogLine(line())

        expect(event).toMatchObject({
            method: 'GET',
            host: 'api.example.com',
            path: '/v1/items',
            status: 200,
            statusClass: '2xx',
            durationMs: 12,
            bytes: 4096,
            clientAddress: '203.0.113.7',
            userAgent: 'curl/8.5.0',
            router: 'api@docker',
            service: 'api-svc@docker',
            entryPoint: 'public',
            requestId: 'req-123',
        })
        expect(event?.occurredAt.toISOString()).toBe('2026-12-08T12:34:56.789Z')
        expect(JSON.stringify(event)).not.toContain('super-secret')
        expect(JSON.stringify(event)).not.toContain('hunter2')
    })

    it('falls back to the origin status and the client address', () => {
        const event = parseTraefikAccessLogLine(
            line({
                DownstreamStatus: undefined,
                OriginStatus: 404,
                ClientHost: undefined,
                ClientAddr: '[2001:db8::1]:8080',
            })
        )
        expect(event?.status).toBe(404)
        expect(event?.statusClass).toBe('4xx')
        expect(event?.clientAddress).toBe('2001:db8::1')
    })

    it('reads headers from RequestHeaders when the flat fields are absent', () => {
        const event = parseTraefikAccessLogLine(
            line({
                'request_User-Agent': undefined,
                'request_X-Request-Id': undefined,
                RequestHeaders: {
                    'User-Agent': 'Mozilla/5.0',
                    'X-Request-Id': 'nested-id',
                },
            })
        )
        expect(event?.userAgent).toBe('Mozilla/5.0')
        expect(event?.requestId).toBe('nested-id')
    })

    it('is stable for the same request and distinct for a different one', () => {
        const first = parseTraefikAccessLogLine(line())
        const replay = parseTraefikAccessLogLine(line())
        const other = parseTraefikAccessLogLine(line({ RequestMethod: 'POST' }))

        expect(first?.fingerprint).toBe(replay?.fingerprint)
        expect(other?.fingerprint).not.toBe(first?.fingerprint)
    })

    it('ignores ordinary Traefik logs, malformed JSON and incomplete records', () => {
        expect(
            parseTraefikAccessLogLine(
                '{"level":"info","msg":"Configuration loaded","time":"2026-12-08T12:00:00Z"}'
            )
        ).toBeNull()
        expect(parseTraefikAccessLogLine('not json')).toBeNull()
        expect(
            parseTraefikAccessLogLine(line({ RequestMethod: undefined }))
        ).toBeNull()
        expect(
            parseTraefikAccessLogLine(line({ StartUTC: 'not-a-date' }))
        ).toBeNull()
        expect(
            parseTraefikAccessLogLine(line({ DownstreamStatus: 999 }))
        ).toBeNull()
    })
})

describe('redactRequestPath', () => {
    it('drops the query and fragment', () => {
        expect(redactRequestPath('/reset?token=abc#frag')).toBe('/reset')
        expect(redactRequestPath('/health?x=1')).toBe('/health')
    })

    it('redacts a servlet session id and a JWT-shaped segment', () => {
        expect(redactRequestPath('/app;jsessionid=ABCDEF123')).toBe(
            '/app;jsessionid=[redacted]'
        )
        expect(
            redactRequestPath(
                '/activate/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop'
            )
        ).toContain('[redacted]')
    })

    it('bounded the stored path', () => {
        expect(redactRequestPath(`/${'x'.repeat(900)}`).length).toBe(512)
    })
})

describe('hostWithoutPort', () => {
    it('drops an IPv4/hostname port and an IPv6 bracket port', () => {
        expect(hostWithoutPort('example.com:443')).toBe('example.com')
        expect(hostWithoutPort('[2001:db8::1]:8443')).toBe('2001:db8::1')
        expect(hostWithoutPort('2001:db8::1')).toBe('2001:db8::1')
    })
})
