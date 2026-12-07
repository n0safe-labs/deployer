import { describe, expect, it } from 'vitest'

import {
    backoffDelayMs,
    describeBackoff,
    describeCron,
    estimateWaitMs,
    heartbeatState,
    isValidCron,
    isValidTimezone,
    minIntervalMs,
    nextRuns,
    overlapRisk,
    parseCron,
    presetFor,
    queuePosition,
    usagePercent,
    type BackoffSettings,
} from './model'

const utc = (y: number, mo: number, d: number, h = 0, mi = 0) =>
    Date.UTC(y, mo - 1, d, h, mi)
const iso = (ms: number | undefined) =>
    ms === undefined ? 'none' : new Date(ms).toISOString()

function schedule(expression: string) {
    const parsed = parseCron(expression)
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.schedule
}

describe('parseCron', () => {
    it('expands a star to the whole range', () => {
        const s = schedule('* * * * *')
        expect(s.minutes).toHaveLength(60)
        expect(s.hours).toHaveLength(24)
        expect(s.daysOfMonth).toHaveLength(31)
        expect(s.months).toHaveLength(12)
        expect(s.daysOfWeek).toEqual([0, 1, 2, 3, 4, 5, 6])
    })

    it('reads lists, ranges and steps', () => {
        const s = schedule('0,30 9-17/4 1,15 */3 1-5')
        expect(s.minutes).toEqual([0, 30])
        expect(s.hours).toEqual([9, 13, 17])
        expect(s.daysOfMonth).toEqual([1, 15])
        expect(s.months).toEqual([1, 4, 7, 10])
        expect(s.daysOfWeek).toEqual([1, 2, 3, 4, 5])
    })

    it('reads a step on a single value as "from there to the end"', () => {
        expect(schedule('5/20 * * * *').minutes).toEqual([5, 25, 45])
    })

    it('folds 7 into Sunday', () => {
        expect(schedule('0 0 * * 7').daysOfWeek).toEqual([0])
        expect(schedule('0 0 * * 0,7').daysOfWeek).toEqual([0])
    })

    it('accepts month and day names in any case', () => {
        expect(schedule('0 0 * JAN,mar Mon-Fri').months).toEqual([1, 3])
        expect(schedule('0 0 * * Mon-Fri').daysOfWeek).toEqual([1, 2, 3, 4, 5])
    })

    it('expands macros', () => {
        expect(schedule('@hourly').raw.minute).toBe('0')
        expect(schedule('@daily').raw.hour).toBe('0')
        expect(schedule('@weekly').raw.dayOfWeek).toBe('0')
        expect(schedule('@monthly').raw.dayOfMonth).toBe('1')
        expect(schedule('@yearly').raw.month).toBe('1')
    })

    it('tolerates extra whitespace', () => {
        expect(isValidCron('  */5   *  * *   * ')).toBe(true)
    })

    it('rejects the wrong number of fields and says how many it saw', () => {
        const result = parseCron('* * * *')
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error).toContain('4')
        expect(parseCron('').ok).toBe(false)
        expect(parseCron('* * * * * *').ok).toBe(false)
    })

    it.each([
        ['60 * * * *'],
        ['* 24 * * *'],
        ['* * 0 * *'],
        ['* * 32 * *'],
        ['* * * 13 *'],
        ['* * * * 8'],
        ['5-1 * * * *'],
        ['*/0 * * * *'],
        ['*/x * * * *'],
        ['1,,2 * * * *'],
        ['a * * * *'],
        ['1-2-3 * * * *'],
        ['*/5/2 * * * *'],
    ])('rejects %s', (expression) => {
        expect(isValidCron(expression)).toBe(false)
    })

    it('names the field that is wrong', () => {
        const result = parseCron('0 25 * * *')
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error).toMatch(/^Hour/)
    })

    it('marks which day fields were left open', () => {
        const open = schedule('0 0 * * 1')
        expect(open.dayOfMonthAny).toBe(true)
        expect(open.dayOfWeekAny).toBe(false)
    })
})

