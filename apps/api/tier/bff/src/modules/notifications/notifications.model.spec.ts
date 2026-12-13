import { describe, expect, it } from 'vitest'

import type { NotificationChannelRow } from '@deployer/shared/core/modules/notifications/index'

import {
    ackOverdue,
    channelReadinessForRoute,
    digestDeliveryEventId,
    routeMatchesEvent,
    routeProblems,
    routeRuleWrite,
    severityFloorOf,
    severityFloorProblems,
} from './notifications.model'

import type { NotificationRouteRow } from './repositories/notification-route.repository'

const ROUTE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const ENVIRONMENT_ID = '44444444-4444-4444-8444-444444444444'

const route = (
    overrides: Partial<NotificationRouteRow> = {}
): NotificationRouteRow => ({
    id: ROUTE_ID,
    name: 'Production pages',
    description: null,
    enabled: true,
    scope: 'service',
    projectId: null,
    serviceId: SERVICE_ID,
    environmentId: null,
    eventTypes: ['deployment.failed'],
    severities: ['critical'],
    channelIds: ['channel-1'],
    cooldownSeconds: 900,
    escalationPolicyId: null,
    acknowledgeWithinMinutes: 10,
    digestWindowMinutes: 0,
    createdBy: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const subject = (overrides: Record<string, unknown> = {}) => ({
    eventType: 'deployment.failed',
    severity: 'critical' as const,
    projectId: PROJECT_ID,
    serviceId: SERVICE_ID,
    environmentId: null,
    ...overrides,
})

const channel = (
    overrides: Partial<NotificationChannelRow> = {}
): NotificationChannelRow => ({
    id: 'channel-1',
    scope: 'platform',
    projectId: null,
    kind: 'gotify',
    name: 'Ops push',
    target: 'https://gotify.example.com',
    signingSecret: null,
    secrets: JSON.stringify({ token: 'app-token' }),
    config: {},
    eventTypes: [],
    enabled: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

describe('the notification routing model', () => {
    it('matches a route by scope, event type and severity', () => {
        expect(routeMatchesEvent(route(), subject())).toBe(true)
        expect(
            routeMatchesEvent(route(), subject({ eventType: 'node.down' }))
        ).toBe(false)
        expect(
            routeMatchesEvent(route(), subject({ severity: 'warning' }))
        ).toBe(false)
        expect(
            routeMatchesEvent(route(), subject({ serviceId: 'other' }))
        ).toBe(false)
    })

    it('keeps a platform route open and an environment route pinned', () => {
        expect(
            routeMatchesEvent(
                route({ scope: 'platform', serviceId: null }),
                subject()
            )
        ).toBe(true)
        expect(
            routeMatchesEvent(
                route({
                    scope: 'environment',
                    serviceId: null,
                    environmentId: ENVIRONMENT_ID,
                }),
                subject({ environmentId: ENVIRONMENT_ID })
            )
        ).toBe(true)
        expect(
            routeMatchesEvent(
                route({
                    scope: 'environment',
                    serviceId: null,
                    environmentId: ENVIRONMENT_ID,
                }),
                subject({ environmentId: null })
            )
        ).toBe(false)
    })

    it('never matches a switched-off route', () => {
        expect(routeMatchesEvent(route({ enabled: false }), subject())).toBe(
            false
        )
    })

    it('narrows a service route to one environment when it names one', () => {
        const narrowed = route({ environmentId: ENVIRONMENT_ID })
        expect(
            routeMatchesEvent(
                narrowed,
                subject({ environmentId: ENVIRONMENT_ID })
            )
        ).toBe(true)
        expect(
            routeMatchesEvent(narrowed, subject({ environmentId: 'other' }))
        ).toBe(false)
        expect(
            routeMatchesEvent(narrowed, subject({ environmentId: null }))
        ).toBe(false)
    })

    it('treats an empty event/severity list as every value', () => {
        expect(
            routeMatchesEvent(
                route({ eventTypes: [], severities: [] }),
                subject({ eventType: 'node.down', severity: 'info' })
            )
        ).toBe(true)
    })

    it('projects one event rule with the route channel routing and severity floor', () => {
        const write = routeRuleWrite(
            route({ severities: ['warning', 'critical'] }),
            'deployment.failed'
        )

        expect(write.conditionKind).toBe('event')
        expect(write.eventType).toBe('deployment.failed')
        expect(write.metric).toBeNull()
        expect(write.scope).toBe('service')
        expect(write.serviceId).toBe(SERVICE_ID)
        expect(write.projectId).toBeNull()
        expect(write.routing).toEqual({
            channelIds: ['channel-1'],
            allChannels: false,
        })
        expect(write.severity).toBe('warning')
        expect(write.cooldownSeconds).toBe(900)
        expect(write.enabled).toBe(true)
        expect(write.labels).toEqual({ notification_route: ROUTE_ID })
    })

    it('projects the LOWEST selected real severity as the rule floor', () => {
        expect(severityFloorOf(['critical'])).toBe('critical')
        expect(severityFloorOf(['warning', 'critical'])).toBe('warning')
        expect(severityFloorOf(['info', 'warning', 'critical'])).toBe('info')
        expect(severityFloorOf(['critical', 'resolved'])).toBe('critical')
    })

    it('accepts only a contiguous floor (resolved is recovery-only)', () => {
        expect(severityFloorProblems(['critical'])).toEqual([])
        expect(severityFloorProblems(['warning', 'critical'])).toEqual([])
        expect(severityFloorProblems(['info', 'warning', 'critical'])).toEqual(
            []
        )
        expect(severityFloorProblems(['critical', 'resolved'])).toEqual([])
        expect(severityFloorProblems(['info', 'critical'])).toHaveLength(1)
        expect(severityFloorProblems(['warning', 'info'])).toHaveLength(1)
        expect(severityFloorProblems(['info', 'critical'])).toHaveLength(1)
        expect(severityFloorProblems(['resolved'])).toHaveLength(1)
    })

    it('disables the projected rule while a digest window holds the route', () => {
        const write = (overrides: Partial<NotificationRouteRow> = {}) =>
            routeRuleWrite(
                route({ digestWindowMinutes: 0, ...overrides }),
                'deployment.failed'
            )

        expect(write({}).enabled).toBe(true)
        expect(write({ digestWindowMinutes: 15 }).enabled).toBe(false)
        expect(write({ enabled: false }).enabled).toBe(false)
        expect(write({ enabled: false, digestWindowMinutes: 15 }).enabled).toBe(
            false
        )
        // Moving the window back to 0 re-enables the rule.
        expect(write({ digestWindowMinutes: 0 }).enabled).toBe(true)
    })

    it('computes overdue from the deadline instead of storing a flag', () => {
        const due = new Date('2026-01-01T10:00:00.000Z')
        expect(ackOverdue(due, new Date('2026-01-01T09:59:00.000Z'))).toEqual({
            overdue: false,
            overdueByMinutes: null,
        })
        expect(ackOverdue(due, new Date('2026-01-01T10:12:00.000Z'))).toEqual({
            overdue: true,
            overdueByMinutes: 12,
        })
    })

    it('derives a stable uuid ledger key per (route, event)', () => {
        const eventId = '55555555-5555-4555-8555-555555555555'
        const key = digestDeliveryEventId(ROUTE_ID, eventId)

        expect(key).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        )
        expect(digestDeliveryEventId(ROUTE_ID, eventId)).toBe(key)
        expect(
            digestDeliveryEventId(
                ROUTE_ID,
                '66666666-6666-4666-8666-666666666666'
            )
        ).not.toBe(key)
    })

    it('refuses a planned event and a deadline without a policy', () => {
        const problems = routeProblems({
            name: 'Broken',
            scope: 'service',
            projectId: null,
            serviceId: SERVICE_ID,
            environmentId: null,
            eventTypes: ['service.down'],
            severities: ['critical'],
            channelIds: ['channel-1'],
            cooldownSeconds: 900,
            escalationPolicyId: null,
            acknowledgeWithinMinutes: 10,
            digestWindowMinutes: 0,
        })

        expect(problems.join(' ')).toContain('has no producer')
        expect(problems.join(' ')).toContain(
            'an acknowledgement deadline needs an escalation policy'
        )
    })

    it('reports a missing credential as a typed not-configured channel', () => {
        const readiness = channelReadinessForRoute({
            channelId: 'channel-1',
            channel: channel({ secrets: null }),
            smtpConfigured: false,
        })

        expect(readiness.configured).toBe(false)
        expect(readiness.status).toBe('not_configured')
        expect(readiness.missing).toContain('an access token')
        expect(readiness.reason).toContain('Not configured')
    })

    it('reports SMTP as missing for an email channel without a transport', () => {
        const readiness = channelReadinessForRoute({
            channelId: 'channel-1',
            channel: channel({
                kind: 'email',
                target: null,
                secrets: null,
                config: { recipients: ['oncall@example.com'] },
            }),
            smtpConfigured: false,
        })

        expect(readiness.configured).toBe(false)
        expect(readiness.missing).toContain('SMTP credentials')
    })

    it('marks a deleted channel as not configured instead of ready', () => {
        const readiness = channelReadinessForRoute({
            channelId: 'gone',
            channel: null,
            smtpConfigured: true,
        })

        expect(readiness).toMatchObject({
            channelId: 'gone',
            kind: 'unknown',
            configured: false,
            status: 'not_configured',
        })
    })
})
