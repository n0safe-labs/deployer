import { describe, expect, it } from 'vitest'

import {
    DEFAULT_NOTIFICATION_PREFERENCES,
    isQuietHoursActive,
    nextDigestAt,
    planPreferenceDelivery,
    preferenceAcceptsEvent,
    quietHoursEndAt,
} from './preference-rules'

import type { NotificationPreferenceSettings } from './preference-rules'

const settings = (
    overrides: Partial<NotificationPreferenceSettings> = {}
): NotificationPreferenceSettings => ({
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    ...overrides,
})

const NEW_YORK = 'America/New_York'

describe('quiet hours', () => {
    it('treats an overnight range as active after the start and before the end', () => {
        const quiet = settings({
            quietHoursEnabled: true,
            quietHoursTimezone: NEW_YORK,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
        })

        // 2026-06-10T02:30:00Z = 22:30 EDT the previous evening.
        expect(
            isQuietHoursActive(quiet, new Date('2026-06-10T02:30:00.000Z'))
        ).toBe(true)
        // 2026-06-10T12:00:00Z = 08:00 EDT.
        expect(
            isQuietHoursActive(quiet, new Date('2026-06-10T12:00:00.000Z'))
        ).toBe(false)
    })

    it('closes at the local end across the spring-forward transition', () => {
        const quiet = settings({
            quietHoursEnabled: true,
            quietHoursTimezone: NEW_YORK,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
        })

        // 01:30 EST on the morning DST starts; 07:00 is EDT, not EST.
        const at = new Date('2026-03-08T06:30:00.000Z')
        expect(quietHoursEndAt(quiet, at).toISOString()).toBe(
            '2026-03-08T11:00:00.000Z'
        )
    })

    it('closes at the local end across the fall-back transition', () => {
        const quiet = settings({
            quietHoursEnabled: true,
            quietHoursTimezone: NEW_YORK,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
        })

        // 01:30 EDT on the morning DST ends; 07:00 is EST.
        const at = new Date('2026-11-01T05:30:00.000Z')
        expect(quietHoursEndAt(quiet, at).toISOString()).toBe(
            '2026-11-01T12:00:00.000Z'
        )
    })

    it('treats equal start and end as a zero-length range, not a silent day', () => {
        const quiet = settings({
            quietHoursEnabled: true,
            quietHoursStart: '22:00',
            quietHoursEnd: '22:00',
        })
        expect(
            isQuietHoursActive(quiet, new Date('2026-06-10T02:30:00.000Z'))
        ).toBe(false)
    })
})

describe('digest selection', () => {
    it('holds an immediate warning inside quiet hours and lets a critical through', () => {
        const quiet = settings({
            quietHoursEnabled: true,
            quietHoursTimezone: NEW_YORK,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
        })
        const at = new Date('2026-06-10T02:30:00.000Z')

        expect(
            planPreferenceDelivery(
                quiet,
                { eventType: 'deployment.failed', severity: 'warning' },
                at
            )
        ).toEqual({
            kind: 'held',
            reason: 'quiet_hours',
            dueAt: new Date('2026-06-10T11:00:00.000Z'),
        })
        expect(
            planPreferenceDelivery(
                quiet,
                { eventType: 'deployment.failed', severity: 'critical' },
                at
            )
        ).toEqual({ kind: 'immediate', dueAt: at })
    })

    it('collects every accepted event for a daily digest at the local hour', () => {
        const digest = settings({
            digestCadence: 'daily',
            digestHour: 9,
            quietHoursTimezone: NEW_YORK,
        })
        // 2026-06-10T12:00:00Z = 08:00 EDT, so 09:00 local is 13:00Z.
        expect(
            planPreferenceDelivery(
                digest,
                { eventType: 'service.down', severity: 'critical' },
                new Date('2026-06-10T12:00:00.000Z')
            )
        ).toEqual({
            kind: 'digest',
            reason: 'cadence',
            dueAt: new Date('2026-06-10T13:00:00.000Z'),
        })
    })

    it('moves a digest out of quiet hours to the range close', () => {
        const digest = settings({
            digestCadence: 'daily',
            digestHour: 23,
            quietHoursEnabled: true,
            quietHoursTimezone: NEW_YORK,
            quietHoursStart: '22:00',
            quietHoursEnd: '07:00',
        })
        // 23:00 local on 2026-06-10 is inside quiet hours; it closes 07:00 next day.
        expect(
            planPreferenceDelivery(
                digest,
                { eventType: 'service.down', severity: 'info' },
                new Date('2026-06-10T20:00:00.000Z')
            )
        ).toEqual({
            kind: 'digest',
            reason: 'quiet_hours',
            dueAt: new Date('2026-06-11T11:00:00.000Z'),
        })
        expect(
            nextDigestAt(
                'hourly',
                digest,
                new Date('2026-06-10T20:12:00.000Z')
            ).toISOString()
        ).toBe('2026-06-10T21:00:00.000Z')
    })

    it('does not target a person who unsubscribed from the event', () => {
        const subscribed = settings({
            eventTypes: ['deployment.failed'],
        })
        expect(
            preferenceAcceptsEvent(subscribed, {
                eventType: 'service.down',
                severity: 'critical',
            })
        ).toBe(false)
        expect(
            preferenceAcceptsEvent(subscribed, {
                eventType: 'deployment.failed',
                severity: 'info',
            })
        ).toBe(true)
        expect(
            planPreferenceDelivery(
                subscribed,
                { eventType: 'service.down', severity: 'critical' },
                new Date()
            )
        ).toBeNull()
    })

    it('still delivers a recovery below a minimum severity', () => {
        const criticalOnly = settings({ minSeverity: 'critical' })
        expect(
            preferenceAcceptsEvent(criticalOnly, {
                eventType: 'service.up',
                severity: 'resolved',
            })
        ).toBe(true)
        expect(
            preferenceAcceptsEvent(criticalOnly, {
                eventType: 'service.down',
                severity: 'warning',
            })
        ).toBe(false)
    })
})
