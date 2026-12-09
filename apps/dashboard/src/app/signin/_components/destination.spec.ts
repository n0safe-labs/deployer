import { describe, expect, it } from 'vitest'

import { safeDestination } from './destination'

describe('safeDestination', () => {
    it('keeps an in-app path', () => {
        expect(safeDestination('/settings/account?tab=1')).toBe(
            '/settings/account?tab=1'
        )
    })

    it('falls back for missing, relative and protocol-relative values', () => {
        expect(safeDestination(undefined)).toBe('/')
        expect(safeDestination('')).toBe('/')
        expect(safeDestination('settings')).toBe('/')
        expect(safeDestination('//evil.com')).toBe('/')
        expect(safeDestination('/\\evil.com')).toBe('/')
        expect(safeDestination('/%5Cevil.com')).toBe('/')
        expect(safeDestination('https://evil.com')).toBe('/')
    })

    it('reads the first value of a repeated parameter', () => {
        expect(safeDestination(['/fleet', '/groups'])).toBe('/fleet')
        expect(safeDestination(['//evil.com', '/fleet'])).toBe('/')
    })
})
