import { describe, expect, it } from 'vitest'

import { formatRelative } from './time'

describe('formatRelative', () => {
    const now = new Date('2026-11-19T14:04:00.000Z')

    it('says how long ago', () => {
        expect(formatRelative(new Date('2026-11-19T14:00:00.000Z'), now)).toBe(
            '4 minutes ago'
        )
    })
    it('says how long until, for the future', () => {
        expect(formatRelative(new Date('2026-11-19T16:04:00.000Z'), now)).toBe(
            'in 2 hours'
        )
    })
})
