import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'

import {
    redirectSameOrigin,
    safeSameOriginPath,
    signInRedirectUrl,
} from './redirects'

function req(url: string): NextRequest {
    return new NextRequest(url)
}

describe('safeSameOriginPath', () => {
    it('keeps valid single-slash paths (incl. query)', () => {
        expect(safeSameOriginPath('/settings')).toBe('/settings')
        expect(safeSameOriginPath('/settings?tab=a')).toBe('/settings?tab=a')
        expect(safeSameOriginPath('/')).toBe('/')
    })

    it('falls back to / for unsafe targets', () => {
        expect(safeSameOriginPath('//evil.example')).toBe('/')
        expect(safeSameOriginPath('/\\evil.example')).toBe('/')
        expect(safeSameOriginPath('/x\\y')).toBe('/')
        expect(safeSameOriginPath('https://evil.example/x')).toBe('/')
        expect(safeSameOriginPath('evil.example')).toBe('/')
        expect(safeSameOriginPath('')).toBe('/')
        expect(safeSameOriginPath('/..//evil.example')).toBe(
            '/..//evil.example'
        )
    })
})

describe('redirectSameOrigin', () => {
    it('resolves internal paths against the request origin', () => {
        const url = redirectSameOrigin(
            req('https://console.example/fleet?x=1'),
            '/unavailable'
        )
        expect(url.href).toBe('https://console.example/unavailable')
    })
})

describe('signInRedirectUrl', () => {
    it('builds /signin?redirectTo=<encoded path+search>', () => {
        const url = signInRedirectUrl(
            req('https://console.example/settings?tab=secrets'),
            '/settings?tab=secrets'
        )
        expect(url.pathname).toBe('/signin')
        expect(url.searchParams.get('redirectTo')).toBe('/settings?tab=secrets')
        expect(url.href).toContain('redirectTo=%2Fsettings%3Ftab%3Dsecrets')
    })

    it('accepts a URL or an absolute URL string as the base', () => {
        const fromUrl = signInRedirectUrl(
            new URL('https://console.example/fleet'),
            '/fleet'
        )
        expect(fromUrl.origin).toBe('https://console.example')

        const fromString = signInRedirectUrl(
            'https://console.example/fleet',
            '/fleet'
        )
        expect(fromString.searchParams.get('redirectTo')).toBe('/fleet')
    })

    it('never becomes an open redirect', () => {
        for (const bad of [
            '//evil.example/phish',
            '/\\evil.example',
            'https://evil.example',
        ]) {
            const url = signInRedirectUrl(req('https://console.example/'), bad)
            expect(url.origin).toBe('https://console.example')
            expect(url.searchParams.get('redirectTo')).toBe('/')
        }
    })
})
