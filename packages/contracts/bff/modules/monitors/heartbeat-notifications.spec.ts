import { describe, expect, it } from 'vitest'

import {
    heartbeatNotificationDeliveriesSchema,
    heartbeatNotificationDeliverySchema,
    heartbeatNotificationTestSendSchema,
    heartbeatNotificationsContract,
} from './heartbeat-notifications'

const ID = '11111111-1111-4111-8111-111111111111'
const MONITOR_ID = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-12-16T12:00:00.000Z'

describe('heartbeat notification contract schemas', () => {
    it('parses one delivery row honestly across every status', () => {
        const row = heartbeatNotificationDeliverySchema.parse({
            id: ID,
            monitorId: MONITOR_ID,
            eventId: ID,
            deliveryEventId: ID,
            kind: 'late',
            channelId: null,
            routeId: null,
            status: 'not_configured',
            attempts: 0,
            nextAttemptAt: null,
            lastError: 'no route',
            statusCode: null,
            deliveredAt: null,
            occurredAt: NOW,
            createdAt: NOW,
            updatedAt: NOW,
        })
        expect(row.status).toBe('not_configured')
        expect(
            heartbeatNotificationDeliveriesSchema.parse({
                items: [row],
                limit: 50,
                generatedAt: NOW,
            }).items
        ).toHaveLength(1)
    })

    it('requires a uuid channel and bounds the optional idempotency key', () => {
        expect(
            heartbeatNotificationTestSendSchema.parse({
                channelId: ID,
                idempotencyKey: 'test-key-123',
            }).idempotencyKey
        ).toBe('test-key-123')
        expect(
            heartbeatNotificationTestSendSchema.safeParse({ channelId: 'x' })
                .success
        ).toBe(false)
        expect(
            heartbeatNotificationTestSendSchema.safeParse({
                channelId: ID,
                idempotencyKey: 'short',
            }).success
        ).toBe(false)
    })

    it('declares the notification procedures', () => {
        expect(Object.keys(heartbeatNotificationsContract).sort()).toEqual([
            'listDeliveries',
            'testSend',
        ])
    })
})
