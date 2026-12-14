import { describe, expect, it } from 'vitest'

import { trimTrailingSlash } from './strings'

describe('trimTrailingSlash', () => {
    it('strips ALL trailing slashes', () => {
        const cases: readonly (readonly [string, string])[] = [
            ['', ''],
            ['/', ''],
            ['//', ''],
            ['http://e.com/', 'http://e.com'],
            ['http://e.com//', 'http://e.com'],
            ['http://e.com/a/b//', 'http://e.com/a/b'],
            ['http://e.com', 'http://e.com'],
            ['http://', 'http:'],
        ]
        for (const [input, expected] of cases) {
            expect(trimTrailingSlash(input)).toBe(expected)
        }
    })
})