describe('nextRuns', () => {
    it('lists a step schedule in order', () => {
        const runs = nextRuns('*/15 * * * *', utc(2026, 1, 1, 0, 0), 3)
        expect(runs.map(iso)).toEqual([
            '2026-01-01T00:15:00.000Z',
            '2026-01-01T00:30:00.000Z',
            '2026-01-01T00:45:00.000Z',
        ])
    })

    it('never returns the instant it starts from', () => {
        const runs = nextRuns('0 9 * * *', utc(2026, 1, 1, 9, 0), 2)
        expect(runs.map(iso)).toEqual([
            '2026-01-02T09:00:00.000Z',
            '2026-01-03T09:00:00.000Z',
        ])
    })

    it('returns a run that is one minute away', () => {
        expect(iso(nextRuns('1 0 * * *', utc(2026, 1, 1, 0, 0), 1)[0])).toBe(
            '2026-01-01T00:01:00.000Z'
        )
    })

    it('rolls over hours, days and months', () => {
        const runs = nextRuns('30 23 31 * *', utc(2026, 1, 31, 23, 30), 3)
        expect(runs.map(iso)).toEqual([
            '2026-03-31T23:30:00.000Z',
            '2026-05-31T23:30:00.000Z',
            '2026-07-31T23:30:00.000Z',
        ])
    })

    it('skips the weekend for 1-5', () => {
        // 2026-01-02 is a Friday.
        const runs = nextRuns('0 9 * * 1-5', utc(2026, 1, 2, 10, 0), 3)
        expect(runs.map(iso)).toEqual([
            '2026-01-05T09:00:00.000Z',
            '2026-01-06T09:00:00.000Z',
            '2026-01-07T09:00:00.000Z',
        ])
    })

    it('runs on either day field when both are restricted', () => {
        // The first of the month, or any Monday. 2026-01-05 is a Monday.
        const runs = nextRuns('0 0 1 * 1', utc(2026, 1, 1, 0, 0), 5)
        expect(runs.map(iso)).toEqual([
            '2026-01-05T00:00:00.000Z',
            '2026-01-12T00:00:00.000Z',
            '2026-01-19T00:00:00.000Z',
            '2026-01-26T00:00:00.000Z',
            '2026-02-01T00:00:00.000Z',
        ])
    })

    it('finds a leap day years ahead', () => {
        expect(iso(nextRuns('0 0 29 2 *', utc(2026, 1, 1), 1)[0])).toBe(
            '2028-02-29T00:00:00.000Z'
        )
    })

    it('gives up on a date that does not exist', () => {
        expect(nextRuns('0 0 31 2 *', utc(2026, 1, 1), 3)).toEqual([])
    })

    it('returns nothing for an invalid expression or count', () => {
        expect(nextRuns('nope', utc(2026, 1, 1), 5)).toEqual([])
        expect(nextRuns('* * * * *', utc(2026, 1, 1), 0)).toEqual([])
    })

    it('honours a time zone, winter and summer', () => {
        expect(
            iso(nextRuns('0 9 * * *', utc(2026, 1, 15), 1, 'Europe/Paris')[0])
        ).toBe('2026-01-15T08:00:00.000Z')
        expect(
            iso(nextRuns('0 9 * * *', utc(2026, 7, 15), 1, 'Europe/Paris')[0])
        ).toBe('2026-07-15T07:00:00.000Z')
    })

    it('uses the zone for the day of the week as well', () => {
        // 23:30 UTC on Sunday 2026-01-04 is already Monday 00:30 in Paris.
        const runs = nextRuns(
            '0 1 * * 1',
            utc(2026, 1, 4, 23, 30),
            1,
            'Europe/Paris'
        )
        expect(iso(runs[0])).toBe('2026-01-05T00:00:00.000Z')
    })

    it('returns an empty list for an unknown zone', () => {
        expect(
            nextRuns('* * * * *', utc(2026, 1, 1), 2, 'Mars/Olympus')
        ).toEqual([])
    })

    it('accepts a Date as the start', () => {
        expect(
            nextRuns('0 * * * *', new Date(utc(2026, 1, 1, 0, 30)), 1)
        ).toEqual([utc(2026, 1, 1, 1, 0)])
    })

    it('returns exactly the count asked for', () => {
        expect(nextRuns('* * * * *', utc(2026, 1, 1), 5)).toHaveLength(5)
    })
})

describe('isValidTimezone', () => {
    it('knows real zones and refuses made-up ones', () => {
        expect(isValidTimezone('UTC')).toBe(true)
        expect(isValidTimezone('America/New_York')).toBe(true)
        expect(isValidTimezone('Nowhere/Land')).toBe(false)
    })
})

