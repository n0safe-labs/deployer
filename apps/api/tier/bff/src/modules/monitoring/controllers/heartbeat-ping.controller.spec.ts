import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    NotificationDispatcher,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { HeartbeatNotificationPort } from '../heartbeat-notification.port'
import { HeartbeatNotificationLedgerRepository } from '../repositories/heartbeat-notification.repository'
import { HeartbeatMonitorRepository } from '../repositories/heartbeat-monitor.repository'
import { hashHeartbeatPingToken } from '../rules/heartbeat.rules'
import {
    HEARTBEAT_PING_RATE_LIMITED_BODY,
    HEARTBEAT_PING_REJECTED_BODY,
    HEARTBEAT_PING_UNAVAILABLE_BODY,
    HeartbeatMonitorService,
} from '../services/heartbeat-monitor.service'

import { HeartbeatPingController } from './heartbeat-ping.controller'

import type { Request } from 'express'

const TOKEN = 'A'.repeat(43)
const NOW = new Date('2026-12-16T12:00:00.000Z')

function request(): Request {
    return {
        ip: '127.0.0.1',
        headers: { 'user-agent': 'cron/1.0' },
        socket: { remoteAddress: '127.0.0.1' },
    } as unknown as Request
}

function makeController(
    options: {
        readonly lookup?: () => Effect.Effect<unknown, unknown>
        readonly pingResult?: () => Effect.Effect<unknown, unknown>
    } = {}
) {
    const service = new HeartbeatMonitorService.live({ now: () => NOW })
    const repo = {
        findByTokenHash: vi.fn(
            options.lookup ??
                (() =>
                    Effect.succeed({
                        id: '11111111-1111-4111-8111-111111111111',
                        organizationId: 'org-1',
                        projectId: null,
                        serviceId: null,
                        name: 'Backup',
                        description: '',
                        expectedIntervalSeconds: 60,
                        graceSeconds: 30,
                        tokenHash: hashHeartbeatPingToken(TOKEN),
                        state: 'healthy',
                        status: 'active',
                        pausedAt: null,
                        revokedAt: null,
                        lastPingAt: null,
                        lastStateChangedAt: null,
                        createdBy: null,
                        updatedBy: null,
                        createdAt: NOW,
                        updatedAt: NOW,
                    }))
        ),
        recordPing: vi.fn(
            options.pingResult ??
                (() =>
                    Effect.succeed({
                        kind: 'ok',
                        monitor: {
                            id: '11111111-1111-4111-8111-111111111111',
                            organizationId: 'org-1',
                            projectId: null,
                            serviceId: null,
                            name: 'Backup',
                            description: '',
                            expectedIntervalSeconds: 60,
                            graceSeconds: 30,
                            tokenHash: hashHeartbeatPingToken(TOKEN),
                            state: 'healthy',
                            status: 'active',
                            pausedAt: null,
                            revokedAt: null,
                            lastPingAt: NOW,
                            lastStateChangedAt: NOW,
                            createdBy: null,
                            updatedBy: null,
                            createdAt: NOW,
                            updatedAt: NOW,
                        },
                        pingId: 1,
                        previousState: 'healthy',
                        nextState: 'healthy',
                        eventKind: 'ping',
                        eventId: '22222222-2222-4222-8222-222222222222',
                        receivedAt: NOW,
                    }))
        ),
        attachNotificationOutcome: vi.fn(() => Effect.void),
    }
    const host = {
        runUnwrapped: (effect: Effect.Effect<unknown>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        HeartbeatMonitorRepository,
                        repo as never
                    ),
                    Effect.provideService(HeartbeatNotificationPort, {
                        notify: () =>
                            Effect.succeed({
                                status: 'refused' as const,
                                dependency: 'notification-route',
                                reason: 'no route configured',
                            }),
                    } as never),
                    Effect.provideService(DatabasePort, {} as never),
                    Effect.provideService(
                        HeartbeatNotificationLedgerRepository,
                        {} as never
                    ),
                    Effect.provideService(NotificationRepository, {} as never),
                    Effect.provideService(NotificationDispatcher, {} as never),
                    Effect.provideService(PlatformAuditService, {} as never),
                    Effect.provideService(PlatformAuditRepository, {} as never),
                    Effect.provideService(
                        HeartbeatMonitorService,
                        service as never
                    )
                )
            ),
    } as unknown as EffectHostShape
    return {
        controller: new HeartbeatPingController(host),
        repo,
        service,
    }
}

describe('HeartbeatPingController public routes', () => {
    it('accepts POST and GET with the same minimal ok body', async () => {
        const { controller } = makeController()
        await expect(controller.ping(TOKEN, request())).resolves.toEqual({
            ok: true,
        })
        await expect(controller.pingGet(TOKEN, request())).resolves.toEqual({
            ok: true,
        })
    })

    it('maps invalid/deleted tokens to the same generic 404 body without leaking monitor facts', async () => {
        const missing = makeController({
            lookup: () => Effect.succeed(null),
        })
        await expect(
            missing.controller.ping(TOKEN, request())
        ).rejects.toMatchObject({
            status: 404,
            response: HEARTBEAT_PING_REJECTED_BODY,
        })
        const deleted = makeController({
            lookup: () =>
                Effect.succeed({
                    id: '11111111-1111-4111-8111-111111111111',
                    organizationId: 'org-1',
                    projectId: null,
                    serviceId: null,
                    name: 'Secret monitor name',
                    description: '',
                    expectedIntervalSeconds: 60,
                    graceSeconds: 30,
                    tokenHash: 'f'.repeat(64),
                    state: 'healthy',
                    status: 'active',
                    pausedAt: null,
                    revokedAt: null,
                    lastPingAt: null,
                    lastStateChangedAt: null,
                    createdBy: null,
                    updatedBy: null,
                    createdAt: NOW,
                    updatedAt: NOW,
                }),
        })
        await expect(
            deleted.controller.ping(TOKEN, request())
        ).rejects.toMatchObject({
            status: 404,
            response: HEARTBEAT_PING_REJECTED_BODY,
        })
        expect(JSON.stringify(HEARTBEAT_PING_REJECTED_BODY)).not.toContain(
            'Secret monitor name'
        )
    })

    it('maps a storage failure to typed 503 instead of fake ok', async () => {
        const { controller } = makeController({
            lookup: () =>
                Effect.fail(
                    new StorageFailure({ cause: new Error('database down') })
                ),
        })
        await expect(controller.ping(TOKEN, request())).rejects.toMatchObject({
            status: 503,
            response: HEARTBEAT_PING_UNAVAILABLE_BODY,
        })
    })

    it('maps the persisted ping throttle to a generic 429 without token details', async () => {
        const { controller } = makeController({
            pingResult: () => Effect.succeed({ kind: 'rate_limited' }),
        })
        await expect(controller.ping(TOKEN, request())).rejects.toMatchObject({
            status: 429,
            response: HEARTBEAT_PING_RATE_LIMITED_BODY,
        })
        expect(JSON.stringify(HEARTBEAT_PING_RATE_LIMITED_BODY)).not.toContain(
            TOKEN
        )
    })
})
