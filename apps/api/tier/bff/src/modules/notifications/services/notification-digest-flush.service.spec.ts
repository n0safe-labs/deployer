import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { digestDeliveryEventId } from '../notifications.model'
import { NotificationEnvPort } from '../notifications.ports'
import { NotificationDispatcher } from '../remote/dispatcher'
import type { NotificationDispatcherShape } from '../remote/dispatcher'
import { NotificationRepository } from '../remote/notification.repository'
import type { NotificationRepositoryShape } from '../remote/notification.repository'
import type { NotificationChannelRow } from '../remote/types'
import {
    NotificationRouteRepository,
    type NotificationRouteDigestViewRow,
    type NotificationRouteRepositoryShape,
    type NotificationRouteRow,
} from '../repositories/notification-route.repository'

import { NotificationRoutesService } from './notification-route.service'

const NOW = new Date('2026-01-01T12:00:00.000Z')
const ROUTE_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const CHANNEL_OK = '33333333-3333-4333-8333-333333333333'
const CHANNEL_BLOCKED = '44444444-4444-4444-8444-444444444444'

const actor = { userId: 'user-1', label: 'operator@example.com' }

const route = (): NotificationRouteRow => ({
    id: ROUTE_ID,
    name: 'Digest route',
    description: null,
    enabled: true,
    scope: 'platform',
    projectId: null,
    serviceId: null,
    environmentId: null,
    eventTypes: ['deployment.failed'],
    severities: ['critical'],
    channelIds: [CHANNEL_OK, CHANNEL_BLOCKED],
    cooldownSeconds: 0,
    escalationPolicyId: null,
    acknowledgeWithinMinutes: 0,
    digestWindowMinutes: 15,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
})

