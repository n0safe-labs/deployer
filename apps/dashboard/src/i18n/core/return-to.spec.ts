import { describe, expect, it } from 'vitest'

import { safeReturnTo } from './return-to'

const ORIGIN = 'http://localhost:3000'

describe('safeReturnTo', () => {
    it('keeps a same-origin path', () => {
        expect(safeReturnTo('/ok', ORIGIN)).toBe('/ok')
    })

    it('keeps the query and hash', () => {
        expect(safeReturnTo('/settings/flags?x=1#y', ORIGIN)).toBe(
            '/settings/flags?x=1#y'
        )
    })

    it('accepts the request URL as the base, not only an origin', () => {
        expect(safeReturnTo('/ok', `${ORIGIN}/api/locale`)).toBe('/ok')
    })

    it('refuses every off-site or malformed target', () => {
        const unsafe: readonly unknown[] = [
            '//evil.com',
            '/\\evil.com', // WHATWG treats `\` as `/`: parses as `//evil.com`.
            '/..//evil.com', // Normalises to the same-origin path `//evil.com`.
            'https://evil.com',
            'javascript:alert(1)',
            '',
            null,
            '/\t/evil.com', // Tab is stripped, so this resolves to evil.com.
        ]

        for (const value of unsafe) {
            expect(
                safeReturnTo(value, `${ORIGIN}/api/locale`),
                String(value)
            ).toBe('/')
        }
    })

    it('refuses an unparseable base', () => {
        expect(safeReturnTo('/ok', 'not a url')).toBe('/')
    })
})
