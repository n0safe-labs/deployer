import { describe, expect, it } from 'vitest'

import type {
    OnCallEscalationEvent,
    OnCallOverride,
    OnCallOverview,
} from '@deployer/bff-contracts'

import {
    activeOnCallOverrides,
    compactOnCallView,
    nextOnCallHandoff,
    type CompactOnCallTone,
} from './compact-model'

const NOW = '2026-12-16T12:00:00.000Z'

const schedule = {
    id: 'sched-1',
    name: 'Primary',
    timezone: 'Europe/Berlin',
    enabled: true,
    rotationAnchor: '2026-12-01',
    handoffWeekday: 1,
    handoffTime: '09:00',
    members: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
}

function override(over: Partial<OnCallOverride> = {}): OnCallOverride {
    return {
        id: 'override-1',
        scheduleId: schedule.id,
        scheduleName: schedule.name,
        userId: 'user-2',
        userName: 'Sam Override',
        email: 'sam@example.test',
        startsAt: '2026-12-16T10:00:00.000Z',
        endsAt: '2026-12-16T14:00:00.000Z',
        reason: 'swap',
        createdAt: '2026-12-15T00:00:00.000Z',
        ...over,
    }
}

function event(
    index: number,
    over: Partial<OnCallEscalationEvent> = {}
): OnCallEscalationEvent {
    return {
        id: `event-${String(index)}`,
        escalationId: 'esc-1',
        resourceKey: `resource-${String(index)}`,
        eventType: 'incident.opened',
        policyName: 'Default',
        stepPosition: 0,
        cycle: 0,
        status: 'delivered',
        scheduledFor: '2026-12-16T11:00:00.000Z',
        attemptedAt: '2026-12-16T11:00:01.000Z',
        channelIds: [],
        userIds: [],
        error: null,
        createdAt: '2026-12-16T11:00:00.000Z',
        ...over,
    }
}

function overview(over: Partial<OnCallOverview> = {}): OnCallOverview {
    return {
        schedules: [schedule],
        overrides: [],
        policies: [],
        current: [
            {
                scheduleId: schedule.id,
                scheduleName: schedule.name,
                timezone: schedule.timezone,
                userId: 'user-1',
                userName: 'Ada Rotation',
                email: 'ada@example.test',
                source: 'rotation',
                since: '2026-12-15T09:00:00.000Z',
                until: '2026-12-17T09:00:00.000Z',
                overrideReason: null,
            },
        ],
        directory: [],
        channels: [],
        escalations: [],
        events: [],
        generatedAt: NOW,
        ...over,
    }
}

