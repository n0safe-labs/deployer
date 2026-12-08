import { describe, expect, it } from 'vitest'

import {
    applyForwardedHeaders,
    buildUpstreamUrl,
    copyResponseHeaders,
    correlationIdFor,
    forwardRequestHeaders,
    gatewayErrorBody,
    gatewayErrorStatus,
    isEventStream,
} from './api-proxy'

function setCookiesOf(headers: Headers): string[] {
    return headers.getSetCookie()
}

describe('buildUpstreamUrl', () => {
    it('appends only the path after the dashboard /api prefix', () => {
        expect(
            buildUpstreamUrl('http://bff:3007', ['api', 'auth', 'get-session'])
                .href
        ).toBe('http://bff:3007/api/auth/get-session')
    })

    it('preserves the query string and a base URL trailing slash', () => {
        expect(
            buildUpstreamUrl(
                'http://bff:3007/',
                ['inbox'],
                '?state=open&limit=20'
            ).href
        ).toBe('http://bff:3007/inbox?state=open&limit=20')
        expect(
            buildUpstreamUrl('http://bff:3007', ['inbox'], 'state=open').href
        ).toBe('http://bff:3007/inbox?state=open')
    })

    it('encodes each segment instead of letting it rewrite the path', () => {
        expect(
            buildUpstreamUrl('http://bff:3007', ['inbox', 'a b']).pathname
        ).toBe('/inbox/a%20b')
    })
})

describe('forwardRequestHeaders', () => {
    it('drops host, content-length and connection but keeps the rest', () => {
        const input = new Headers({
            host: 'web.example',
            'content-length': '12',
            connection: 'keep-alive',
            authorization: 'Bearer token',
            cookie: 'session=abc',
            'content-type': 'application/json',
            'x-request-id': 'request-123',
        })

        const output = forwardRequestHeaders(input)

        expect(output.get('host')).toBeNull()
        expect(output.get('content-length')).toBeNull()
        expect(output.get('connection')).toBeNull()
        expect(output.get('authorization')).toBe('Bearer token')
        expect(output.get('cookie')).toBe('session=abc')
        expect(output.get('content-type')).toBe('application/json')
        expect(output.get('x-request-id')).toBe('request-123')
    })
})

describe('applyForwardedHeaders', () => {
    it('sets the host and protocol the browser used', () => {
        const output = applyForwardedHeaders(new Headers(), {
            host: 'web.example:8443',
            protocol: 'https:',
        })

        expect(output.get('x-forwarded-host')).toBe('web.example:8443')
        expect(output.get('x-forwarded-proto')).toBe('https')
    })

    it('leaves x-forwarded-host absent when the request carried no host', () => {
        const output = applyForwardedHeaders(new Headers(), {
            host: null,
            protocol: 'http',
        })

        expect(output.get('x-forwarded-host')).toBeNull()
        expect(output.get('x-forwarded-proto')).toBe('http')
    })

    it('appends the client address to the existing chain', () => {
        const output = applyForwardedHeaders(
            new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.2' }),
            {
                host: 'web.example',
                protocol: 'https:',
                clientAddress: '198.51.100.4',
            }
        )

        expect(output.get('x-forwarded-for')).toBe(
            '203.0.113.7, 10.0.0.2, 198.51.100.4'
        )
    })

    it('uses the client address alone when there is no chain yet', () => {
        const output = applyForwardedHeaders(new Headers(), {
            host: 'web.example',
            protocol: 'https:',
            clientAddress: ' 198.51.100.4 ',
        })

        expect(output.get('x-forwarded-for')).toBe('198.51.100.4')
    })

    it('does not invent x-forwarded-for when neither address exists', () => {
        const output = applyForwardedHeaders(new Headers(), {
            host: 'web.example',
            protocol: 'https:',
        })

        expect(output.get('x-forwarded-for')).toBeNull()
    })
})

describe('copyResponseHeaders', () => {
    it('appends every set-cookie line and drops body-encoding headers', () => {
        const upstream = new Headers({
            'content-type': 'application/json',
            'content-length': '42',
            'content-encoding': 'gzip',
            'transfer-encoding': 'chunked',
            'cache-control': 'no-store',
        })
        upstream.append('set-cookie', 'session=abc; Path=/; HttpOnly')
        upstream.append('set-cookie', 'theme=dark; Path=/')

        const output = copyResponseHeaders(upstream)

        expect(output.get('content-type')).toBe('application/json')
        expect(output.get('cache-control')).toBe('no-store')
        expect(output.get('content-length')).toBeNull()
        expect(output.get('content-encoding')).toBeNull()
        expect(output.get('transfer-encoding')).toBeNull()
        expect(setCookiesOf(output)).toEqual([
            'session=abc; Path=/; HttpOnly',
            'theme=dark; Path=/',
        ])
    })
})

describe('correlationIdFor', () => {
    it("keeps the caller's id, trimmed", () => {
        expect(correlationIdFor('  request-123  ')).toBe('request-123')
    })

    it('mints one when the caller sent nothing usable', () => {
        const generate = () => 'generated-id'
        expect(correlationIdFor(null, generate)).toBe('generated-id')
        expect(correlationIdFor('   ', generate)).toBe('generated-id')
    })
})

describe('gatewayErrorBody', () => {
    it('describes a timeout without any upstream text', () => {
        expect(gatewayErrorBody('GATEWAY_TIMEOUT', 'corr-1')).toEqual({
            code: 'GATEWAY_TIMEOUT',
            message: 'The API did not answer in time.',
            correlationId: 'corr-1',
        })
        expect(gatewayErrorStatus('GATEWAY_TIMEOUT')).toBe(504)
    })

    it('describes an unreachable upstream with a 502', () => {
        expect(gatewayErrorBody('BAD_GATEWAY', 'corr-2')).toEqual({
            code: 'BAD_GATEWAY',
            message: 'The API could not be reached.',
            correlationId: 'corr-2',
        })
        expect(gatewayErrorStatus('BAD_GATEWAY')).toBe(502)
    })
})

describe('isEventStream', () => {
    it('matches the media type with or without parameters', () => {
        expect(isEventStream('text/event-stream')).toBe(true)
        expect(isEventStream('text/event-stream; charset=utf-8')).toBe(true)
        expect(isEventStream('application/json')).toBe(false)
        expect(isEventStream(null)).toBe(false)
    })
})
