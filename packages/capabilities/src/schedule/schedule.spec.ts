import { describe, expect, it } from 'vitest'

import {
    decideOverlap,
    nextRunAt,
    parseCron,
    parseInterval,
    planScheduleTick,
} from './schedule'

import type { TickSchedule } from './schedule'

const at = (iso: string): Date => new Date(iso)

describe('parseCron', () => {
    it('reads a five-field expression into sorted values', () => {
        const parsed = parseCron('*/15 9-17 * * 1-5')
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.fields.minutes).toEqual([0, 15, 30, 45])
        expect(parsed.fields.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17])
        expect(parsed.fields.daysOfWeek).toEqual([1, 2, 3, 4, 5])
        expect(parsed.fields.dayOfMonthRestricted).toBe(false)
        expect(parsed.fields.dayOfWeekRestricted).toBe(true)
    })

    it('accepts lists, ranges and steps together', () => {
        const parsed = parseCron('0,30 1-3/2 1,15 1-6 *')
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.fields.minutes).toEqual([0, 30])
        expect(parsed.fields.hours).toEqual([1, 3])
        expect(parsed.fields.daysOfMonth).toEqual([1, 15])
        expect(parsed.fields.months).toEqual([1, 2, 3, 4, 5, 6])
    })

    it('treats 7 as Sunday', () => {
        const parsed = parseCron('0 0 * * 7')
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.fields.daysOfWeek).toEqual([0])
    })

    it('names the field a value is out of range in', () => {
        const parsed = parseCron('0 90 * * *')
        expect(parsed.ok).toBe(false)
        if (parsed.ok) return
        expect(parsed.reason).toContain('hour:')
        expect(parsed.reason).toContain('90')
    })

    it('expands the standard cron macros', () => {
        const parsed = parseCron('@daily')
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.fields.hours).toEqual([0])
        expect(parsed.fields.minutes).toEqual([0])
        expect(parseCron('@hourly').ok).toBe(true)
    })

    it('refuses names, unknown macros and a six-field expression', () => {
        for (const [expression, needle] of [
            ['0 0 * * MON', 'day-of-week:'],
            ['@every 5m', 'macro'],
            ['0 0 0 0 0 0', 'six fields'],
            ['0 0 1,,2 * *', 'empty list entry'],
            ['30-10 * * * *', 'ends before'],
            ['0 0 * *', 'expected 5 fields'],
        ] as const) {
            const parsed = parseCron(expression)
            expect(parsed.ok, expression).toBe(false)
            if (parsed.ok) continue
            expect(parsed.reason).toContain(needle)
        }
    })
})

describe('nextRunAt', () => {
    it('finds the next minute in UTC, strictly after the anchor', () => {
        const spec = { kind: 'cron', expression: '0 12 * * *' } as const
        expect(nextRunAt(spec, at('2026-01-01T11:00:00Z'))).toEqual({
            ok: true,
            at: at('2026-01-01T12:00:00Z'),
        })
        expect(nextRunAt(spec, at('2026-01-01T12:00:00Z'))).toEqual({
            ok: true,
            at: at('2026-01-02T12:00:00Z'),
        })
    })

    it('reads cron fields in the schedule time zone', () => {
        const spec = {
            kind: 'cron',
            expression: '0 9 * * *',
            timezone: 'Europe/Paris',
        } as const
        expect(nextRunAt(spec, at('2026-01-15T00:00:00Z'))).toEqual({
            ok: true,
            at: at('2026-01-15T08:00:00Z'),
        })
        expect(nextRunAt(spec, at('2026-07-15T00:00:00Z'))).toEqual({
            ok: true,
            at: at('2026-07-15T07:00:00Z'),
        })
    })

    it('skips a wall clock that does not exist on a spring-forward day', () => {
        const spec = {
            kind: 'cron',
            expression: '30 2 * * *',
            timezone: 'America/New_York',
        } as const
        // 2026-03-08 02:30 does not exist in New York: DST starts at 02:00.
        expect(nextRunAt(spec, at('2026-03-07T12:00:00Z'))).toEqual({
            ok: true,
            at: at('2026-03-09T06:30:00Z'),
        })
    })

    it('matches the 13th OR a Friday when both day fields restrict', () => {
        const spec = { kind: 'cron', expression: '0 0 13 * 5' } as const
        // 2026-03-01 is a Sunday; the first Friday is the 6th, before the 13th.
        expect(nextRunAt(spec, at('2026-03-01T00:00:00Z'))).toEqual({
            ok: true,
            at: at('2026-03-06T00:00:00Z'),
        })
    })

    it('adds an interval to the anchor', () => {
        expect(
            nextRunAt(
                { kind: 'interval', expression: '15m' },
                at('2026-01-01T00:00:00Z')
            )
        ).toEqual({ ok: true, at: at('2026-01-01T00:15:00Z') })
    })

    it('refuses an unknown time zone and an unreadable interval', () => {
        const zone = nextRunAt(
            { kind: 'cron', expression: '0 0 * * *', timezone: 'Mars/Base' },
            at('2026-01-01T00:00:00Z')
        )
        expect(zone.ok).toBe(false)
        if (!zone.ok) expect(zone.reason).toContain('timezone:')

        const interval = parseInterval('15 minutes')
        expect(interval.ok).toBe(false)
        if (!interval.ok) expect(interval.reason).toContain('interval:')
    })
})

