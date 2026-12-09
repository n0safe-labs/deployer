import { describe, expect, it } from 'vitest'

import {
    DEFAULT_PREFERENCES,
    isDefaultPreferences,
    parsePreferences,
} from './model'

describe('parsePreferences', () => {
    it('returns the empty normalized value for empty or unreadable storage', () => {
        expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences(undefined)).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences('')).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences('{not json')).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences('[1,2]')).toEqual(DEFAULT_PREFERENCES)
        expect(parsePreferences('42')).toEqual(DEFAULT_PREFERENCES)
    })

    it('ignores the fields removed from older builds', () => {
        const old = {
            density: 'compact',
            timeMode: 'absolute',
            timeZone: 'utc',
            landing: '/fleet',
            motion: 'reduce',
            locale: 'fr-FR',
            extra: true,
        }
        const out = parsePreferences(JSON.stringify(old))
        expect(out).toEqual({})
        expect('density' in out).toBe(false)
        expect('landing' in out).toBe(false)
        expect('extra' in out).toBe(false)
    })

    it('does not hand out the shared defaults object', () => {
        expect(parsePreferences(null)).not.toBe(DEFAULT_PREFERENCES)
    })
})

describe('isDefaultPreferences', () => {
    it('is true for the only value this module produces', () => {
        expect(isDefaultPreferences(parsePreferences(null))).toBe(true)
    })
})