describe('compactOnCallView', () => {
    it('maps covered, nobody and unknown current rows honestly', () => {
        const base = overview()
        const covered = base.current[0]
        if (covered === undefined) throw new Error('missing fixture row')
        const view = compactOnCallView(
            overview({
                current: [
                    covered,
                    {
                        ...covered,
                        scheduleId: 'sched-2',
                        scheduleName: 'Secondary',
                        userId: null,
                        userName: null,
                        email: null,
                        source: null,
                        until: null,
                    },
                    {
                        ...covered,
                        scheduleId: 'sched-3',
                        scheduleName: 'Inconsistent',
                        source: null,
                    },
                ],
                schedules: [
                    schedule,
                    { ...schedule, id: 'sched-2', name: 'Secondary' },
                    {
                        ...schedule,
                        id: 'sched-3',
                        name: 'Inconsistent',
                        enabled: false,
                    },
                ],
            }),
            NOW
        )
        expect(view.now).toHaveLength(3)
        expect(view.now[0]).toMatchObject({
            state: 'covered',
            stateWord: 'On call',
            tone: 'live',
            personName: 'Ada Rotation',
            sourceWord: 'Rotation',
        })
        expect(view.now[1]).toMatchObject({
            state: 'nobody',
            stateWord: 'Nobody',
            tone: 'idle',
            personName: null,
            email: null,
            sourceWord: 'No coverage',
        })
        expect(view.now[2]).toMatchObject({
            state: 'unknown',
            stateWord: 'Unknown',
            tone: 'idle',
            scheduleDisabled: true,
        })
        expect(JSON.stringify(view).toLowerCase()).not.toContain('healthy')
    })

    it('returns empty now and no handoff for an empty rotation', () => {
        const view = compactOnCallView(overview({ current: [] }), NOW)
        expect(view.now).toEqual([])
        expect(view.nextHandoff).toBeNull()
        expect(view.generatedAt).toBe(NOW)
    })

    it('filters overrides with half-open intervals', () => {
        const active = override()
        const endingNow = override({
            id: 'ending-now',
            startsAt: '2026-12-16T08:00:00.000Z',
            endsAt: NOW,
        })
        const startingNow = override({
            id: 'starting-now',
            startsAt: NOW,
            endsAt: '2026-12-16T13:00:00.000Z',
        })
        const future = override({
            id: 'future',
            startsAt: '2026-12-16T13:00:00.000Z',
            endsAt: '2026-12-16T15:00:00.000Z',
        })
        const malformed = override({
            id: 'bad',
            startsAt: 'not-a-date',
            endsAt: 'also-not-a-date',
        })
        const list = [active, endingNow, startingNow, future, malformed]
        expect(activeOnCallOverrides(list, NOW).map((item) => item.id)).toEqual(
            ['override-1', 'starting-now']
        )
        const view = compactOnCallView(overview({ overrides: list }), NOW)
        expect(view.activeOverrides.map((item) => item.id)).toEqual([
            'override-1',
            'starting-now',
        ])
        expect(view.activeOverrides[0]?.personName).toBe('Sam Override')
    })

    it('picks the earliest future handoff and ignores null or past values', () => {
        const base = overview().current[0]
        if (base === undefined) throw new Error('missing fixture row')
        const handoff = nextOnCallHandoff(
            [
                {
                    ...base,
                    scheduleName: 'Later',
                    until: '2026-12-18T09:00:00.000Z',
                },
                { ...base, scheduleName: 'No end', until: null },
                {
                    ...base,
                    scheduleName: 'Past',
                    until: '2026-12-15T09:00:00.000Z',
                },
                {
                    ...base,
                    scheduleName: 'Soon',
                    until: '2026-12-17T09:00:00.000Z',
                },
            ],
            NOW
        )
        expect(handoff).toEqual({
            scheduleName: 'Soon',
            timezone: 'Europe/Berlin',
            personName: 'Ada Rotation',
            until: '2026-12-17T09:00:00.000Z',
        })
        expect(
            nextOnCallHandoff(
                [
                    { ...base, until: null },
                    { ...base, until: '2026-12-15T09:00:00.000Z' },
                ],
                NOW
            )
        ).toBeNull()
    })

    it('keeps only the latest five escalation attempts with status words and tones', () => {
        const events = Array.from({ length: 7 }, (_, index) =>
            event(index, {
                status:
                    index === 0
                        ? 'failed'
                        : index === 1
                          ? 'no_target'
                          : index === 2
                            ? 'partial'
                            : index === 3
                              ? 'delivering'
                              : 'delivered',
            })
        )
        const view = compactOnCallView(overview({ events }), NOW)
        expect(view.attempts.map((item) => item.id)).toEqual([
            'event-0',
            'event-1',
            'event-2',
            'event-3',
            'event-4',
        ])
        expect(view.attempts[0]).toMatchObject({
            statusWord: 'Failed',
            tone: 'fault' satisfies CompactOnCallTone,
            stepLabel: 'Step 1 · cycle 1',
        })
        expect(view.attempts[1]).toMatchObject({
            statusWord: 'No target',
            tone: 'fault',
        })
        expect(view.attempts[3]).toMatchObject({
            statusWord: 'Delivering',
            tone: 'motion',
        })
        expect(view.attempts[4]).toMatchObject({
            statusWord: 'Delivered',
            tone: 'live',
        })
    })

    it('renders an empty attempts list without fabricating rows', () => {
        const view = compactOnCallView(overview({ events: [] }), NOW)
        expect(view.attempts).toEqual([])
    })
})
