import { describe, expect, it } from 'vitest'

import {
    DEFERRED_BUSY_MS,
    shouldPaintDeferred,
    staleSinceLabel,
} from './deferred-model'

describe('shouldPaintDeferred', () => {
    it('paints only a busy region whose window has elapsed', () => {
        expect(shouldPaintDeferred(true, true)).toBe(true)
        expect(shouldPaintDeferred(true, false)).toBe(false)
        expect(shouldPaintDeferred(false, true)).toBe(false)
        expect(shouldPaintDeferred(false, false)).toBe(false)
    })

    it('waits 180 ms', () => {
        expect(DEFERRED_BUSY_MS).toBe(180)
    })
})

describe('staleSinceLabel', () => {
    const now = new Date('2026-12-08T12:45:00.000Z')

    it('names a moment today, this year and older, in UTC', () => {
        expect(staleSinceLabel('2026-12-08T12:41:00.000Z', now)).toBe(
            'Not updating since 12:41'
        )
        expect(staleSinceLabel('2026-12-07T12:41:00.000Z', now)).toBe(
            'Not updating since 7 Dec, 12:41'
        )
        expect(staleSinceLabel('2025-12-08T12:41:00.000Z', now)).toBe(
            'Not updating since 8 Dec 2025, 12:41'
        )
    })

    it('pads the clock to two digits', () => {
        expect(staleSinceLabel('2026-12-08T09:05:00.000Z', now)).toBe(
            'Not updating since 09:05'
        )
    })

    it('accepts epoch milliseconds and Date objects', () => {
        const moment = Date.UTC(2026, 11, 8, 12, 41)
        expect(staleSinceLabel(moment, now)).toBe('Not updating since 12:41')
        expect(staleSinceLabel(new Date(moment), now)).toBe(
            'Not updating since 12:41'
        )
    })

    it('treats the epoch-0 sentinel as nothing to say', () => {
        expect(staleSinceLabel(0, now)).toBeNull()
        expect(staleSinceLabel(-1, now)).toBeNull()
    })

    it('is null for missing or unreadable input', () => {
        expect(staleSinceLabel(null, now)).toBeNull()
        expect(staleSinceLabel(undefined, now)).toBeNull()
        expect(staleSinceLabel('', now)).toBeNull()
        expect(staleSinceLabel('not a date', now)).toBeNull()
        expect(staleSinceLabel(Number.NaN, now)).toBeNull()
        expect(staleSinceLabel(Number.POSITIVE_INFINITY, now)).toBeNull()
    })
})
