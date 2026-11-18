import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { ChannelAdapterRegistry } from './channels/registry'
import { NotificationDispatcher } from './dispatcher'

import type {
    NotificationChannelRow,
    NotificationIncidentRow,
    NotificationRepositoryShape,
} from './repository'

const NOW = new Date('2026-11-16T10:00:00.000Z')

const channel = (
    overrides: Partial<NotificationChannelRow> = {}
): NotificationChannelRow => ({
    id: 'channel-1',
    scope: 'platform',
    projectId: null,
    kind: 'slack',
    name: 'ops',
    target: 'https://hooks.slack.com/services/T/B/SECRET',
    signingSecret: null,
    config: {},
    eventTypes: [],
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const event = (
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: '11111111-1111-4111-8111-111111111111',
    aggregateType: 'service',
    aggregateId: 'api',
    eventType: 'service.down',
    version: '1',
    occurredAt: NOW.toISOString(),
    payload: { service: 'api', status: 'down' },
    ...overrides,
})

/** In-memory repository: the dispatcher's contract, including the delivery memo. */
function makeRepository(channels: NotificationChannelRow[]) {
    const incidents: NotificationIncidentRow[] = []
    const deliveries = new Map<
        string,
        {
            status: 'delivered' | 'failed' | 'suppressed'
            eventId: string
            channelId: string
        }
    >()

    /** What the repository reports as the previous failed run of the service. */
    const previousFailed = { deploymentId: null as string | null }

    const repository: NotificationRepositoryShape = {
        listChannels: () => Effect.succeed(channels),
        findChannel: (id) =>
            Effect.succeed(channels.find((row) => row.id === id) ?? null),
        createChannel: () => Effect.die('unused'),
        updateChannel: () => Effect.die('unused'),
        deleteChannel: () => Effect.die('unused'),
        findChannelsForEvent: ({ eventType }) =>
            Effect.succeed(
                channels.filter(
                    (row) =>
                        row.enabled &&
                        (row.eventTypes.length === 0 ||
                            row.eventTypes.includes(eventType))
                )
            ),
        findOpenIncident: (channelId, resourceKey) =>
            Effect.succeed(
                incidents.find(
                    (row) =>
                        row.channelId === channelId &&
                        row.resourceKey === resourceKey &&
                        row.state === 'open'
                ) ?? null
            ),
        openIncident: (input) =>
            Effect.sync(() => {
                const row: NotificationIncidentRow = {
                    id: `incident-${String(incidents.length + 1)}`,
                    channelId: input.channelId,
                    resourceKey: input.resourceKey,
                    eventType: input.eventType,
                    state: 'open',
                    lastNotifiedAt: null,
                    notifyCount: 0,
                    createdAt: NOW,
                    updatedAt: NOW,
                }
                incidents.push(row)
                return row
            }),
        touchIncident: (id) =>
            Effect.sync(() => {
                const row = incidents.find((item) => item.id === id)
                if (row !== undefined) {
                    row.lastNotifiedAt = NOW
                    row.notifyCount += 1
                }
            }),
        resolveIncident: (id) =>
            Effect.sync(() => {
                const row = incidents.find((item) => item.id === id)
                if (row !== undefined) row.state = 'resolved'
            }),
        findDelivery: (eventId, channelId) =>
            Effect.succeed(deliveries.get(`${eventId}:${channelId}`) ?? null),
        recordDelivery: (record) =>
            Effect.sync(() => {
                deliveries.set(`${record.eventId}:${record.channelId}`, {
                    status: record.status,
                    eventId: record.eventId,
                    channelId: record.channelId,
                })
            }),
        listDeliveries: () => Effect.succeed([]),
        resolveEventContext: () =>
            Effect.succeed({
                projectId: null,
                serviceId: 'svc-1',
                environment: null,
                serviceName: 'api',
            }),
        findPreviousFailedDeployment: () =>
            Effect.succeed(previousFailed.deploymentId),
        syncAlertRules: () => Effect.succeed({ emailRecipients: 0 }),
    }

    return { repository, incidents, deliveries, previousFailed }
}

function makeDispatcher(
    repository: NotificationRepositoryShape,
    delivered = true
) {
    const send = vi.fn(() => Effect.succeed({ delivered }))
    const adapters = new ChannelAdapterRegistry.live()
    Effect.runSync(adapters.register({ kind: 'slack', send }))
    const dispatcher = new NotificationDispatcher.live(
        repository,
        adapters,
        15 * 60 * 1000,
        () => NOW.getTime()
    )
    return { dispatcher, send }
}

describe('NotificationDispatcher', () => {
    it('delivers one channel notification and opens one incident', async () => {
        const { repository, incidents } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(dispatcher.handle(event()))

        expect(send).toHaveBeenCalledTimes(1)
        expect(incidents).toHaveLength(1)
        expect(incidents[0]?.state).toBe('open')
    })

    it('suppresses a repeat inside the cooldown', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(dispatcher.handle(event()))
        await Effect.runPromise(
            dispatcher.handle(
                event({ eventId: '22222222-2222-4222-8222-222222222222' })
            )
        )

        expect(send).toHaveBeenCalledTimes(1)
        expect([...deliveries.values()].map(({ status }) => status)).toEqual([
            'delivered',
            'suppressed',
        ])
    })

    it('sends exactly one resolved notification and closes the incident', async () => {
        const { repository, incidents, deliveries } = makeRepository([
            channel(),
        ])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(dispatcher.handle(event()))
        await Effect.runPromise(
            dispatcher.handle(
                event({
                    eventId: '33333333-3333-4333-8333-333333333333',
                    eventType: 'service.up',
                    payload: { service: 'api', status: 'up' },
                })
            )
        )

        expect(send).toHaveBeenCalledTimes(2)
        expect(incidents[0]?.state).toBe('resolved')
        expect([...deliveries.values()].map((d) => d.status)).toEqual([
            'delivered',
            'delivered',
        ])
    })

    it('does not invent a resolved notification when nothing was alerted', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(
            dispatcher.handle(
                event({ eventType: 'service.up', payload: { service: 'api' } })
            )
        )

        expect(send).not.toHaveBeenCalled()
    })

    it('is idempotent for a retried event id', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(dispatcher.handle(event()))
        await Effect.runPromise(dispatcher.handle(event()))

        expect(send).toHaveBeenCalledTimes(1)
    })

    it('fails the consumer on a delivery failure so the outbox retries', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const { dispatcher } = makeDispatcher(repository, false)

        const result = await Effect.runPromise(
            dispatcher.handle(event()).pipe(Effect.exit)
        )

        expect(result._tag).toBe('Failure')
        expect([...deliveries.values()][0]?.status).toBe('failed')
    })

    it('ignores an event type the platform does not notify on', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(
            dispatcher.handle(event({ eventType: 'deployment.started' }))
        )

        expect(send).not.toHaveBeenCalled()
    })

    it('maps a failed deployment event onto the notification vocabulary', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(
            dispatcher.handle(
                event({
                    eventType: 'deployment.status.updated',
                    aggregateType: 'deployment',
                    aggregateId: 'deployment-1',
                    payload: { deploymentId: 'deployment-1', status: 'failed' },
                })
            )
        )

        expect(send).toHaveBeenCalledTimes(1)
    })

    it('does not page on an in-flight deployment status', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(
            dispatcher.handle(
                event({
                    eventType: 'deployment.status.updated',
                    aggregateType: 'deployment',
                    aggregateId: 'deployment-1',
                    payload: {
                        deploymentId: 'deployment-1',
                        status: 'building',
                    },
                })
            )
        )

        expect(send).not.toHaveBeenCalled()
    })

    it('reports the real outcome of a test send and persists the attempt', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const { dispatcher } = makeDispatcher(repository, false)

        const outcome = await Effect.runPromise(
            dispatcher.testChannel('channel-1')
        )

        expect(outcome.delivered).toBe(false)
        // A reload must still find the attempt: the row is written before the
        // procedure returns, not kept in client state.
        expect([...deliveries.values()]).toEqual([
            expect.objectContaining({ status: 'failed', channelId: 'channel-1' }),
        ])
    })
})

