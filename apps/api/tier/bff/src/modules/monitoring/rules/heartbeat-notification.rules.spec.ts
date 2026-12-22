import { describe, expect, it } from 'vitest'

import {
    heartbeatDeliveryEventId,
    heartbeatNotificationMessage,
    heartbeatNotificationRetryDelayMs,
    heartbeatTestEventId,
    HEARTBEAT_NOTIFICATION_EVENT_TYPES,
    matchHeartbeatNotificationRoutes,
    type HeartbeatNotificationRoute,
} from './heartbeat-notification.rules'

import type { HeartbeatNotificationEvent } from '../heartbeat-notification.port'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const MONITOR_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const SERVICE_ID = '44444444-4444-4444-8444-444444444444'
const CHANNEL_A = '55555555-5555-4555-8555-555555555555'
const CHANNEL_B = '66666666-6666-4666-8666-666666666666'

const route = (
    overrides: Partial<HeartbeatNotificationRoute> = {}
): HeartbeatNotificationRoute => ({
    id: 'route-platform',
    enabled: true,
    scope: 'platform',
    projectId: null,
    serviceId: null,
    environmentId: null,
    eventTypes: ['heartbeat.down'],
    severities: ['critical'],
    channelIds: [CHANNEL_A],
    ...overrides,
})

const event = (
    overrides: Partial<HeartbeatNotificationEvent> = {}
): HeartbeatNotificationEvent => ({
    eventId: EVENT_ID,
    monitorId: MONITOR_ID,
    organizationId: 'org-1',
    name: 'Backup job',
    projectId: PROJECT_ID,
    serviceId: SERVICE_ID,
    kind: 'down',
    previousState: 'late',
    nextState: 'down',
    occurredAt: new Date('2026-12-16T12:00:00.000Z'),
    expectedIntervalSeconds: 60,
    graceSeconds: 30,
    lastPingAt: new Date('2026-12-16T11:58:00.000Z'),
    source: 'heartbeat-evaluator',
    ...overrides,
})

describe('heartbeat notification routes', () => {
    it('matches platform/project/service scopes and skips disabled/environment/other event routes', () => {
        const routes = [
            route({ id: 'platform', channelIds: [CHANNEL_A] }),
            route({
                id: 'project',
                scope: 'project',
                projectId: PROJECT_ID,
                channelIds: [CHANNEL_A, CHANNEL_B],
            }),
            route({
                id: 'service',
                scope: 'service',
                serviceId: SERVICE_ID,
                channelIds: [CHANNEL_B],
            }),
            route({
                id: 'other-project',
                scope: 'project',
                projectId: 'other-project',
                channelIds: ['77777777-7777-4777-8777-777777777777'],
            }),
            route({
                id: 'disabled',
                enabled: false,
                channelIds: ['88888888-8888-4888-8888-888888888888'],
            }),
            route({
                id: 'environment',
                scope: 'environment',
                environmentId: '99999999-9999-4999-8999-999999999999',
                channelIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
            }),
            route({
                id: 'wrong-event',
                eventTypes: ['heartbeat.late'],
                channelIds: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
            }),
            route({
                id: 'wrong-severity',
                severities: ['warning'],
                channelIds: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'],
            }),
        ]
        const matched = matchHeartbeatNotificationRoutes(routes, {
            kind: 'down',
            projectId: PROJECT_ID,
            serviceId: SERVICE_ID,
        })
        expect(matched.routeIds).toEqual(['platform', 'project', 'service'])
        expect(matched.channelIds).toEqual([CHANNEL_A, CHANNEL_B])
        expect(matched.routeIdByChannel).toEqual({
            [CHANNEL_A]: 'platform',
            [CHANNEL_B]: 'project',
        })
    })

    it('returns no channels when only environment or unmatched routes exist', () => {
        const matched = matchHeartbeatNotificationRoutes(
            [
                route({
                    scope: 'service',
                    serviceId: 'other-service',
                    channelIds: [CHANNEL_A],
                }),
            ],
            { kind: 'down', projectId: null, serviceId: null }
        )
        expect(matched.channelIds).toEqual([])
        expect(matched.routeIds).toEqual([])
    })
})

describe('heartbeat notification ids, backoff and message', () => {
    it('derives deterministic delivery event ids per event/channel and test key', () => {
        const first = heartbeatDeliveryEventId(EVENT_ID, CHANNEL_A)
        expect(first).toBe(heartbeatDeliveryEventId(EVENT_ID, CHANNEL_A))
        expect(first).not.toBe(heartbeatDeliveryEventId(EVENT_ID, CHANNEL_B))
        expect(first).not.toBe(heartbeatDeliveryEventId(EVENT_ID, null))
        expect(first).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        )
        const testId = heartbeatTestEventId(MONITOR_ID, CHANNEL_A, 'key-1')
        expect(testId).toBe(
            heartbeatTestEventId(MONITOR_ID, CHANNEL_A, 'key-1')
        )
        expect(testId).not.toBe(
            heartbeatTestEventId(MONITOR_ID, CHANNEL_A, 'key-2')
        )
    })

    it('backs off exponentially and caps at the maximum delay', () => {
        const options = { baseDelayMs: 1_000, maxDelayMs: 5_000 }
        expect(heartbeatNotificationRetryDelayMs(1, options)).toBe(1_000)
        expect(heartbeatNotificationRetryDelayMs(2, options)).toBe(2_000)
        expect(heartbeatNotificationRetryDelayMs(3, options)).toBe(4_000)
        expect(heartbeatNotificationRetryDelayMs(4, options)).toBe(5_000)
        expect(heartbeatNotificationRetryDelayMs(99, options)).toBe(5_000)
    })

    it('builds a secret-free transition message with the heartbeat event vocabulary', () => {
        const down = heartbeatNotificationMessage({
            event: event(),
            eventId: 'delivery-1',
        })
        expect(down).toMatchObject({
            eventId: 'delivery-1',
            eventType: HEARTBEAT_NOTIFICATION_EVENT_TYPES.down,
            severity: 'critical',
            resourceKey: `heartbeat-monitor:${MONITOR_ID}`,
            projectId: PROJECT_ID,
        })
        expect(down.title).toContain('down')
        expect(JSON.stringify(down)).not.toContain('token')
        const recovered = heartbeatNotificationMessage({
            event: event({
                kind: 'recovered',
                previousState: 'down',
                nextState: 'healthy',
            }),
            eventId: 'delivery-2',
        })
        expect(recovered.severity).toBe('resolved')
        expect(recovered.eventType).toBe('heartbeat.recovered')
    })
})