describe('decideOverlap', () => {
    const now = at('2026-01-01T12:00:00Z')
    const running = { id: 'run-1', startedAt: at('2026-01-01T11:59:00Z') }

    it('runs when nothing is running', () => {
        expect(
            decideOverlap({
                overlap: 'skip',
                running: null,
                ttlSeconds: 3600,
                now,
            })
        ).toEqual({ action: 'run' })
    })

    it('skips, allows or replaces a live run', () => {
        const skipped = decideOverlap({
            overlap: 'skip',
            running,
            ttlSeconds: 3600,
            now,
        })
        expect(skipped.action).toBe('skip')
        if (skipped.action === 'skip') expect(skipped.reason).toContain('run-1')
        expect(
            decideOverlap({ overlap: 'allow', running, ttlSeconds: 3600, now })
        ).toEqual({ action: 'run' })
        expect(
            decideOverlap({
                overlap: 'replace',
                running,
                ttlSeconds: 3600,
                now,
            })
        ).toEqual({ action: 'replace', runId: 'run-1' })
    })

    it('does not block on a run older than its TTL', () => {
        expect(
            decideOverlap({
                overlap: 'skip',
                running: {
                    id: 'run-old',
                    startedAt: at('2026-01-01T10:00:00Z'),
                },
                ttlSeconds: 60,
                now,
            })
        ).toEqual({ action: 'run' })
    })
})

describe('planScheduleTick', () => {
    const schedule = (overrides: Partial<TickSchedule> = {}): TickSchedule => ({
        id: 'schedule-1',
        name: 'nightly',
        enabled: true,
        kind: 'cron',
        expression: '0 12 * * *',
        timezone: 'UTC',
        overlap: 'skip',
        ttlSeconds: 3600,
        createdAt: at('2026-01-01T00:00:00Z'),
        lastRunAt: null,
        ...overrides,
    })

    const tick = (
        schedules: readonly {
            schedule: TickSchedule
            running: readonly { id: string; startedAt: Date | null }[]
        }[],
        overrides: Partial<Parameters<typeof planScheduleTick>[0]> = {}
    ) =>
        planScheduleTick({
            now: at('2026-01-01T12:05:00Z'),
            nodeConfigured: true,
            leader: true,
            schedules,
            ...overrides,
        })

    it('says nothing when the next occurrence is in the future', () => {
        expect(
            tick([
                {
                    schedule: schedule({ expression: '0 18 * * *' }),
                    running: [],
                },
            ])
        ).toEqual([])
    })

    it('runs a due, enabled schedule on the leader', () => {
        expect(tick([{ schedule: schedule(), running: [] }])).toEqual([
            {
                scheduleId: 'schedule-1',
                action: 'run',
                scheduledFor: at('2026-01-01T12:00:00Z'),
            },
        ])
    })

    it('skips when the schedule is disabled, the node is unconfigured or a peer leads', () => {
        const due = [{ schedule: schedule(), running: [] as [] }]
        const disabled = tick([
            { schedule: schedule({ enabled: false }), running: [] },
        ])
        expect(disabled[0]?.action).toBe('skip')
        expect(disabled[0]?.action === 'skip' && disabled[0].reason).toContain(
            'disabled'
        )

        const unconfigured = tick(due, { nodeConfigured: false })
        expect(unconfigured[0]?.action).toBe('skip')
        expect(
            unconfigured[0]?.action === 'skip' && unconfigured[0].reason
        ).toContain('not configured')

        const peerLeads = tick(due, { leader: false })
        expect(peerLeads[0]?.action).toBe('skip')
        expect(
            peerLeads[0]?.action === 'skip' && peerLeads[0].reason
        ).toContain('lease')
    })

    it('applies the overlap policy against the running run', () => {
        const running = {
            id: 'run-1',
            startedAt: at('2026-01-01T12:01:00Z'),
        }
        const skipped = planScheduleTick({
            now: at('2026-01-01T12:05:00Z'),
            nodeConfigured: true,
            leader: true,
            schedules: [
                { schedule: schedule({ overlap: 'skip' }), running: [running] },
            ],
        })
        expect(skipped[0]).toMatchObject({ action: 'skip' })

        const replaced = planScheduleTick({
            now: at('2026-01-01T12:05:00Z'),
            nodeConfigured: true,
            leader: true,
            schedules: [
                {
                    schedule: schedule({ overlap: 'replace' }),
                    running: [running],
                },
            ],
        })
        expect(replaced[0]).toMatchObject({
            action: 'replace',
            runId: 'run-1',
        })
    })

    it('reports a schedule it cannot parse instead of running it', () => {
        const decisions = tick([
            { schedule: schedule({ expression: '0 0 * * MON' }), running: [] },
        ])
        const decision = decisions[0]
        expect(decision?.action).toBe('skip')
        if (decision?.action === 'skip') {
            expect(decision.scheduledFor).toBeNull()
            expect(decision.reason).toContain('day-of-week:')
        }
    })
})
