import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import type { NotificationRepositoryShape } from '@deployer/shared/core/modules/notifications/index'

import { digestDeliveryEventId } from '../notifications.model'

import { NotificationRouteConsumer } from './notification-route-consumer.service'

import type {
    NotificationRouteAckWrite,
    NotificationRouteDigestWrite,
    NotificationRouteRepositoryShape,
    NotificationRouteRow,
} from '../repositories/notification-route.repository'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const ENVIRONMENT_ID = '44444444-4444-4444-8444-444444444444'
const ROUTE_ID = '55555555-5555-4555-8555-555555555555'
const POLICY_ID = '66666666-6666-4666-8666-666666666666'

const route = (
    overrides: Partial<NotificationRouteRow> = {}
): NotificationRouteRow => ({
    id: ROUTE_ID,
    name: 'Service pages',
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
    escalationPolicyId: POLICY_ID,
    acknowledgeWithinMinutes: 10,
    digestWindowMinutes: 5,
    createdBy: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const envelope = (
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: EVENT_ID,
    aggregateType: 'deployment',
    aggregateId: 'deployment-1',
    eventType: 'deployment.failed',
    version: '1',
    occurredAt: '2026-01-01T10:00:00.000Z',
    payload: {
        deploymentId: 'deployment-1',
        serviceId: SERVICE_ID,
        projectId: PROJECT_ID,
        environment: 'production',
    },
    ...overrides,
})

function makeRepository(routes: readonly NotificationRouteRow[]) {
    const acks = new Map<string, NotificationRouteAckWrite>()
    const digests = new Map<string, NotificationRouteDigestWrite>()
    const cancelled: string[] = []
    const createAck = vi.fn((input: NotificationRouteAckWrite) => {
        const key = `${input.routeId}:${input.eventId}`
        if (acks.has(key)) return Effect.succeed(null)
        acks.set(key, input)
        // The row value is unused by the consumer; only the map matters here.
        return Effect.succeed(null)
    })
    const createDigest = vi.fn((input: NotificationRouteDigestWrite) => {
        const key = `${input.routeId}:${input.eventId}`
        if (digests.has(key)) return Effect.succeed(null)
        digests.set(key, input)
        return Effect.succeed(null)
    })
    const shape: NotificationRouteRepositoryShape = {
        listRoutes: () => Effect.succeed([...routes]),
        findRoute: () => Effect.succeed(null),
        createRoute: () => Effect.die('unused'),
        updateRoute: () => Effect.succeed(null),
        deleteRoute: () => Effect.succeed(false),
        listRouteAlertRules: () => Effect.succeed([]),
        replaceRouteAlertRules: () => Effect.void,
        setEscalationBinding: () => Effect.void,
        deleteEscalationBindingsForRules: () => Effect.void,
        createAck,
        listPendingAcks: () => Effect.succeed([]),
        findAck: () => Effect.succeed(null),
        acknowledgeAck: () => Effect.succeed(null),
        cancelPendingAcksForResource: (resourceKey) =>
            Effect.sync(() => {
                cancelled.push(resourceKey)
                return 1
            }),
        createDigest,
        listDigests: () => Effect.succeed([]),
        listRecentDigests: () => Effect.succeed([]),
        countDigests: () => Effect.succeed({ pendingCount: 0, dueCount: 0 }),
        listDueDigests: () => Effect.succeed([]),
        claimDueDigests: () => Effect.succeed([]),
        releaseDigestClaim: () => Effect.void,
        markDigestFlushed: () => Effect.void,
        markDigestFailed: () => Effect.void,
        markDigestNotConfigured: () => Effect.void,
        markDigestSuppressed: () => Effect.void,
        readDigestWorkerState: () => Effect.succeed(null),
        startDigestWorkerTick: () => Effect.void,
        finishDigestWorkerTick: () => Effect.void,
    }
    return { shape, acks, digests, cancelled, createAck, createDigest }
}

function makeMessages(): NotificationRepositoryShape {
    return {
        resolveEventContext: () =>
            Effect.succeed({
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
                environmentId: ENVIRONMENT_ID,
                serviceName: 'api',
            }),
        findChannel: () => Effect.succeed(null),
        listChannels: () => Effect.succeed([]),
        createChannel: () => Effect.die('unused'),
        updateChannel: () => Effect.succeed(null),
        deleteChannel: () => Effect.succeed(false),
        findChannelsForEvent: () => Effect.succeed([]),
        findOpenIncident: () => Effect.succeed(null),
        openIncident: () => Effect.die('unused'),
        touchIncident: () => Effect.void,
        resolveIncident: () => Effect.void,
        findDelivery: () => Effect.succeed(null),
        recordDelivery: () => Effect.void,
        listDeliveries: () => Effect.succeed([]),
        syncAlertRules: () => Effect.succeed({ emailRecipients: 0 }),
    }
}

async function handle(
    event: CoreDomainEventEnvelope,
    routes: readonly NotificationRouteRow[]
) {
    const repository = makeRepository(routes)
    const consumer = new NotificationRouteConsumer.live(
        repository.shape,
        makeMessages()
    )
    await Effect.runPromise(consumer.handle(event))
    return repository
}

describe('NotificationRouteConsumer', () => {
    it('opens one deadline and queues one digest, idempotently', async () => {
        const first = await handle(envelope(), [route()])
        const second = new NotificationRouteConsumer.live(
            first.shape,
            makeMessages()
        )

        // A second delivery of the same envelope reuses the store; the unique
        // keys make it a no-op, so the row count cannot grow.
        await Effect.runPromise(second.handle(envelope()))

        expect(first.acks.size).toBe(1)
        expect(first.digests.size).toBe(1)
        const ack = [...first.acks.values()][0]
        expect(ack?.dueAt.toISOString()).toBe('2026-01-01T10:10:00.000Z')
        expect(ack?.escalationPolicyId).toBe(POLICY_ID)
        expect(ack?.resourceKey).toBe('deployment:deployment-1')
        const digest = [...first.digests.values()][0]
        expect(digest?.dueAt.toISOString()).toBe('2026-01-01T10:05:00.000Z')
        expect(digest?.deliveryEventId).toBe(
            digestDeliveryEventId(ROUTE_ID, EVENT_ID)
        )
        expect(digest?.channelIds).toEqual(['channel-1'])
    })

    it('ignores an event that no enabled route covers', async () => {
        const disabled = await handle(envelope(), [route({ enabled: false })])
        expect(disabled.acks.size).toBe(0)
        expect(disabled.digests.size).toBe(0)

        const otherScope = await handle(envelope(), [
            route({ serviceId: 'another-service' }),
        ])
        expect(otherScope.acks.size).toBe(0)
        expect(otherScope.digests.size).toBe(0)
    })

    it('does not open a deadline for a recovery but still queues its digest', async () => {
        const result = await handle(
            envelope({ eventType: 'deployment.recovered' }),
            [
                route({
                    eventTypes: ['deployment.recovered'],
                    severities: ['resolved'],
                }),
            ]
        )

        expect(result.acks.size).toBe(0)
        expect(result.digests.size).toBe(1)
        expect(result.cancelled).toEqual(['deployment:deployment-1'])
    })

    it('ignores an event the registry does not notify on', async () => {
        const result = await handle(
            envelope({ eventType: 'deployment.created' }),
            [route({ eventTypes: ['deployment.created'] })]
        )

        expect(result.acks.size).toBe(0)
        expect(result.digests.size).toBe(0)
    })

    it('fails with a typed error when the routing store cannot be read', async () => {
        const consumer = new NotificationRouteConsumer.live(
            {
                ...makeRepository([route()]).shape,
                listRoutes: () =>
                    Effect.fail(
                        new StorageFailure({ cause: new Error('down') })
                    ),
            },
            makeMessages()
        )
        const outcome = await Effect.runPromise(
            consumer.handle(envelope()).pipe(Effect.flip)
        )

        expect(outcome).toMatchObject({
            _tag: 'NotificationRouteDispatchFailed',
        })
    })
})
