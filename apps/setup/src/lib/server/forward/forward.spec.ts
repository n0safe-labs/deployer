import { describe, expect, it } from 'vitest'

import { SETUP_CLAIM_COOKIE, SETUP_CLAIM_HEADER } from '../claim/claim'
import { buildUpstreamUrl, downstreamHeaders, upstreamHeaders } from './forward'

const TOKEN = 'test-claim-token-0123456789'

describe('buildUpstreamUrl', () => {
    it('joins the base and the original path and query without doubling slashes', () => {
        expect(
            buildUpstreamUrl('http://orch:3100/', '/setup/state', '?a=1').href
        ).toBe('http://orch:3100/setup/state?a=1')
    })
})

describe('upstreamHeaders', () => {
    it('drops hop-by-hop headers and the Host, keeps the rest', () => {
        const headers = upstreamHeaders(
            new Headers({
                host: 'setup.deployer.localhost',
                connection: 'keep-alive',
                'content-length': '12',
                'content-type': 'application/json',
                cookie: 'a=1',
                origin: 'http://setup.deployer.localhost',
            }),
            undefined
        )
        expect(headers.has('host')).toBe(false)
        expect(headers.has('connection')).toBe(false)
        expect(headers.has('content-length')).toBe(false)
        expect(headers.get('content-type')).toBe('application/json')
        expect(headers.get('cookie')).toBe('a=1')
        expect(headers.get('origin')).toBe('http://setup.deployer.localhost')
        expect(headers.get('accept-encoding')).toBe('identity')
    })

    it('turns the claim cookie into the header the orchestrator reads', () => {
        const headers = upstreamHeaders(
            new Headers({ cookie: `${SETUP_CLAIM_COOKIE}=${TOKEN}` }),
            TOKEN
        )
        expect(headers.get(SETUP_CLAIM_HEADER)).toBe(TOKEN)
    })

    it('never forwards a claim cookie that is not the token', () => {
        const headers = upstreamHeaders(
            new Headers({ cookie: `${SETUP_CLAIM_COOKIE}=forged` }),
            TOKEN
        )
        expect(headers.has(SETUP_CLAIM_HEADER)).toBe(false)
    })

    it('leaves a header the caller sent on its own', () => {
        const headers = upstreamHeaders(
            new Headers({ [SETUP_CLAIM_HEADER]: 'caller-value' }),
            TOKEN
        )
        expect(headers.get(SETUP_CLAIM_HEADER)).toBe('caller-value')
    })

    it('adds nothing when the app has no token to compare against', () => {
        const headers = upstreamHeaders(
            new Headers({ cookie: `${SETUP_CLAIM_COOKIE}=${TOKEN}` }),
            undefined
        )
        expect(headers.has(SETUP_CLAIM_HEADER)).toBe(false)
    })
})

describe('downstreamHeaders', () => {
    it('keeps every Set-Cookie and drops the stale length and encoding', () => {
        const upstream = new Headers({
            'content-type': 'application/json',
            'content-length': '99',
            'content-encoding': 'gzip',
        })
        upstream.append('set-cookie', 'a=1; Path=/')
        upstream.append('set-cookie', 'b=2; Path=/')
        const headers = downstreamHeaders(upstream)
        expect(headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/'])
        expect(headers.has('content-length')).toBe(false)
        expect(headers.has('content-encoding')).toBe(false)
        expect(headers.get('content-type')).toBe('application/json')
    })

    it('marks an event stream as unbufferable', () => {
        const headers = downstreamHeaders(
            new Headers({ 'content-type': 'text/event-stream' })
        )
        expect(headers.get('cache-control')).toBe('no-cache, no-transform')
        expect(headers.get('x-accel-buffering')).toBe('no')
    })
})
