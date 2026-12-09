import { describe, expect, it } from 'vitest'

import {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    isLocale,
    negotiateLocale,
} from '@deployer/bff-contracts/modules/i18n'

/**
 * The negotiation helper is the one place a request header becomes a locale.
 * These cases pin the parts a screen depends on: exact tags, base languages,
 * q-value order, the wildcard and the fallback. A regression here silently renders
 * the wrong language, so each rule is asserted directly.
 */
describe('negotiateLocale', () => {
    it('matches an exact tag', () => {
        expect(negotiateLocale('de')).toBe('de')
        expect(negotiateLocale('en')).toBe('en')
    })

    it('matches tags case-insensitively', () => {
        expect(negotiateLocale('DE')).toBe('de')
        expect(negotiateLocale('EN-us')).toBe('en')
    })

    it('falls back from a regional tag to its base language', () => {
        expect(negotiateLocale('de-AT')).toBe('de')
        expect(negotiateLocale('de-CH,fr;q=0.5')).toBe('de')
    })

    it('honours q-values over header order', () => {
        expect(negotiateLocale('de;q=0.4, en;q=0.9')).toBe('en')
        expect(negotiateLocale('en;q=0.2, de;q=0.8')).toBe('de')
    })

    it('keeps header order when q-values tie', () => {
        expect(negotiateLocale('de, en')).toBe('de')
        expect(negotiateLocale('en, de')).toBe('en')
        expect(negotiateLocale('de-AT;q=0.5, en;q=0.5')).toBe('de')
    })

    it('skips a tag the caller marked unacceptable', () => {
        expect(negotiateLocale('de;q=0, en;q=0.5')).toBe('en')
        expect(negotiateLocale('de;q=0')).toBe(DEFAULT_LOCALE)
    })

    it('treats the wildcard as the default locale', () => {
        expect(negotiateLocale('*')).toBe(DEFAULT_LOCALE)
        expect(negotiateLocale('fr, *;q=0.2')).toBe(DEFAULT_LOCALE)
        expect(negotiateLocale('*', ['de'])).toBe('de')
    })

    it('falls back to the default for empty, junk and unknown headers', () => {
        expect(negotiateLocale(undefined)).toBe(DEFAULT_LOCALE)
        expect(negotiateLocale(null)).toBe(DEFAULT_LOCALE)
        expect(negotiateLocale('')).toBe(DEFAULT_LOCALE)
        expect(negotiateLocale('   ')).toBe(DEFAULT_LOCALE)
        expect(negotiateLocale('fr')).toBe(DEFAULT_LOCALE)
        expect(negotiateLocale(';;;')).toBe(DEFAULT_LOCALE)
        expect(negotiateLocale('nonsense;q=???')).toBe(DEFAULT_LOCALE)
    })

    it('uses the first available locale when the default is not available', () => {
        expect(negotiateLocale('fr', ['de'])).toBe('de')
    })

    it('defaults the available list to the supported locales', () => {
        for (const locale of SUPPORTED_LOCALES) {
            expect(negotiateLocale(locale)).toBe(locale)
        }
    })
})

describe('isLocale', () => {
    it('accepts every supported locale', () => {
        for (const locale of SUPPORTED_LOCALES) {
            expect(isLocale(locale)).toBe(true)
        }
    })

    it('refuses anything else', () => {
        expect(isLocale('fr')).toBe(false)
        expect(isLocale('')).toBe(false)
        expect(isLocale(null)).toBe(false)
        expect(isLocale(undefined)).toBe(false)
        expect(isLocale(1)).toBe(false)
        expect(isLocale({ locale: 'en' })).toBe(false)
    })
})