describe('minIntervalMs and overlapRisk', () => {
    it('measures the tightest gap', () => {
        expect(minIntervalMs('*/10 * * * *', utc(2026, 1, 1))).toBe(600_000)
        expect(minIntervalMs('0 9 * * *', utc(2026, 1, 1))).toBe(86_400_000)
    })

    it('finds the tightest gap of an uneven schedule', () => {
        // 09:00 and 09:05 every day: the closest pair is five minutes apart.
        expect(minIntervalMs('0,5 9 * * *', utc(2026, 1, 1))).toBe(300_000)
    })

    it('is null when there are not two runs to compare', () => {
        expect(minIntervalMs('0 0 31 2 *', utc(2026, 1, 1))).toBeNull()
    })

    it('warns when the timeout is longer than the gap', () => {
        expect(
            overlapRisk({
                cron: '*/5 * * * *',
                timeoutSeconds: 600,
                from: utc(2026, 1, 1),
            })
        ).toEqual({
            gapMs: 300_000,
        })
    })

    it('does not warn when the run fits', () => {
        expect(
            overlapRisk({
                cron: '*/5 * * * *',
                timeoutSeconds: 120,
                from: utc(2026, 1, 1),
            })
        ).toBeNull()
        expect(
            overlapRisk({
                cron: '*/5 * * * *',
                timeoutSeconds: 300,
                from: utc(2026, 1, 1),
            })
        ).toBeNull()
    })
})

describe('presetFor', () => {
    it('names the presets and calls anything else custom', () => {
        expect(presetFor('* * * * *')).toBe('minute')
        expect(presetFor('0  * * * *')).toBe('hourly')
        expect(presetFor('0 0 * * *')).toBe('daily')
        expect(presetFor('0 0 * * 1')).toBe('weekly')
        expect(presetFor('5 4 * * *')).toBe('custom')
    })
})

describe('describeCron', () => {
    it.each([
        ['* * * * *', 'Every minute'],
        ['*/5 * * * *', 'Every 5 minutes'],
        ['*/1 * * * *', 'Every minute'],
        ['0 * * * *', 'Every hour, on the hour'],
        ['15 * * * *', 'Every hour at minute 15'],
        ['0 */6 * * *', 'Every 6 hours, on the hour'],
        ['30 */2 * * *', 'Every 2 hours at minute 30'],
        ['30 9 * * *', 'Every day at 09:30'],
        ['0 9,17 * * *', 'Every day at 09:00 and 17:00'],
        ['0 9 * * 1-5', 'Every weekday at 09:00'],
        ['0 10 * * 0,6', 'Every weekend at 10:00'],
        ['0 0 * * 0', 'Every Sunday at 00:00'],
        ['0 8 * * 1,3,5', 'Every Monday, Wednesday and Friday at 08:00'],
        ['0 0 1 * *', 'On day 1 of the month at 00:00'],
        ['0 0 1,15 * *', 'On day 1 and 15 of the month at 00:00'],
        ['0 0 1 1 *', 'On day 1 in January at 00:00'],
        ['0 0 * 6 *', 'Every day in June at 00:00'],
        ['@daily', 'Every day at 00:00'],
        ['@hourly', 'Every hour, on the hour'],
        ['*/15 * * * 1-5', 'Every 15 minutes, on weekdays'],
        ['* 9-17 * * *', 'Every minute from 09:00 to 17:59'],
        ['0 0 1 * 1', 'On day 1 and every Monday at 00:00'],
    ])('%s reads as "%s"', (expression, words) => {
        expect(describeCron(expression)).toBe(words)
    })

    it('says so when the schedule is not valid', () => {
        expect(describeCron('nope')).toBe('Not a valid schedule')
        expect(describeCron('61 * * * *')).toBe('Not a valid schedule')
    })

    it('still describes a pattern it has no phrase for', () => {
        expect(describeCron('1-10 3 * * *')).toBe('At minute 1-10, hour 3')
    })
})

