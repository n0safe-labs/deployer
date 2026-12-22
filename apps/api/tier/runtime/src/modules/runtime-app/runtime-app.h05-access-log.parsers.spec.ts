import { describe, expect, it } from 'vitest'

import {
    parseAccessLogLine,
    parseAccessLogLines,
    parseCombinedAccessLogLine,
} from './runtime-app.h05-access-log.parsers'

const JWT = [
    'eyJhbGciOiJIUzI1NiJ9',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    'signaturevalue',
].join('.')

describe('access-log parser matrix', () => {
    it('parses Traefik JSON and includes source in the fingerprint', () => {
        const line = JSON.stringify({
            StartUTC: '2026-12-16T10:00:00.000Z',
            RequestMethod: 'GET',
            RequestHost: 'API.example.com:443',
            RequestPath: '/login?token=super-secret#frag',
            DownstreamStatus: 200,
            Duration: 12_000_000,
            DownstreamContentSize: 512,
            ClientHost: '203.0.113.10',
            ServiceName: 'api@docker',
            RouterName: 'api',
            EntryPointName: 'web',
            RequestID: 'req-1',
        })
        const traefik = parseAccessLogLine(line, { source: 'traefik' })
        expect(traefik).toMatchObject({
            source: 'traefik',
            method: 'GET',
            hostname: 'api.example.com',
            path: '/login',
            status: 200,
            statusClass: '2xx',
            durationMs: 12,
            bytes: 512,
            clientAddress: '203.0.113.10',
            service: 'api@docker',
            router: 'api',
            entryPoint: 'web',
            requestId: 'req-1',
        })
        expect(JSON.stringify(traefik)).not.toContain('super-secret')
        const docker = parseAccessLogLine(line, { source: 'docker' })
        expect(docker?.source).toBe('docker')
        expect(docker?.fingerprint).not.toBe(traefik?.fingerprint)
    })

    it('parses Kubernetes ingress/Contour/Envoy JSON keys', () => {
        const event = parseAccessLogLine(
            JSON.stringify({
                start_time: '2026-12-16T10:00:01.000Z',
                method: 'POST',
                authority: 'api.example.com',
                path: '/orders?api_key=secret',
                response_code: 201,
                response_size: 1024,
                request_duration_ms: 25,
                downstream_remote_address: '198.51.100.4:1234',
                upstream_cluster: 'api.default',
                x_request_id: 'k8s-1',
            }),
            { source: 'kubernetes' }
        )
        expect(event).toMatchObject({
            source: 'kubernetes',
            method: 'POST',
            hostname: 'api.example.com',
            path: '/orders',
            status: 201,
            statusClass: '2xx',
            durationMs: 25,
            bytes: 1024,
            clientAddress: '198.51.100.4',
            upstream: 'api.default',
            requestId: 'k8s-1',
        })
        expect(JSON.stringify(event)).not.toContain('secret')
    })

    it('parses generic JSON access logs and redacts query/JWT/jsessionid paths', () => {
        const event = parseAccessLogLine(
            JSON.stringify({
                timestamp: 1_700_000_000,
                method: 'get',
                host: 'Example.com',
                url: `https://example.com/callback/${JWT};jsessionid=abc123?x=1#f`,
                statusCode: 404,
                duration: '12.5ms',
                bytesSent: 90,
                remoteAddr: '10.0.0.1:9999',
                service: 'web',
                requestId: 'r-1',
            }),
            { source: 'docker' }
        )
        expect(event).toMatchObject({
            source: 'docker',
            method: 'GET',
            hostname: 'example.com',
            path: '/callback/[redacted];jsessionid=[redacted]',
            status: 404,
            statusClass: '4xx',
            durationMs: 13,
            bytes: 90,
            clientAddress: '10.0.0.1',
            service: 'web',
            requestId: 'r-1',
        })
        expect(JSON.stringify(event)).not.toContain('abc123')
        expect(JSON.stringify(event)).not.toContain(JWT)
    })

    it('parses GELF JSON with embedded combined line or underscore fields', () => {
        const embedded = parseAccessLogLine(
            JSON.stringify({
                version: '1.1',
                host: 'ingress-1',
                timestamp: 1_700_000_000.5,
                short_message:
                    '203.0.113.10 - - [10/Oct/2000:13:55:36 -0700] "GET /health?token=x HTTP/1.1" 200 42 "https://ref" "ua"',
                _authorization: 'Bearer topsecret',
            }),
            { source: 'docker' }
        )
        expect(embedded).toMatchObject({
            source: 'docker',
            method: 'GET',
            hostname: 'ingress-1',
            path: '/health',
            status: 200,
            bytes: 42,
            clientAddress: '203.0.113.10',
        })
        expect(JSON.stringify(embedded)).not.toContain('topsecret')
        expect(JSON.stringify(embedded)).not.toContain('token=x')

        const fields = parseAccessLogLine(
            JSON.stringify({
                version: '1.1',
                host: 'ignored-sender',
                timestamp: 1_700_000_000,
                _method: 'PATCH',
                _http_host: 'api.example.com',
                _path: '/items?key=abc',
                _status: 500,
                _duration_ms: 30,
                _bytes: 12,
                _request_id: 'g-1',
            }),
            { source: 'docker' }
        )
        expect(fields).toMatchObject({
            method: 'PATCH',
            hostname: 'api.example.com',
            path: '/items',
            status: 500,
            statusClass: '5xx',
            durationMs: 30,
            bytes: 12,
            requestId: 'g-1',
        })
    })

    it('parses combined/common log lines and rejects non-access/malformed lines', () => {
        const combined = parseCombinedAccessLogLine(
            '203.0.113.10 - - [10/Oct/2000:13:55:36 -0700] "GET /a?b=c HTTP/1.1" 302 123 "https://ref" "ua" 0.015',
            { source: 'docker', defaultHost: 'api.example.com' }
        )
        expect(combined).toMatchObject({
            source: 'docker',
            method: 'GET',
            hostname: 'api.example.com',
            path: '/a',
            status: 302,
            statusClass: '3xx',
            bytes: 123,
            clientAddress: '203.0.113.10',
            durationMs: 15,
        })
        expect(
            parseCombinedAccessLogLine('INFO server started', {
                source: 'docker',
            })
        ).toBeNull()
        expect(parseAccessLogLine('not json', { source: 'traefik' })).toBeNull()
        expect(
            parseAccessLogLine('{"broken"', { source: 'traefik' })
        ).toBeNull()
        expect(
            parseAccessLogLine(
                JSON.stringify({
                    timestamp: '2026-12-16T10:00:00Z',
                    method: 'GET',
                    host: 'api.example.com',
                    path: '/',
                    status: 99,
                }),
                { source: 'docker' }
            )
        ).toBeNull()
    })

    it('bounds batches, skips oversized lines and never throws', () => {
        const big = `203.0.113.10 - - [10/Oct/2000:13:55:36 -0700] "GET /${'a'.repeat(70_000)} HTTP/1.1" 200 1 "-" "-"`
        const batch = parseAccessLogLines({
            lines: [
                '203.0.113.10 - - [10/Oct/2000:13:55:36 -0700] "GET /a HTTP/1.1" 200 1 "-" "-"',
                big,
                'bad line',
                '',
                '203.0.113.11 - - [10/Oct/2000:13:55:37 -0700] "POST /b HTTP/1.1" 500 2 "-" "-"',
            ],
            options: { source: 'docker', defaultHost: 'api.example.com' },
            maxLines: 10,
            maxBytes: 64 * 1024,
        })
        expect(batch.parsed).toBe(2)
        expect(batch.skipped).toBeGreaterThanOrEqual(2)
        expect(batch.malformed).toBe(1)
        expect(batch.events.map((event) => event.path)).toEqual(['/a', '/b'])

        const capped = parseAccessLogLines({
            lines: [
                '203.0.113.10 - - [10/Oct/2000:13:55:36 -0700] "GET /a HTTP/1.1" 200 1 "-" "-"',
                '203.0.113.11 - - [10/Oct/2000:13:55:37 -0700] "POST /b HTTP/1.1" 500 2 "-" "-"',
            ],
            options: { source: 'docker', defaultHost: 'api.example.com' },
            maxLines: 1,
        })
        expect(capped.parsed).toBe(1)
        expect(capped.truncated).toBe(true)
    })
})
