import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { HeartbeatNotificationService } from '../services/heartbeat-notification.service'

import { HeartbeatNotificationController } from './heartbeat-notification.controller'

const MONITOR_ID = '11111111-1111-4111-8111-111111111111'
const CHANNEL_ID = '22222222-2222-4222-8222-222222222222'
const DELIVERY_ID = '33333333-3333-4333-8333-333333333333'
const EVENT_ID = '44444444-4444-4444-8444-444444444444'
const NOW = '2026-12-16T12:00:00.000Z'

const delivery = {
    id: DELIVERY_ID,
    monitorId: MONITOR_ID,
    eventId: EVENT_ID,
    deliveryEventId: EVENT_ID,
    kind: 'test' as const,
    channelId: CHANNEL_ID,
    routeId: null,
    status: 'delivered' as const,
    attempts: 1,
    nextAttemptAt: null,
    lastError: null,
    statusCode: 200,
    deliveredAt: NOW,
    occurredAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
}

function makeWorld(role: string | null) {
    const service = {
        listDeliveries: vi.fn(() =>
            Effect.succeed({
                items: [delivery],
                limit: 50,
                generatedAt: NOW,
            })
        ),
        testSend: vi.fn(() => Effect.succeed(delivery)),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: {
                      id: 'user-1',
                      role,
                      name: 'Ada Lovelace',
                      email: 'ada@example.test',
                  },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(HeartbeatNotificationService, service as never)),
    }
    return { service, context }
}

const controller = new HeartbeatNotificationController()

describe('HeartbeatNotificationController access and actor', () => {
    it('allows operator/admin/superAdmin ledger reads and refuses anonymous/viewer', async () => {
        for (const role of ['superAdmin', 'admin', 'operator']) {
            const { context } = makeWorld(role)
            await expect(
                call(
                    controller.listDeliveries(),
                    { params: { id: MONITOR_ID }, query: { limit: 50 } },
                    { context }
                )
            ).resolves.toMatchObject({
                items: [delivery],
                limit: 50,
            })
        }
        for (const role of [null, 'viewer', 'member']) {
            const { context, service } = makeWorld(role)
            await expect(
                call(
                    controller.listDeliveries(),
                    { params: { id: MONITOR_ID }, query: { limit: 50 } },
                    { context }
                )
            ).rejects.toBeTruthy()
            expect(service.listDeliveries).not.toHaveBeenCalled()
        }
    })

    it('restricts test-send to admins and forwards the authenticated actor', async () => {
        for (const role of ['superAdmin', 'admin']) {
            const { context, service } = makeWorld(role)
            await expect(
                call(
                    controller.testSend(),
                    {
                        params: { id: MONITOR_ID },
                        body: {
                            channelId: CHANNEL_ID,
                            idempotencyKey: 'test-key-1',
                        },
                    },
                    { context }
                )
            ).resolves.toMatchObject({ id: DELIVERY_ID, status: 'delivered' })
            expect(service.testSend).toHaveBeenCalledWith({
                actorUserId: 'user-1',
                actorLabel: 'Ada Lovelace',
                monitorId: MONITOR_ID,
                channelId: CHANNEL_ID,
                idempotencyKey: 'test-key-1',
            })
        }
        for (const role of ['operator', 'viewer', null]) {
            const { context, service } = makeWorld(role)
            await expect(
                call(
                    controller.testSend(),
                    {
                        params: { id: MONITOR_ID },
                        body: { channelId: CHANNEL_ID },
                    },
                    { context }
                )
            ).rejects.toBeTruthy()
            expect(service.testSend).not.toHaveBeenCalled()
        }
    })
})