describe('backoff', () => {
    const exponential: BackoffSettings = {
        strategy: 'exponential',
        initialBackoffMs: 10_000,
        maxBackoffMs: 300_000,
        multiplier: 2,
        jitterRatio: 0,
    }

    it('doubles each time and stops at the ceiling', () => {
        expect(
            [1, 2, 3, 4, 5, 6].map((n) => backoffDelayMs(exponential, n))
        ).toEqual([10_000, 20_000, 40_000, 80_000, 160_000, 300_000])
    })

    it('adds a step each time for linear', () => {
        const linear: BackoffSettings = {
            ...exponential,
            strategy: 'linear',
            initialBackoffMs: 5_000,
        }
        expect([1, 2, 3].map((n) => backoffDelayMs(linear, n))).toEqual([
            5_000, 10_000, 15_000,
        ])
    })

    it('stays put for fixed', () => {
        const fixed: BackoffSettings = {
            ...exponential,
            strategy: 'fixed',
            initialBackoffMs: 30_000,
        }
        expect([1, 5].map((n) => backoffDelayMs(fixed, n))).toEqual([
            30_000, 30_000,
        ])
    })

    it('treats attempt 0 as the first failure', () => {
        expect(backoffDelayMs(exponential, 0)).toBe(10_000)
    })

    it('describes a policy in words', () => {
        expect(describeBackoff(exponential)).toBe(
            'Exponential, 10 s up to 5 min'
        )
        expect(
            describeBackoff({
                ...exponential,
                strategy: 'fixed',
                initialBackoffMs: 30_000,
            })
        ).toBe('Fixed, 30 s')
        expect(
            describeBackoff({
                ...exponential,
                strategy: 'exponential_jitter',
                initialBackoffMs: 500,
                maxBackoffMs: 5_400_000,
            })
        ).toBe('Exponential with jitter, 500 ms up to 1 h 30 min')
    })
})

describe('queue maths', () => {
    it('numbers the waiting jobs oldest first', () => {
        const waiting = [
            { id: 'b', createdAt: '2026-01-01T00:02:00Z' },
            { id: 'a', createdAt: '2026-01-01T00:01:00Z' },
            { id: 'c', createdAt: '2026-01-01T00:03:00Z' },
        ]
        expect(queuePosition(waiting, 'a')).toBe(1)
        expect(queuePosition(waiting, 'b')).toBe(2)
        expect(queuePosition(waiting, 'c')).toBe(3)
        expect(queuePosition(waiting, 'z')).toBeNull()
    })

    it('does not wait when a slot is free', () => {
        expect(
            estimateWaitMs({
                position: 1,
                running: 0,
                limit: 2,
                averageMs: 60_000,
            })
        ).toBe(0)
        expect(
            estimateWaitMs({
                position: 2,
                running: 0,
                limit: 2,
                averageMs: 60_000,
            })
        ).toBe(0)
    })

    it('waits half a run for the first slot when everything is busy', () => {
        expect(
            estimateWaitMs({
                position: 1,
                running: 2,
                limit: 2,
                averageMs: 60_000,
            })
        ).toBe(30_000)
    })

    it('adds a whole run for every further wave', () => {
        expect(
            estimateWaitMs({
                position: 3,
                running: 2,
                limit: 2,
                averageMs: 60_000,
            })
        ).toBe(90_000)
        expect(
            estimateWaitMs({
                position: 2,
                running: 1,
                limit: 2,
                averageMs: 60_000,
            })
        ).toBe(30_000)
    })

    it('has no estimate when the limit leaves no slot', () => {
        expect(
            estimateWaitMs({
                position: 1,
                running: 0,
                limit: 0,
                averageMs: 60_000,
            })
        ).toBeNull()
        expect(
            estimateWaitMs({
                position: 0,
                running: 0,
                limit: 2,
                averageMs: 60_000,
            })
        ).toBeNull()
    })

    it('grades a heartbeat by its age', () => {
        expect(heartbeatState(2_000)).toBe('healthy')
        expect(heartbeatState(14_999)).toBe('healthy')
        expect(heartbeatState(15_000)).toBe('slow')
        expect(heartbeatState(59_999)).toBe('slow')
        expect(heartbeatState(60_000)).toBe('stale')
    })

    it('computes how much of a limit is used', () => {
        expect(usagePercent(2, 4)).toBe(50)
        expect(usagePercent(5, 4)).toBe(100)
        expect(usagePercent(0, 0)).toBe(0)
        expect(usagePercent(1, 0)).toBe(100)
    })
})
