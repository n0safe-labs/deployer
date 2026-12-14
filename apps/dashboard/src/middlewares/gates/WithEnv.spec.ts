import { NextRequest, NextResponse } from 'next/server'
import { describe, expect, it } from 'vitest'

import { createWithEnv, decideEnvGate, isValidApiBaseUrl } from './WithEnv'

describe('isValidApiBaseUrl', () => {
    it('accepts absolute http(s) URLs', () => {
        expect(isValidApiBaseUrl('http://bff:3007')).toBe(true)
        expect(isValidApiBaseUrl('https://api.example.com/')).toBe(true)
        expect(isValidApiBaseUrl(' http://bff:3007 ')).toBe(true)
    })

    it('rejects empty, relative and garbage values', () => {
        expect(isValidApiBaseUrl('')).toBe(false)
        expect(isValidApiBaseUrl('   ')).toBe(false)
        expect(isValidApiBaseUrl('not-a-url')).toBe(false)
        expect(isValidApiBaseUrl('/relative/path')).toBe(false)
        expect(isValidApiBaseUrl('localhost:3000')).toBe(false)
        expect(isValidApiBaseUrl('ftp://api.example.com')).toBe(false)
    })
})

describe('decideEnvGate', () => {
    it('allows any path when the API URL is valid', () => {
        for (const p of ['/', '/settings', '/signin', '/status/acme']) {
            expect(
                decideEnvGate({ apiBaseUrl: 'http://bff:3007', pathname: p }),
                p
            ).toBe('allow')
        }
    })

    it('unavailable for empty/garbage env, except exempt paths', () => {
        const exempt = [
            '/unavailable',
            '/health',
            '/api',
            '/api/auth/get-session',
            '/favicon.ico',
            '/_next/static/chunk.js',
            '/sw.js',
            '/manifest.webmanifest',
            '/robots.txt',
        ]
        for (const p of exempt) {
            expect(decideEnvGate({ apiBaseUrl: '', pathname: p }), p).toBe(
                'allow'
            )
            expect(
                decideEnvGate({
                    apiBaseUrl: 'garbage-no-scheme',
                    pathname: p,
                }),
                p
            ).toBe('allow')
        }

        const notExempt = ['/', '/settings', '/fleet', '/signin', '/status']
        for (const p of notExempt) {
            expect(decideEnvGate({ apiBaseUrl: '', pathname: p }), p).toBe(
                'unavailable'
            )
            expect(
                decideEnvGate({
                    apiBaseUrl: '::not a url::',
                    pathname: p,
                }),
                p
            ).toBe('unavailable')
        }
    })
})

describe('WithEnv handler', () => {
    const terminal = (): Promise<NextResponse> =>
        Promise.resolve(NextResponse.next())

    it('redirects to /unavailable when env is invalid', async () => {
        const handler = createWithEnv({ getApiBaseUrl: () => '' })(terminal)
        const res = await handler(new NextRequest('http://localhost/settings'))
        expect(res.status).toBe(307)
        expect(new URL(res.headers.get('location') ?? '').pathname).toBe(
            '/unavailable'
        )
    })

    it('passes through when env is valid', async () => {
        const handler = createWithEnv({
            getApiBaseUrl: () => 'http://bff:3007',
        })(terminal)
        const res = await handler(new NextRequest('http://localhost/settings'))
        expect(res.status).toBe(200)
    })

    it('never redirects /unavailable to itself', async () => {
        const handler = createWithEnv({ getApiBaseUrl: () => '' })(terminal)
        const res = await handler(
            new NextRequest('http://localhost/unavailable')
        )
        expect(res.status).toBe(200)
    })
})
