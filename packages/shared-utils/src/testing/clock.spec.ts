import { describe, expect, it } from 'vitest'

import { createTestClock } from './clock'

describe('createTestClock', () => {
    it('starts at a fixed default instant', () => {
        const clock = createTestClock()
        expect(clock.iso()).toBe('2026-01-01T00:00:00.000Z')
        expect(clock.nowMs()).toBe(Date.parse('2026-01-01T00:00:00.000Z'))
        expect(clock.now().toISOString()).toBe('2026-01-01T00:00:00.000Z')
    })

    it('accepts Date, string, and number starts and clones Date input', () => {
        const start = new Date('2026-06-01T12:00:00.000Z')
        const fromDate = createTestClock(start)
        const fromString = createTestClock('2026-06-01T12:00:00.000Z')
        const fromNumber = createTestClock(
            Date.parse('2026-06-01T12:00:00.000Z')
        )

        start.setUTCFullYear(2030)
        expect(fromDate.iso()).toBe('2026-06-01T12:00:00.000Z')
        expect(fromString.iso()).toBe('2026-06-01T12:00:00.000Z')
        expect(fromNumber.iso()).toBe('2026-06-01T12:00:00.000Z')
    })

    it('advances deterministically and returns copies', () => {
        const clock = createTestClock()
        const returned = clock.advance(1500)

        expect(returned.toISOString()).toBe('2026-01-01T00:00:01.500Z')
        expect(clock.iso()).toBe('2026-01-01T00:00:01.500Z')
        expect(clock.nowMs()).toBe(Date.parse('2026-01-01T00:00:01.500Z'))

        returned.setUTCFullYear(2030)
        const now = clock.now()
        now.setUTCFullYear(2030)
        expect(clock.iso()).toBe('2026-01-01T00:00:01.500Z')
        expect(clock.now()).not.toBe(clock.now())

        expect(clock.advance(0).toISOString()).toBe('2026-01-01T00:00:01.500Z')
    })

    it('sets string, Date, and number instants', () => {
        const clock = createTestClock()

        expect(clock.set('2027-02-03T04:05:06.789Z').toISOString()).toBe(
            '2027-02-03T04:05:06.789Z'
        )
        expect(clock.iso()).toBe('2027-02-03T04:05:06.789Z')

        const instant = new Date('2028-03-04T05:06:07.000Z')
        clock.set(instant)
        instant.setUTCFullYear(2030)
        expect(clock.iso()).toBe('2028-03-04T05:06:07.000Z')

        clock.set(Date.parse('2029-04-05T06:07:08.000Z'))
        expect(clock.iso()).toBe('2029-04-05T06:07:08.000Z')
    })

    it('resets to the initial instant', () => {
        const clock = createTestClock('2026-06-01T00:00:00.000Z')
        clock.advance(5000)
        expect(clock.iso()).toBe('2026-06-01T00:00:05.000Z')

        expect(clock.reset().toISOString()).toBe('2026-06-01T00:00:00.000Z')
        expect(clock.iso()).toBe('2026-06-01T00:00:00.000Z')
    })

    it('rejects invalid advances without mutating state', () => {
        const clock = createTestClock()
        const invalid = [
            -1,
            -0.5,
            0.5,
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            Number.MAX_SAFE_INTEGER,
        ]
        for (const ms of invalid) {
            expect(() => clock.advance(ms)).toThrow(RangeError)
        }
        expect(clock.iso()).toBe('2026-01-01T00:00:00.000Z')
    })

    it('rejects invalid set values without mutating state', () => {
        const clock = createTestClock()
        const invalid: (Date | string | number)[] = [
            new Date(Number.NaN),
            'not-a-date',
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            1.5,
        ]
        for (const value of invalid) {
            expect(() => clock.set(value)).toThrow(RangeError)
        }
        expect(clock.iso()).toBe('2026-01-01T00:00:00.000Z')
    })
})
