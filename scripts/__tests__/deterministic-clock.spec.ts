import { describe, expect, it } from 'vitest'

import { createTestClock } from '../../packages/shared-utils/src/testing/clock'

describe('deterministic script specs with TestClock', () => {
    it('advances and formats ISO timestamps without reading the wall clock', () => {
        const clock = createTestClock()

        expect(clock.iso()).toBe('2026-01-01T00:00:00.000Z')
        clock.advance(250)
        expect(clock.iso()).toBe('2026-01-01T00:00:00.250Z')
        clock.advance(1000)
        expect(clock.iso()).toBe('2026-01-01T00:00:01.250Z')
        expect(clock.nowMs()).toBe(Date.parse('2026-01-01T00:00:01.250Z'))

        clock.reset()
        expect(clock.iso()).toBe('2026-01-01T00:00:00.000Z')
    })

    it('throws RangeError on invalid advance and keeps the instant stable', () => {
        const clock = createTestClock('2026-01-01T00:00:00.000Z')

        expect(() => clock.advance(-1)).toThrow(RangeError)
        expect(() => clock.advance(Number.NaN)).toThrow(RangeError)
        expect(() => clock.advance(Number.POSITIVE_INFINITY)).toThrow(
            RangeError
        )
        expect(() => clock.advance(0.5)).toThrow(RangeError)
        expect(clock.iso()).toBe('2026-01-01T00:00:00.000Z')
    })
})
