import { describe, expect, it } from 'vitest'

import {
    DEFAULT_PREFERENCES,
    formatAbsolute,
    isDefaultPreferences,
    parsePreferences,
    previewFormats,
    resolveLocale,
    serializePreferences,
} from './model'

describe('parsePreferences', () => {
    it('returns the defaults for empty or unreadable storage', () => {
        expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences(undefined)).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences('')).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences('{not json')).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences('[1,2]')).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences('42')).toEqual(DEFAULT_PREFERENCES)
    })

    it('reads valid values back', () => {
        const stored = {
            density: 'compact',
            timeMode: 'absolute',
            timeZone: 'utc',
            landing: '/fleet',
            motion: 'reduce',
            locale: 'fr-FR',
        }
        expect(parsePreferences(JSON.stringify(stored))).toEqual(stored)
    })

    it('replaces only the invalid fields', () => {
        const out = parsePreferences({
            density: 'huge',
            timeMode: 'absolute',
            landing: '/nope',
        })
        expect(out.density).toBe('comfortable')
        expect(out.timeMode).toBe('absolute')
        expect(out.landing).toBe('/')
    })

    it('ignores unknown keys and wrong types', () => {
        const out = parsePreferences({ density: 7, extra: true })
        expect(out).toEqual(DEFAULT_PREFERENCES)
        expect('extra' in out).toBe(false)
    })

    it('round-trips through serialize', () => {
        const prefs = { ...DEFAULT_PREFERENCES, density: 'compact' as const }
        expect(parsePreferences(serializePreferences(prefs))).toEqual(prefs)
    })

    it('does not hand out the shared defaults object', () => {
        expect(parsePreferences(null)).not.toBe(DEFAULT_PREFERENCES)
    })
})

describe('isDefaultPreferences', () => {
    it('is true for the defaults and false after a change', () => {
        expect(isDefaultPreferences({ ...DEFAULT_PREFERENCES })).toBe(true)
        expect(
            isDefaultPreferences({ ...DEFAULT_PREFERENCES, timeZone: 'utc' })
        ).toBe(false)
    })
})

describe('locale and time formatting', () => {
    it('lets the browser decide for "browser"', () => {
        expect(resolveLocale('browser')).toBeUndefined()
        expect(resolveLocale('fr-FR')).toBe('fr-FR')
    })

    it('shows an em dash for missing or invalid moments', () => {
        const prefs = { timeZone: 'utc', locale: 'en-US' } as const
        expect(formatAbsolute(null, prefs)).toBe('—')
        expect(formatAbsolute('not a date', prefs)).toBe('—')
    })

    it('formats in UTC when asked', () => {
        const out = formatAbsolute('2026-03-04T23:30:00Z', {
            timeZone: 'utc',
            locale: 'en-US',
        })
        expect(out).toContain('Mar 4, 2026')
    })

    it('previews a number in the chosen locale', () => {
        const out = previewFormats(
            { timeZone: 'utc', locale: 'en-US' },
            new Date('2026-03-04T10:00:00Z')
        )
        expect(out.number).toBe('1,234,567.89')
        expect(out.percent).toBe('42.7%')
    })
})
