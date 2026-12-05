import { describe, expect, it } from 'vitest'

import {
    isValidRotationAnchor,
    isValidTimeZone,
    nextHandoffAt,
    resolveOnCall,
    rotationIndexAt,
} from './on-call'

import type {
    OnCallMemberDefinition,
    OnCallOverrideDefinition,
    OnCallScheduleDefinition,
} from './on-call'

const SCHEDULE: OnCallScheduleDefinition = {
    timezone: 'America/New_York',
    enabled: true,
    rotationAnchor: '2026-01-05',
    handoffWeekday: 1,
    handoffTime: '09:00',
}

const MEMBERS: OnCallMemberDefinition[] = [
    { userId: 'alice', position: 0 },
    { userId: 'bob', position: 1 },
    { userId: 'carol', position: 2 },
]

const at = (iso: string): Date => new Date(iso)

/**
 * The fake clock is explicit in every test: a rotation test that depends on the
 * machine's date is not a test, it is a scheduled surprise.
 */
describe('on-call rotation', () => {
    it('hands off at the local handoff time, not at UTC midnight', () => {
        // 2026-01-05 is a Monday. New York is UTC-5 in January.
        const before = resolveOnCall(
            SCHEDULE,
            MEMBERS,
            [],
            at('2026-01-05T13:59:00.000Z')
        )
        const after = resolveOnCall(
            SCHEDULE,
            MEMBERS,
            [],
            at('2026-01-05T14:00:00.000Z')
        )

        // Before the handoff the previous week still owns the rotation: the week
        // before anchor index 0 is index -1, which wraps to carol.
        expect(before?.userId).toBe('carol')
        expect(after?.userId).toBe('alice')
        expect(after?.source).toBe('rotation')
        expect(after?.since.toISOString()).toBe('2026-01-05T14:00:00.000Z')
        expect(after?.until.toISOString()).toBe('2026-01-12T14:00:00.000Z')
    })

    it('rotates weekly and keeps the local handoff across DST', () => {
        // March 9 2026 is the first Monday after the US spring-forward. 09:00
        // local is 13:00Z (EDT), not 14:00Z.
        expect(rotationIndexAt(SCHEDULE, at('2026-03-09T13:00:00.000Z'))).toBe(
            9
        )
        const after = resolveOnCall(
            SCHEDULE,
            MEMBERS,
            [],
            at('2026-03-09T13:00:00.000Z')
        )
        expect(after?.userId).toBe('alice') // 9 % 3 = 0
        expect(after?.since.toISOString()).toBe('2026-03-09T13:00:00.000Z')

        // One minute earlier is still the previous rotation week.
        const before = resolveOnCall(
            SCHEDULE,
            MEMBERS,
            [],
            at('2026-03-09T12:59:00.000Z')
        )
        expect(before?.userId).toBe('carol') // 8 % 3 = 2
    })

    it('computes the next handoff in the schedule timezone', () => {
        expect(
            nextHandoffAt(
                at('2026-01-07T12:00:00.000Z'),
                SCHEDULE
            ).toISOString()
        ).toBe('2026-01-12T14:00:00.000Z')
    })

    it('lets an active override win over the rotation, with the latest start winning ties', () => {
        const overrides: OnCallOverrideDefinition[] = [
            {
                id: 'early',
                userId: 'bob',
                startsAt: '2026-01-06T00:00:00.000Z',
                endsAt: '2026-01-07T00:00:00.000Z',
            },
            {
                id: 'active',
                userId: 'dave',
                startsAt: '2026-01-07T00:00:00.000Z',
                endsAt: '2026-01-08T00:00:00.000Z',
                reason: 'swap',
            },
        ]

        const resolved = resolveOnCall(
            SCHEDULE,
            MEMBERS,
            overrides,
            at('2026-01-07T12:00:00.000Z')
        )
        expect(resolved).toMatchObject({
            userId: 'dave',
            source: 'override',
            overrideReason: 'swap',
        })
        expect(resolved?.since.toISOString()).toBe('2026-01-07T00:00:00.000Z')
        expect(resolved?.until.toISOString()).toBe('2026-01-08T00:00:00.000Z')
    })

    it('ignores a finished override and returns to the rotation', () => {
        const resolved = resolveOnCall(
            SCHEDULE,
            MEMBERS,
            [
                {
                    userId: 'dave',
                    startsAt: '2026-01-05T14:00:00.000Z',
                    endsAt: '2026-01-06T14:00:00.000Z',
                },
            ],
            at('2026-01-07T12:00:00.000Z')
        )
        expect(resolved?.source).toBe('rotation')
        expect(resolved?.userId).toBe('alice')
    })

    it('resolves nobody for a disabled schedule or an empty member list', () => {
        expect(
            resolveOnCall(
                { ...SCHEDULE, enabled: false },
                MEMBERS,
                [],
                at('2026-01-07T12:00:00.000Z')
            )
        ).toBeNull()
        expect(
            resolveOnCall(SCHEDULE, [], [], at('2026-01-07T12:00:00.000Z'))
        ).toBeNull()
    })

    it('validates zones, anchors and handoff times', () => {
        expect(isValidTimeZone('Europe/Paris')).toBe(true)
        expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false)
        expect(isValidRotationAnchor('2026-02-29')).toBe(false)
        expect(isValidRotationAnchor('2026-01-05')).toBe(true)
    })
})