const channel = (
    overrides: Partial<NotificationChannelRow>
): NotificationChannelRow => ({
    id: CHANNEL_OK,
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
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

function makeChannels() {
    const channels = new Map<string, NotificationChannelRow>([
        [CHANNEL_OK, channel({})],
        [
            CHANNEL_BLOCKED,
            channel({
                id: CHANNEL_BLOCKED,
                name: 'Unconfigured push',
                target: 'https://gotify-2.example.com',
                secrets: null,
            }),
        ],
    ])
    const deliveries = new Map<string, { status: string }>()
    const shape: NotificationRepositoryShape = {
        findChannel: (id) => Effect.succeed(channels.get(id) ?? null),
        listChannels: () => Effect.succeed([...channels.values()]),
        createChannel: () => Effect.die('unused'),
        updateChannel: () => Effect.succeed(null),
        recordDelivery: (record) =>
            Effect.sync(() => {
                deliveries.set(`${record.eventId}:${record.channelId}`, {
                    status: record.status,
                })
            }),
        listDeliveries: () => Effect.succeed([]),
        resolveEventContext: () =>
            Effect.succeed({
                projectId: null,
                serviceId: null,
                environment: null,
                environmentId: null,
                serviceName: null,
            }),
    }
    return { shape, channels, deliveries }
}

function makeRouteRepository() {
    const state: { route: NotificationRouteRow } = { route: route() }
    const digest: NotificationRouteDigestViewRow = {
        id: 'digest-1',
        routeId: ROUTE_ID,
        routeName: 'Digest route',
        eventId: EVENT_ID,
        deliveryEventId: digestDeliveryEventId(ROUTE_ID, EVENT_ID),
        eventType: 'deployment.failed',
        severity: 'critical',
        title: 'Deployment failed — api',
        body: 'environment: production',
        resourceKey: 'deployment:deployment-1',
        projectId: null,
        link: null,
        channelIds: [CHANNEL_OK, CHANNEL_BLOCKED],
        occurredAt: NOW,
        dueAt: NOW,
        status: 'pending',
        attempts: 0,
        lastError: null,
        deliveredAt: null,
        createdAt: NOW,
    }
    const digests = new Map([[digest.id, digest]])
    const retryable = new Set(['pending', 'failed', 'not_configured'])
    const setStatus = (
        id: string,
        status: NotificationRouteDigestViewRow['status'],
        error: string | null,
        deliveredAt: Date | null
    ) =>
        Effect.sync(() => {
            const existing = digests.get(id)
            if (existing === undefined) return
            digests.set(id, {
                ...existing,
                status,
                lastError: error,
                deliveredAt,
                attempts: existing.attempts + 1,
            })
        })
    const shape: NotificationRouteRepositoryShape = {
        listRoutes: () => Effect.succeed([state.route]),
        findRoute: (id) => Effect.succeed(id === ROUTE_ID ? state.route : null),
        createRoute: () => Effect.die('unused'),
        updateRoute: () => Effect.succeed(null),
        deleteRoute: () => Effect.succeed(false),
        listRouteAlertRules: () => Effect.succeed([]),
        replaceRouteAlertRules: () => Effect.void,
        setEscalationBinding: () => Effect.void,
        deleteEscalationBindingsForRules: () => Effect.void,
        createAck: () => Effect.succeed(null),
        listPendingAcks: () => Effect.succeed([]),
        findAck: () => Effect.succeed(null),
        acknowledgeAck: () => Effect.succeed(null),
        cancelPendingAcksForResource: () => Effect.succeed(0),
        createDigest: () => Effect.succeed(null),
        listDigests: () => Effect.succeed([...digests.values()]),
        listDueDigests: (routeId) =>
            Effect.succeed(
                [...digests.values()].filter(
                    (entry) =>
                        retryable.has(entry.status) &&
                        (routeId === null || entry.routeId === routeId)
                )
            ),
        markDigestFlushed: (id, at) => setStatus(id, 'flushed', null, at),
        markDigestFailed: (id, reason) => setStatus(id, 'failed', reason, null),
        markDigestNotConfigured: (id, reason) =>
            setStatus(id, 'not_configured', reason, null),
        markDigestSuppressed: (id, reason) =>
            setStatus(id, 'suppressed', reason, null),
    }
    return { shape, digests, state }
}

async function flush(options: {
    channels: NotificationRepositoryShape
    routes: NotificationRouteRepositoryShape
    dispatcher: NotificationDispatcherShape
}) {
    const service = new NotificationRoutesService.live()
    return Effect.runPromise(
        service.flush(actor, null).pipe(
            Effect.provideService(NotificationDispatcher, options.dispatcher),
            Effect.provideService(NotificationRepository, options.channels),
            Effect.provideService(NotificationRouteRepository, options.routes),
            Effect.provideService(NotificationEnvPort, {
                get: () => undefined,
            }),
            Effect.provideService(PlatformAuditService, {
                recordQuietly: () => Effect.void,
            } as never),
            Effect.provideService(PlatformAuditRepository, {} as never),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        )
    )
}

function makeDispatcher(channels: NotificationRepositoryShape) {
    const delivered = new Map<string, boolean>()
    const send = vi.fn((input: { readonly channelId: string }) =>
        Effect.gen(function* () {
            const row = yield* channels.findChannel(input.channelId)
            return row === null
                ? { delivered: false, error: 'missing channel', attempts: 1 }
                : { delivered: true, attempts: 1 }
        })
    )
    const deliverToChannel: NotificationDispatcherShape['deliverToChannel'] = (
        input
    ) => {
        const channelId = input.channelId
        const key = `${input.eventId}:${channelId}`
        return Effect.gen(function* () {
            if (delivered.get(key) === true) return { delivered: true }
            const outcome = yield* send({ channelId })
            yield* channels.recordDelivery({
                eventId: input.eventId,
                channelId,
                incidentId: input.incidentId,
                status: outcome.delivered ? 'delivered' : 'failed',
                ...(outcome.error === undefined
                    ? {}
                    : { error: outcome.error }),
                attempts: outcome.attempts,
            })
            delivered.set(key, outcome.delivered)
            return outcome
        })
    }
    return {
        dispatcher: {
            dispatchAlert: () => Effect.void,
            deliverToChannel,
        } satisfies NotificationDispatcherShape,
        send,
    }
}

async function digests(options: {
    channels: NotificationRepositoryShape
    routes: NotificationRouteRepositoryShape
}) {
    const service = new NotificationRoutesService.live()
    return Effect.runPromise(
        service.digests().pipe(
            Effect.provideService(NotificationRepository, options.channels),
            Effect.provideService(NotificationRouteRepository, options.routes),
            Effect.provideService(NotificationEnvPort, {
                get: () => undefined,
            }),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        )
    )
}

describe('NotificationRoutesService.flush', () => {
    it('keeps a queued digest pending and sends nothing before the explicit flush', async () => {
        const channels = makeChannels()
        const routes = makeRouteRepository()
        const { send } = makeDispatcher(channels.shape)

        const view = await digests({
            channels: channels.shape,
            routes: routes.shape,
        })

        expect(view.pendingCount).toBe(1)
        expect(view.digests[0]?.status).toBe('pending')
        expect(send).not.toHaveBeenCalled()
    })

    it('never calls the adapter for a channel that is not configured', async () => {
        const channels = makeChannels()
        const routes = makeRouteRepository()
        const { dispatcher, send } = makeDispatcher(channels.shape)

        const result = await flush({
            channels: channels.shape,
            routes: routes.shape,
            dispatcher,
        })

        expect(result.notConfiguredCount).toBe(1)
        expect(result.flushedCount).toBe(0)
        const blocked = result.results[0]?.channels.find(
            (entry) => entry.channelId === CHANNEL_BLOCKED
        )
        expect(blocked?.outcome).toBe('not_configured')
        expect(blocked?.reason).toContain('Not configured')
        expect(send).toHaveBeenCalledTimes(1)
        expect(routes.digests.get('digest-1')?.status).toBe('not_configured')
    })

    it('reuses the digest delivery id so a retry does not double-send a delivered channel', async () => {
        const channels = makeChannels()
        const routes = makeRouteRepository()
        const { dispatcher, send } = makeDispatcher(channels.shape)

        await flush({
            channels: channels.shape,
            routes: routes.shape,
            dispatcher,
        })
        expect(routes.digests.get('digest-1')?.status).toBe('not_configured')

        // The operator fixes the credentials; the same digest becomes flushable
        // again, and the deterministic ledger key skips the channel that already
        // accepted the message.
        channels.channels.set(
            CHANNEL_BLOCKED,
            channel({
                id: CHANNEL_BLOCKED,
                name: 'Fixed push',
                target: 'https://gotify-2.example.com',
                secrets: JSON.stringify({ token: 'new-token' }),
            })
        )
        const second = await flush({
            channels: channels.shape,
            routes: routes.shape,
            dispatcher,
        })

        expect(second.flushedCount).toBe(1)
        expect(routes.digests.get('digest-1')?.status).toBe('flushed')
        expect(send).toHaveBeenCalledTimes(2)
        const okCalls = send.mock.calls.filter(
            (call) => call[0].channelId === CHANNEL_OK
        )
        expect(okCalls).toHaveLength(1)
        expect(
            channels.deliveries.has(
                `${digestDeliveryEventId(ROUTE_ID, EVENT_ID)}:${CHANNEL_OK}`
            )
        ).toBe(true)
    })

    it('marks the digest suppressed when its route is switched off', async () => {
        const channels = makeChannels()
        const routes = makeRouteRepository()
        const { dispatcher, send } = makeDispatcher(channels.shape)
        routes.state.route = { ...route(), enabled: false }

        const result = await flush({
            channels: channels.shape,
            routes: routes.shape,
            dispatcher,
        })

        expect(result.suppressedCount).toBe(1)
        expect(routes.digests.get('digest-1')?.status).toBe('suppressed')
        expect(send).not.toHaveBeenCalled()
    })
})
