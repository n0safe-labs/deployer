import { describe, expect, it } from 'vitest'

import {
    DEFAULT_LOCALE,
    LOCALE_COOKIE,
    SUPPORTED_LOCALES,
    isLocale,
    resolveLocale,
} from './locales'

describe('resolveLocale', () => {
    it('uses a valid cookie before the Accept-Language header', () => {
        expect(
            resolveLocale({
                cookie: 'de',
                acceptLanguage: 'en-US,en;q=0.9',
            })
        ).toBe('de')
    })

    it('negotiates the header when the cookie is absent', () => {
        expect(
            resolveLocale({ acceptLanguage: 'de-AT,de;q=0.9,en;q=0.5' })
        ).toBe('de')
    })

    it('ignores a stale or unsupported cookie', () => {
        expect(
            resolveLocale({ cookie: 'fr', acceptLanguage: 'de;q=0.8' })
        ).toBe('de')
        expect(resolveLocale({ cookie: 'fr' })).toBe(DEFAULT_LOCALE)
    })

    it('falls back to the default for an empty request', () => {
        expect(resolveLocale({})).toBe(DEFAULT_LOCALE)
        expect(resolveLocale({ cookie: null, acceptLanguage: null })).toBe(
            DEFAULT_LOCALE
        )
    })
})

describe('locale model', () => {
    it('matches the contract list', () => {
        expect(SUPPORTED_LOCALES).toEqual(['en', 'de'])
        expect(DEFAULT_LOCALE).toBe('en')
        expect(isLocale('de')).toBe(true)
        expect(isLocale('fr')).toBe(false)
    })

    it('namespaces the cookie like the other console state', () => {
        expect(LOCALE_COOKIE).toBe('deployer.locale')
    })
})