describe('NotificationDispatcher — deployment.recovered', () => {
    const deploymentEvent = (
        id: string,
        status: 'failed' | 'success'
    ): CoreDomainEventEnvelope => ({
        eventId: `event-${id}`,
        aggregateType: 'deployment',
        aggregateId: id,
        eventType: 'deployment.status.updated',
        version: '1',
        occurredAt: NOW.toISOString(),
        payload: {
            deploymentId: id,
            serviceId: 'svc-1',
            environment: 'production',
            status,
        },
    })

    it('emits the recovery for the FAILED run and closes its incident', async () => {
        const { repository, incidents, previousFailed } = makeRepository([
            channel(),
        ])
        const { dispatcher, send } = makeDispatcher(repository)

        previousFailed.deploymentId = 'run-1'
        await Effect.runPromise(dispatcher.handle(deploymentEvent('run-1', 'failed')))
        await Effect.runPromise(
            dispatcher.handle(deploymentEvent('run-2', 'success'))
        )

        // failed, succeeded, and the recovered message for the failed run.
        expect(send).toHaveBeenCalledTimes(3)
        expect(
            incidents.find((row) => row.resourceKey === 'deployment:run-1')
                ?.state
        ).toBe('resolved')
        expect(
            incidents.find((row) => row.resourceKey === 'deployment:run-2')
                ?.state
        ).toBe('open')
    })

    it('says nothing when the previous run of the service did not fail', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(
            dispatcher.handle(deploymentEvent('run-2', 'success'))
        )

        expect(send).toHaveBeenCalledTimes(1)
    })
})
