import { describe, expect, it } from 'vitest'

import {
    isInsideAutoSleepWindow,
    parseAutoSleepSchedule,
} from './auto-sleep-window'

/** Monday 2026-01-05, 00:00 UTC. Every case below is an offset from it. */
const MONDAY_UTC = Date.parse('2026-01-05T00:00:00.000Z')

function utc(hours: number, minutes = 0, dayOffset = 0): Date {
    return new Date(
        MONDAY_UTC + dayOffset * 86_400_000 + (hours * 60 + minutes) * 60_000
    )
}

describe('parseAutoSleepSchedule', () => {
    it('accepts a full schedule and defaults the day list to every day', () => {
        expect(
            parseAutoSleepSchedule({
                timezone: 'Europe/Paris',
                start: '22:00',
                end: '06:00',
                days: [1, 2, 3, 4, 5],
            })
        ).toEqual({
            timezone: 'Europe/Paris',
            start: '22:00',
            end: '06:00',
            days: [1, 2, 3, 4, 5],
        })
        expect(
            parseAutoSleepSchedule({
                timezone: 'UTC',
                start: '09:00',
                end: '17:00',
            })
        ).toEqual({ timezone: 'UTC', start: '09:00', end: '17:00' })
    })

    it('rejects an unknown zone, a 12-hour clock value and out-of-range days', () => {
        expect(
            parseAutoSleepSchedule({
                timezone: 'Mars/Olympus_Mons',
                start: '09:00',
                end: '17:00',
            })
        ).toBeNull()
        expect(
            parseAutoSleepSchedule({
                timezone: 'UTC',
                start: '9:00',
                end: '17:00',
            })
        ).toBeNull()
        expect(
            parseAutoSleepSchedule({
                timezone: 'UTC',
                start: '09:00',
                end: '17:00',
                days: [0],
            })
        ).toBeNull()
        expect(
            parseAutoSleepSchedule({
                timezone: 'UTC',
                start: '09:00',
                end: '17:00',
                days: [],
            })
        ).toBeNull()
    })
})

describe('isInsideAutoSleepWindow (same-day window)', () => {
    const schedule = {
        timezone: 'UTC',
        start: '09:00',
        end: '17:00',
    }

    it('is start-inclusive and end-exclusive', () => {
        expect(isInsideAutoSleepWindow(schedule, utc(8, 59))).toBe(false)
        expect(isInsideAutoSleepWindow(schedule, utc(9, 0))).toBe(true)
        expect(isInsideAutoSleepWindow(schedule, utc(16, 59))).toBe(true)
        expect(isInsideAutoSleepWindow(schedule, utc(17, 0))).toBe(false)
    })

    it('evaluates the window in the schedule zone, not in the host zone', () => {
        // 12:00 UTC is 07:00 in New York, before a 09:00 local start.
        expect(
            isInsideAutoSleepWindow(
                { timezone: 'America/New_York', start: '09:00', end: '17:00' },
                utc(12)
            )
        ).toBe(false)
        // 14:00 UTC is 09:00 in New York: the start boundary locally.
        expect(
            isInsideAutoSleepWindow(
                { timezone: 'America/New_York', start: '09:00', end: '17:00' },
                utc(14)
            )
        ).toBe(true)
    })

    it('follows a zone DST offset', () => {
        // 2026-07-01 10:00 UTC is 12:00 in Paris (CEST).
        expect(
            isInsideAutoSleepWindow(
                { timezone: 'Europe/Paris', start: '11:00', end: '13:00' },
                new Date('2026-07-01T10:00:00.000Z')
            )
        ).toBe(true)
    })

    it('only sleeps on the listed ISO weekdays', () => {
        const weekdays = { ...schedule, days: [1, 2, 3, 4, 5] }
        expect(isInsideAutoSleepWindow(weekdays, utc(10))).toBe(true)
        // Saturday 2026-01-10.
        expect(isInsideAutoSleepWindow(weekdays, utc(10, 0, 5))).toBe(false)
        expect(
            isInsideAutoSleepWindow({ ...schedule, days: [7] }, utc(10, 0, 6))
        ).toBe(true)
    })
})

describe('isInsideAutoSleepWindow (overnight window)', () => {
    const mondayNight = {
        timezone: 'UTC',
        start: '22:00',
        end: '06:00',
        days: [1],
    }

    it('spans midnight into the next local day', () => {
        expect(isInsideAutoSleepWindow(mondayNight, utc(21, 59))).toBe(false)
        expect(isInsideAutoSleepWindow(mondayNight, utc(22, 0))).toBe(true)
        expect(isInsideAutoSleepWindow(mondayNight, utc(23, 59))).toBe(true)
        // Tuesday 02:00 belongs to Monday's window (day 1).
        expect(isInsideAutoSleepWindow(mondayNight, utc(2, 0, 1))).toBe(true)
        expect(isInsideAutoSleepWindow(mondayNight, utc(5, 59, 1))).toBe(true)
        expect(isInsideAutoSleepWindow(mondayNight, utc(6, 0, 1))).toBe(false)
    })

    it('does not let a preceding day leak into Monday morning', () => {
        // Monday 02:00 would belong to Sunday's window, which is not listed.
        expect(isInsideAutoSleepWindow(mondayNight, utc(2, 0))).toBe(false)
        // Sunday 23:00 is Sunday's window, not Monday's.
        expect(isInsideAutoSleepWindow(mondayNight, utc(23, 0, -1))).toBe(false)
    })

    it('runs every day when days is absent', () => {
        const everyNight = { timezone: 'UTC', start: '22:00', end: '06:00' }
        expect(isInsideAutoSleepWindow(everyNight, utc(23))).toBe(true)
        expect(isInsideAutoSleepWindow(everyNight, utc(2, 0, 1))).toBe(true)
        expect(isInsideAutoSleepWindow(everyNight, utc(12))).toBe(false)
    })
})

describe('isInsideAutoSleepWindow (edge cases)', () => {
    it('treats start === end as the whole listed day', () => {
        const allDay = {
            timezone: 'UTC',
            start: '00:00',
            end: '00:00',
            days: [1],
        }
        expect(isInsideAutoSleepWindow(allDay, utc(0))).toBe(true)
        expect(isInsideAutoSleepWindow(allDay, utc(23, 59))).toBe(true)
        expect(isInsideAutoSleepWindow(allDay, utc(12, 0, 1))).toBe(false)
    })

    it('returns false for an invalid time, zone or missing schedule', () => {
        expect(
            isInsideAutoSleepWindow(
                { timezone: 'UTC', start: '9:00', end: '17:00' },
                utc(12)
            )
        ).toBe(false)
        expect(
            isInsideAutoSleepWindow(
                { timezone: 'Mars/Olympus_Mons', start: '09:00', end: '17:00' },
                utc(12)
            )
        ).toBe(false)
        expect(isInsideAutoSleepWindow(null, utc(12))).toBe(false)
        expect(isInsideAutoSleepWindow(undefined, utc(12))).toBe(false)
    })
})
