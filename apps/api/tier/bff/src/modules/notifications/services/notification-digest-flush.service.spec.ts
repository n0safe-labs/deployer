import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    NotificationDispatcher,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    NotificationChannelRow,
    NotificationRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    ChannelTarget,
    NotificationMessage,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { digestDeliveryEventId } from '../notifications.model'
import { NotificationEnvPort } from '../notifications.ports'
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
        deleteChannel: () => Effect.succeed(false),
        findChannelsForEvent: () => Effect.succeed([]),
        findOpenIncident: () => Effect.succeed(null),
        openIncident: () => Effect.die('unused'),
        touchIncident: () => Effect.void,
        resolveIncident: () => Effect.void,
        findDelivery: (eventId, channelId) =>
            Effect.succeed(deliveries.get(`${eventId}:${channelId}`) ?? null),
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
        syncAlertRules: () => Effect.succeed({ emailRecipients: 0 }),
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
        claimOwner: null,
        claimExpiresAt: null,
    }
    const digests = new Map([[digest.id, digest]])
    const retryable = new Set(['pending', 'failed', 'not_configured'])
    const claims: Parameters<
        NotificationRouteRepositoryShape['claimDueDigests']
    >[0][] = []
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
                claimOwner: null,
                claimExpiresAt: null,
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
        listRecentDigests: () => Effect.succeed([...digests.values()]),
        countDigests: (at) => {
            const rows = [...digests.values()].filter((entry) =>
                retryable.has(entry.status)
            )
            return Effect.succeed({
                pendingCount: rows.length,
                dueCount: rows.filter((entry) => entry.dueAt <= at).length,
            })
        },
        listDueDigests: (routeId) =>
            Effect.succeed(
                [...digests.values()].filter(
                    (entry) =>
                        retryable.has(entry.status) &&
                        (routeId === null || entry.routeId === routeId)
                )
            ),
        claimDueDigests: (input) =>
            Effect.sync(() => {
                claims.push(input)
                const claimed: NotificationRouteDigestViewRow[] = []
                for (const entry of [...digests.values()]) {
                    if (claimed.length >= input.limit) break
                    if (!retryable.has(entry.status)) continue
                    if (entry.dueAt > input.at) continue
                    if (
                        input.routeId !== null &&
                        entry.routeId !== input.routeId
                    )
                        continue
                    if (
                        entry.claimExpiresAt !== null &&
                        entry.claimExpiresAt > input.at
                    )
                        continue
                    const next: NotificationRouteDigestViewRow = {
                        ...entry,
                        claimOwner: input.owner,
                        claimExpiresAt: new Date(
                            input.at.getTime() + input.claimTtlMs
                        ),
                    }
                    digests.set(entry.id, next)
                    claimed.push(next)
                }
                return claimed
            }),
        releaseDigestClaim: (id, owner) =>
            Effect.sync(() => {
                const existing = digests.get(id)
                if (existing === undefined || existing.claimOwner !== owner)
                    return
                digests.set(id, {
                    ...existing,
                    claimOwner: null,
                    claimExpiresAt: null,
                })
            }),
        markDigestFlushed: (id, at) => setStatus(id, 'flushed', null, at),
        markDigestFailed: (id, reason) => setStatus(id, 'failed', reason, null),
        markDigestNotConfigured: (id, reason) =>
            setStatus(id, 'not_configured', reason, null),
        markDigestSuppressed: (id, reason) =>
            setStatus(id, 'suppressed', reason, null),
        readDigestWorkerState: () => Effect.succeed(null),
        startDigestWorkerTick: () => Effect.void,
        finishDigestWorkerTick: () => Effect.void,
    }
    return { shape, digests, state, claims }
}

type DispatcherShape = Context.Service.Shape<typeof NotificationDispatcher>

async function flush(options: {
    channels: NotificationRepositoryShape
    routes: NotificationRouteRepositoryShape
    dispatcher: DispatcherShape
    audit?: { recordQuietly: (input: unknown) => Effect.Effect<void> }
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
            Effect.provideService(
                PlatformAuditService,
                (options.audit ?? {
                    recordQuietly: () => Effect.void,
                }) as never
            ),
            Effect.provideService(PlatformAuditRepository, {} as never),
            Effect.provideService(DatabasePort, { db: {} } as never)
        )
    )
}

function makeDispatcher(repository: NotificationRepositoryShape) {
    const send = vi.fn(
        (_target: ChannelTarget, _message: NotificationMessage) =>
            Effect.succeed({ delivered: true })
    )
    return {
        dispatcher: new NotificationDispatcher.live(repository, {
            register: () => Effect.void,
            get: (kind) =>
                kind === 'gotify'
                    ? {
                          kind: 'gotify',
                          send: (
                              target: ChannelTarget,
                              message: NotificationMessage
                          ) => send(target, message),
                      }
                    : null,
            kinds: ['gotify'],
        }),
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
            })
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
            (call) => call[0].url === 'https://gotify.example.com'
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

    it('claims due rows for the manual owner and audits the flush', async () => {
        const channels = makeChannels()
        const routes = makeRouteRepository()
        const { dispatcher, send } = makeDispatcher(channels.shape)
        const audit = { recordQuietly: vi.fn(() => Effect.void) }

        const result = await flush({
            channels: channels.shape,
            routes: routes.shape,
            dispatcher,
            audit,
        })

        expect(result.notConfiguredCount).toBe(1)
        expect(send).toHaveBeenCalledTimes(1)
        expect(routes.claims).toHaveLength(1)
        expect(routes.claims[0]?.owner).toMatch(/^manual:user-1:/)
        expect(routes.claims[0]?.routeId).toBeNull()
        expect(audit.recordQuietly).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'notification.digest.flushed',
                resourceType: 'notification_route_digest',
                summary: 'Flushed 1 route digest(s)',
            })
        )
    })
})
