import { Effect, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { ChannelAdapterRegistry } from '../channels/registry'
import {
    NotificationDispatcher,
    type RunbookIncidentTrigger,
} from './dispatcher'

import type { AlertRuleRepositoryShape } from '../alert-control.repository'
import type {
    NotificationControlRepositoryShape,
    PreferenceTarget,
} from '../control.repository'
import type {
    MaintenanceEvaluation,
    MaintenanceWindowDefinition,
} from '../maintenance-rules/maintenance-rules'
import type {
    NotificationChannelRow,
    NotificationIncidentRow,
    NotificationRepositoryShape,
} from '../repository'
import type {
    ChannelSendOptions,
    ChannelTarget,
    DeliveryOutcome,
    NotificationMessage,
} from '../types'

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
    secrets: null,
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
            attempts: number
            error?: string | undefined
        }
    >()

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
                    attempts: record.attempts ?? 1,
                    error: record.error,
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

    return { repository, incidents, deliveries }
}

function makeDispatcher(
    repository: NotificationRepositoryShape,
    delivered = true,
    testBudgetMs?: number,
    control: NotificationControlRepositoryShape | null = null,
    alerts: AlertRuleRepositoryShape | null = null,
    triggerRunbooks: RunbookIncidentTrigger | null = null
) {
    const send = vi.fn(
        (
            _target: ChannelTarget,
            _message: NotificationMessage,
            _options?: ChannelSendOptions
        ) => Effect.succeed({ delivered })
    )
    const adapters = new ChannelAdapterRegistry.live()
    Effect.runSync(adapters.register({ kind: 'slack', send }))
    Effect.runSync(adapters.register({ kind: 'email', send }))
    const dispatcher = new NotificationDispatcher.live(
        repository,
        adapters,
        15 * 60 * 1000,
        () => NOW.getTime(),
        testBudgetMs,
        control,
        alerts,
        triggerRunbooks
    )
    return { dispatcher, send }
}

async function captureWarnings<E>(
    effect: Effect.Effect<void, E>
): Promise<string[]> {
    const logged: string[] = []
    const capture = Logger.make<unknown, unknown>((entry) => {
        logged.push(String((entry as { readonly message: unknown }).message))
    })
    await Effect.runPromise(
        effect.pipe(
            Effect.catch(() => Effect.void),
            Effect.provide(Logger.layer([capture]))
        )
    )
    return logged
}

/**
 * The rule/silence store as the dispatcher sees it: no event rule matches and
 * one silence covers the delivery. Every other method is a test-only defect so
 * an unexpected call is loud instead of silently green.
 */
function makeAlerts(
    silenced: boolean,
    reason: string | null = null
): AlertRuleRepositoryShape {
    return {
        listAlertRules: () => Effect.succeed([]),
        findAlertRule: () => Effect.succeed(null),
        createAlertRule: () => Effect.die('unused'),
        updateAlertRule: () => Effect.succeed(null),
        deleteAlertRule: () => Effect.succeed(false),
        listAlertSilences: () => Effect.succeed([]),
        findAlertSilence: () => Effect.succeed(null),
        createAlertSilence: () => Effect.die('unused'),
        updateAlertSilence: () => Effect.succeed(null),
        deleteAlertSilence: () => Effect.succeed(false),
        listAlertRuleStates: () => Effect.succeed([]),
        reconcileAlertRuleStates: () => Effect.void,
        markAlertRuleNotified: () => Effect.void,
        matchEventRules: () => Effect.succeed([]),
        evaluateSilences: () =>
            Effect.succeed({
                silenced,
                silence: null,
                reason,
                until: silenced ? '2026-11-16T11:00:00.000Z' : null,
            }),
        listOpenIncidentsByResourcePrefix: () => Effect.succeed([]),
        resolveIncident: () => Effect.void,
    }
}

const evaluation = (
    suppressed: boolean,
    windows: readonly MaintenanceWindowDefinition[] = []
): MaintenanceEvaluation => ({
    active: windows,
    notificationsSuppressed: suppressed,
    suppressUntil: suppressed ? '2026-11-16T11:00:00.000Z' : null,
    deployment: { decision: 'allow', window: null, until: null, reason: null },
})

const suppressionWindow: MaintenanceWindowDefinition = {
    id: 'maintenance-1',
    name: 'Migration',
    scope: 'platform',
    projectId: null,
    serviceId: null,
    nodeId: null,
    scheduleKind: 'recurring',
    startsAt: null,
    endsAt: null,
    days: [],
    from: '00:00',
    to: '00:00',
    timezone: 'UTC',
    suppressNotifications: true,
    deploymentAction: 'allow',
    enabled: true,
}

function makeControl(
    options: {
        readonly maintenance?: MaintenanceEvaluation
        readonly targets?: readonly PreferenceTarget[]
        readonly enqueued?: unknown[]
        readonly suppressions?: unknown[]
        readonly ledgerFails?: boolean
    } = {}
): NotificationControlRepositoryShape {
    return {
        getPreferences: () => Effect.succeed(null),
        findUserEmail: () => Effect.succeed(null),
        upsertPreferences: () => Effect.die('unused'),
        listMaintenanceWindows: () => Effect.succeed([]),
        findMaintenanceWindow: () => Effect.succeed(null),
        createMaintenanceWindow: () => Effect.die('unused'),
        updateMaintenanceWindow: () => Effect.succeed(null),
        deleteMaintenanceWindow: () => Effect.succeed(false),
        evaluateMaintenance: () =>
            Effect.succeed(options.maintenance ?? evaluation(false)),
        recordMaintenanceSuppression: (input) =>
            options.ledgerFails === true
                ? Effect.die('ledger down')
                : Effect.sync(() => {
                      options.suppressions?.push(input)
                  }),
        listMaintenanceSuppressionsSince: () => Effect.succeed([]),
        resolvePreferenceTargets: () =>
            Effect.succeed([...(options.targets ?? [])]),
        enqueueDigest: (input) =>
            Effect.sync(() => {
                options.enqueued?.push(input)
            }),
        listDueDigests: () => Effect.succeed([]),
        findChannel: () => Effect.succeed(null),
        markDigestDelivered: () => Effect.void,
        bumpDigestAttempt: () => Effect.void,
        markDigestFailed: () => Effect.void,
    }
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

    it('never calls the adapter for an event muted in the channel matrix', async () => {
        const { repository } = makeRepository([
            channel({
                config: {
                    eventRules: {
                        'service.down': { enabled: false },
                    },
                },
            }),
        ])
        const { dispatcher, send } = makeDispatcher(repository)

        await Effect.runPromise(dispatcher.handle(event()))

        expect(send).not.toHaveBeenCalled()
    })

    it('applies the channel severity threshold before the adapter', async () => {
        const { repository } = makeRepository([
            channel({ config: { severityThreshold: 'critical' } }),
        ])
        const { dispatcher, send } = makeDispatcher(repository)

        // `node.silent` is a warning: a critical-only channel must stay quiet.
        await Effect.runPromise(
            dispatcher.handle(event({ eventType: 'node.silent' }))
        )

        expect(send).not.toHaveBeenCalled()
    })

    it('never delivers through a switched-off channel', async () => {
        const { repository } = makeRepository([channel({ enabled: false })])
        const { dispatcher, send } = makeDispatcher(repository)

        const outcome = await Effect.runPromise(
            dispatcher.deliverToChannel({
                channelId: 'channel-1',
                eventId: '55555555-5555-4555-8555-555555555555',
                incidentId: null,
                message: {
                    eventId: 'ignored',
                    eventType: 'deployment.failed',
                    severity: 'critical',
                    title: 'Failed',
                    body: 'body',
                    resourceKey: 'deployment:1',
                    projectId: null,
                    occurredAt: NOW.toISOString(),
                    link: null,
                },
            })
        )

        expect(outcome.delivered).toBe(false)
        expect(outcome.error).toBe('channel is disabled')
        expect(send).not.toHaveBeenCalled()
    })

    it('records a suppression when an escalation targets a muted channel', async () => {
        const { repository, deliveries } = makeRepository([
            channel({
                config: {
                    eventRules: {
                        'on_call.escalated': { enabled: false },
                    },
                },
            }),
        ])
        const { dispatcher } = makeDispatcher(repository)

        const outcome = await Effect.runPromise(
            dispatcher.deliverToChannel({
                channelId: 'channel-1',
                eventId: '44444444-4444-4444-8444-444444444444',
                incidentId: null,
                message: {
                    eventId: 'ignored',
                    eventType: 'on_call.escalated',
                    severity: 'critical',
                    title: 'Escalation',
                    body: 'No acknowledgement',
                    resourceKey: 'incident:1',
                    projectId: null,
                    occurredAt: NOW.toISOString(),
                    link: null,
                },
            })
        )

        expect(outcome.delivered).toBe(false)
        expect(outcome.error).toContain('muted')
        expect([...deliveries.values()][0]?.status).toBe('suppressed')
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

    it('records a gone destination without re-queuing the event', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const adapters = new ChannelAdapterRegistry.live()
        Effect.runSync(
            adapters.register({
                kind: 'slack',
                send: () =>
                    Effect.succeed({
                        delivered: false,
                        gone: true,
                        error: 'push service answered 410',
                    }),
            })
        )
        const dispatcher = new NotificationDispatcher.live(
            repository,
            adapters,
            15 * 60 * 1000,
            () => NOW.getTime()
        )

        const result = await Effect.runPromise(
            dispatcher.handle(event()).pipe(Effect.exit)
        )

        // The row is kept as evidence, but a dead destination is not retried forever.
        expect(result._tag).toBe('Success')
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

    it('reports the real outcome of a test send', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher } = makeDispatcher(repository, false)

        const outcome = await Effect.runPromise(
            dispatcher.testChannel('channel-1')
        )

        expect(outcome.delivered).toBe(false)
    })

    it('passes the one-attempt send budget to the adapter on a test', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository, true, 25)

        await Effect.runPromise(dispatcher.testChannel('channel-1'))

        expect(send.mock.calls[0]?.[2]).toEqual({
            maxAttempts: 1,
            budgetMs: 25,
        })
    })

    it('cuts off a never-settling adapter and writes exactly one failed row', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const adapters = new ChannelAdapterRegistry.live()
        Effect.runSync(
            adapters.register({
                kind: 'slack',
                // An adapter whose Effect never completes on its own: only the
                // dispatcher's backstop can turn it into an answer.
                send: () => Effect.never,
            })
        )
        const dispatcher = new NotificationDispatcher.live(
            repository,
            adapters,
            15 * 60 * 1000,
            () => NOW.getTime(),
            25
        )

        const outcome = await Effect.runPromise(
            dispatcher.testChannel('channel-1')
        )

        expect(outcome).toEqual({
            delivered: false,
            error: 'test timed out after 25ms',
            attempts: 1,
        })
        const rows = [...deliveries.values()]
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ status: 'failed', attempts: 1 })
    })

    it('does not write a second row when an interrupted adapter answers later', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const adapters = new ChannelAdapterRegistry.live()
        // `Effect.promise` cannot be cancelled by fiber interruption: the promise
        // keeps running and settles after the dispatcher already answered.
        const deferred: { resolve: (outcome: DeliveryOutcome) => void } = {
            resolve: () => undefined,
        }
        const pending = new Promise<DeliveryOutcome>((resolve) => {
            deferred.resolve = resolve
        })
        Effect.runSync(
            adapters.register({
                kind: 'slack',
                send: () => Effect.promise(() => pending),
            })
        )
        const dispatcher = new NotificationDispatcher.live(
            repository,
            adapters,
            15 * 60 * 1000,
            () => NOW.getTime(),
            25
        )

        const outcome = await Effect.runPromise(
            dispatcher.testChannel('channel-1')
        )

        expect(outcome.delivered).toBe(false)
        expect([...deliveries.values()]).toHaveLength(1)

        // Settle the abandoned promise: nothing may observe it a second time.
        deferred.resolve({ delivered: true })
        await pending
        await new Promise<void>((resolve) => {
            setTimeout(resolve, 0)
        })
        expect([...deliveries.values()]).toHaveLength(1)
    })

    it('delivers one escalation message outside the incident cooldown', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(repository)

        const outcome = await Effect.runPromise(
            dispatcher.deliverToChannel({
                channelId: 'channel-1',
                eventId: '66666666-6666-4666-8666-666666666666',
                incidentId: null,
                message: {
                    eventId: 'ignored-by-the-delivery',
                    eventType: 'service.down',
                    severity: 'critical',
                    title: 'Escalation',
                    body: 'No acknowledgement',
                    resourceKey: 'service:api',
                    projectId: null,
                    occurredAt: NOW.toISOString(),
                    link: null,
                },
            })
        )

        expect(outcome.delivered).toBe(true)
        expect(send).toHaveBeenCalledTimes(1)
        expect([...deliveries.values()][0]?.status).toBe('delivered')
    })

    it('records a disabled channel as a failed escalation attempt', async () => {
        const { repository, deliveries } = makeRepository([
            channel({ enabled: false }),
        ])
        const { dispatcher, send } = makeDispatcher(repository)

        const outcome = await Effect.runPromise(
            dispatcher.deliverToChannel({
                channelId: 'channel-1',
                eventId: '77777777-7777-4777-8777-777777777777',
                incidentId: null,
                message: {
                    eventId: 'ignored-by-the-delivery',
                    eventType: 'service.down',
                    severity: 'critical',
                    title: 'Escalation',
                    body: 'No acknowledgement',
                    resourceKey: 'service:api',
                    projectId: null,
                    occurredAt: NOW.toISOString(),
                    link: null,
                },
            })
        )

        expect(outcome.delivered).toBe(false)
        expect(send).not.toHaveBeenCalled()
        expect([...deliveries.values()][0]?.status).toBe('failed')
    })

    it('fires a mesh link alert once and resolves it when the link returns', async () => {
        const { repository, incidents, deliveries } = makeRepository([
            channel(),
        ])
        const { dispatcher, send } = makeDispatcher(repository)
        const link = {
            aggregateType: 'mesh-link',
            aggregateId: 'member-b',
            payload: {
                memberId: 'member-b',
                name: 'member-b',
                health: 'down',
                latestHandshakeAt: null,
            },
        }

        await Effect.runPromise(
            dispatcher.handle(event({ ...link, eventType: 'mesh.link.down' }))
        )
        await Effect.runPromise(
            dispatcher.handle(
                event({
                    ...link,
                    eventId: '44444444-4444-4444-8444-444444444444',
                    eventType: 'mesh.link.up',
                    payload: { ...link.payload, health: 'fresh' },
                })
            )
        )

        expect(send).toHaveBeenCalledTimes(2)
        expect(incidents[0]?.state).toBe('resolved')
        expect([...deliveries.values()].map(({ status }) => status)).toEqual([
            'delivered',
            'delivered',
        ])
    })

    it('resolves a certificate expiry alert when the certificate is renewed', async () => {
        const { repository, incidents, deliveries } = makeRepository([
            channel(),
        ])
        const { dispatcher, send } = makeDispatcher(repository)
        const certificate = {
            aggregateType: 'certificate',
            aggregateId: 'cert-1',
            payload: { host: 'app.example.com', status: 'expiring' },
        }

        await Effect.runPromise(
            dispatcher.handle(
                event({ ...certificate, eventType: 'certificate.expiring' })
            )
        )
        await Effect.runPromise(
            dispatcher.handle(
                event({
                    ...certificate,
                    eventId: '55555555-5555-4555-8555-555555555555',
                    eventType: 'certificate.renewed',
                    payload: { host: 'app.example.com', status: 'valid' },
                })
            )
        )

        expect(send).toHaveBeenCalledTimes(2)
        expect(incidents[0]?.state).toBe('resolved')
        expect([...deliveries.values()].map(({ status }) => status)).toEqual([
            'delivered',
            'delivered',
        ])
    })

    it('suppresses every channel inside a maintenance window', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                maintenance: evaluation(true, [
                    {
                        id: 'maintenance-1',
                        name: 'Migration',
                        scope: 'platform',
                        projectId: null,
                        serviceId: null,
                        nodeId: null,
                        scheduleKind: 'recurring',
                        startsAt: null,
                        endsAt: null,
                        days: [],
                        from: '00:00',
                        to: '00:00',
                        timezone: 'UTC',
                        suppressNotifications: true,
                        deploymentAction: 'allow',
                        enabled: true,
                    },
                ]),
            })
        )

        await Effect.runPromise(dispatcher.handle(event()))

        expect(send).not.toHaveBeenCalled()
        expect([...deliveries.values()][0]?.status).toBe('suppressed')
    })

    it('suppresses every channel inside an ad-hoc silence and records why', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            null,
            makeAlerts(
                true,
                "silence 'Working on it' (database migration) until 2026-11-16T11:00:00.000Z"
            )
        )

        await Effect.runPromise(dispatcher.handle(event()))

        expect(send).not.toHaveBeenCalled()
        expect([...deliveries.values()][0]).toMatchObject({
            status: 'suppressed',
            error: expect.stringContaining("silence 'Working on it'"),
        })
    })

    it('delivers to a person whose preference plan is immediate', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const personal = channel({
            id: 'personal-channel',
            name: 'user-email:user-1',
            kind: 'email',
            target: null,
            config: { recipients: ['person@example.com'] },
        })
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                targets: [
                    {
                        userId: 'user-1',
                        email: 'person@example.com',
                        channel: personal,
                        plan: { kind: 'immediate', dueAt: NOW },
                    },
                ],
            })
        )

        await Effect.runPromise(dispatcher.handle(event()))

        expect(send).toHaveBeenCalledTimes(2)
        expect(
            [...deliveries.keys()].some((key) =>
                key.endsWith(':personal-channel')
            )
        ).toBe(true)
    })

    it('queues a quiet-hours plan instead of sending it', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const personal = channel({
            id: 'personal-channel',
            name: 'user-email:user-1',
            kind: 'email',
            target: null,
            config: { recipients: ['person@example.com'] },
        })
        const enqueued: unknown[] = []
        const dueAt = new Date('2026-11-16T11:00:00.000Z')
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                enqueued,
                targets: [
                    {
                        userId: 'user-1',
                        email: 'person@example.com',
                        channel: personal,
                        plan: {
                            kind: 'held',
                            reason: 'quiet_hours',
                            dueAt,
                        },
                    },
                ],
            })
        )

        await Effect.runPromise(dispatcher.handle(event()))

        // Only the shared channel was sent to; the personal event is queued.
        expect(send).toHaveBeenCalledTimes(1)
        expect(enqueued).toHaveLength(1)
        expect(
            [...deliveries.values()].some(
                (row) => row.channelId === 'personal-channel'
            )
        ).toBe(true)
    })

    it('writes one suppression ledger row per decision, not per channel', async () => {
        const { repository, deliveries } = makeRepository([
            channel(),
            channel({ id: 'channel-2' }),
        ])
        const suppressions: unknown[] = []
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                maintenance: evaluation(true, [suppressionWindow]),
                suppressions,
            })
        )

        await Effect.runPromise(dispatcher.handle(event()))

        expect(send).not.toHaveBeenCalled()
        expect(
            [...deliveries.values()].every((row) => row.status === 'suppressed')
        ).toBe(true)
        expect(suppressions).toHaveLength(1)
        expect(suppressions[0]).toMatchObject({
            windowId: 'maintenance-1',
            windowName: 'Migration',
            eventType: 'service.down',
            category: 'fault',
            scope: 'platform',
            suppressed: true,
            reason: "maintenance window 'Migration' suppresses notifications",
        })
    })

    it('delivers a hard failure during a window and records suppressed:false', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const suppressions: unknown[] = []
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                maintenance: evaluation(true, [suppressionWindow]),
                suppressions,
            })
        )

        await Effect.runPromise(
            dispatcher.dispatchAlert({
                message: {
                    eventId: '77777777-7777-4777-8777-777777777777',
                    eventType: 'on_call.escalated',
                    severity: 'critical',
                    title: 'Escalation',
                    body: 'No acknowledgement',
                    resourceKey: 'incident:1',
                    projectId: null,
                    occurredAt: NOW.toISOString(),
                    link: null,
                },
            })
        )

        expect(send).toHaveBeenCalledTimes(1)
        expect([...deliveries.values()][0]?.status).toBe('delivered')
        expect(suppressions).toHaveLength(1)
        expect(suppressions[0]).toMatchObject({
            eventType: 'on_call.escalated',
            category: 'hard',
            suppressed: false,
            reason: expect.stringContaining(
                "hard failure 'on_call.escalated' is not suppressible during maintenance window 'Migration'"
            ),
        })
    })

    it('delivers an unknown event type during a window (default deny suppression)', async () => {
        const { repository } = makeRepository([channel()])
        const suppressions: unknown[] = []
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                maintenance: evaluation(true, [suppressionWindow]),
                suppressions,
            })
        )

        await Effect.runPromise(
            dispatcher.dispatchAlert({
                message: {
                    eventId: '88888888-8888-4888-8888-888888888888',
                    eventType: 'mystery.event',
                    severity: 'critical',
                    title: 'Mystery',
                    body: 'Unknown shape',
                    resourceKey: 'incident:2',
                    projectId: null,
                    occurredAt: NOW.toISOString(),
                    link: null,
                },
            })
        )

        expect(send).toHaveBeenCalledTimes(1)
        expect(suppressions[0]).toMatchObject({
            category: 'unknown',
            suppressed: false,
            reason: expect.stringContaining(
                "unknown failure 'mystery.event' is not suppressible"
            ),
        })
    })

    it('still delivers when the suppression ledger write fails', async () => {
        const { repository } = makeRepository([channel()])
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                maintenance: evaluation(true, [suppressionWindow]),
                ledgerFails: true,
            })
        )

        await Effect.runPromise(
            dispatcher.dispatchAlert({
                message: {
                    eventId: '99999999-9999-4999-8999-999999999999',
                    eventType: 'approval.expiring',
                    severity: 'critical',
                    title: 'Approval expiring',
                    body: 'Decide soon',
                    resourceKey: 'approval:1',
                    projectId: null,
                    occurredAt: NOW.toISOString(),
                    link: null,
                },
            })
        )

        expect(send).toHaveBeenCalledTimes(1)
    })

    it('delivers a hard escalation to a channel during a window', async () => {
        const { repository, deliveries } = makeRepository([channel()])
        const suppressions: unknown[] = []
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                maintenance: evaluation(true, [suppressionWindow]),
                suppressions,
            })
        )

        const outcome = await Effect.runPromise(
            dispatcher.deliverToChannel({
                channelId: 'channel-1',
                eventId: '12121212-1212-4212-8212-121212121212',
                incidentId: null,
                message: {
                    eventId: 'ignored',
                    eventType: 'on_call.escalated',
                    severity: 'critical',
                    title: 'Escalation',
                    body: 'No acknowledgement',
                    resourceKey: 'incident:1',
                    projectId: null,
                    occurredAt: NOW.toISOString(),
                    link: null,
                },
            })
        )

        expect(outcome.delivered).toBe(true)
        expect(send).toHaveBeenCalledTimes(1)
        expect([...deliveries.values()][0]?.status).toBe('delivered')
        expect(suppressions).toHaveLength(1)
        expect(suppressions[0]).toMatchObject({
            category: 'hard',
            suppressed: false,
        })
    })
})

describe('NotificationDispatcher runbook dispatch hook', () => {
    const alertMessage = (
        overrides: Partial<NotificationMessage> = {}
    ): NotificationMessage => ({
        eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        eventType: 'platform.health.down',
        severity: 'critical',
        title: 'CPU high',
        body: 'cpu.percent is 95',
        resourceKey: 'metric-rule:rule-1',
        projectId: 'project-1',
        occurredAt: NOW.toISOString(),
        link: null,
        ...overrides,
    })

    it('triggers once with the resource key and delivery scope on a new alert', async () => {
        const { repository } = makeRepository([channel()])
        const triggerRunbooks = vi.fn((_input: unknown) => Effect.void)
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            null,
            null,
            triggerRunbooks as RunbookIncidentTrigger
        )
        const message = alertMessage()

        await Effect.runPromise(
            dispatcher.dispatchAlert({
                message,
                projectId: 'project-1',
                serviceId: 'service-1',
            })
        )

        expect(send).toHaveBeenCalledTimes(1)
        expect(triggerRunbooks).toHaveBeenCalledTimes(1)
        expect(triggerRunbooks).toHaveBeenCalledWith({
            trigger: 'alert',
            dedupeKey: 'metric-rule:rule-1',
            reason: 'CPU high: cpu.percent is 95',
            eventType: 'platform.health.down',
            eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            projectId: 'project-1',
            serviceId: 'service-1',
        })
    })

    it('maps incident-prefixed events to the incident trigger', async () => {
        const { repository } = makeRepository([channel()])
        const triggerRunbooks = vi.fn((_input: unknown) => Effect.void)
        const { dispatcher } = makeDispatcher(
            repository,
            true,
            undefined,
            null,
            null,
            triggerRunbooks as RunbookIncidentTrigger
        )

        await Effect.runPromise(
            dispatcher.dispatchAlert({
                message: alertMessage({
                    eventType: 'incident.opened',
                    resourceKey: 'incident:1',
                }),
            })
        )

        expect(triggerRunbooks).toHaveBeenCalledWith(
            expect.objectContaining({
                trigger: 'incident',
                dedupeKey: 'incident:1',
            })
        )
    })

    it('never triggers on a recovery event', async () => {
        const { repository } = makeRepository([channel()])
        const triggerRunbooks = vi.fn((_input: unknown) => Effect.void)
        const { dispatcher } = makeDispatcher(
            repository,
            true,
            undefined,
            null,
            null,
            triggerRunbooks as RunbookIncidentTrigger
        )

        await Effect.runPromise(
            dispatcher.dispatchAlert({
                message: alertMessage({
                    eventType: 'platform.health.up',
                    severity: 'resolved',
                    resourceKey: 'metric-rule:rule-1',
                }),
            })
        )

        expect(triggerRunbooks).not.toHaveBeenCalled()
    })

    it('does not trigger again when every accepting channel already has an open incident', async () => {
        const { repository, incidents } = makeRepository([channel()])
        const triggerRunbooks = vi.fn((_input: unknown) => Effect.void)
        const { dispatcher } = makeDispatcher(
            repository,
            true,
            undefined,
            null,
            null,
            triggerRunbooks as RunbookIncidentTrigger
        )
        const message = alertMessage()

        await Effect.runPromise(dispatcher.dispatchAlert({ message }))
        await Effect.runPromise(
            dispatcher.dispatchAlert({
                message: {
                    ...message,
                    eventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                    occurredAt: NOW.toISOString(),
                },
            })
        )

        expect(incidents).toHaveLength(1)
        expect(triggerRunbooks).toHaveBeenCalledTimes(1)
    })

    it('does not trigger when maintenance suppresses the alert', async () => {
        const { repository } = makeRepository([channel()])
        const triggerRunbooks = vi.fn((_input: unknown) => Effect.void)
        const { dispatcher } = makeDispatcher(
            repository,
            true,
            undefined,
            makeControl({
                maintenance: evaluation(true, [suppressionWindow]),
            }),
            null,
            triggerRunbooks as RunbookIncidentTrigger
        )

        await Effect.runPromise(
            dispatcher.dispatchAlert({ message: alertMessage() })
        )

        expect(triggerRunbooks).not.toHaveBeenCalled()
    })

    it('does not trigger when an ad-hoc silence suppresses the alert', async () => {
        const { repository } = makeRepository([channel()])
        const triggerRunbooks = vi.fn((_input: unknown) => Effect.void)
        const { dispatcher } = makeDispatcher(
            repository,
            true,
            undefined,
            null,
            makeAlerts(true, 'silenced by operator'),
            triggerRunbooks as RunbookIncidentTrigger
        )

        await Effect.runPromise(
            dispatcher.dispatchAlert({ message: alertMessage() })
        )

        expect(triggerRunbooks).not.toHaveBeenCalled()
    })

    it('logs a hook defect and still delivers the notification', async () => {
        const { repository } = makeRepository([channel()])
        const triggerRunbooks = vi.fn((_input: unknown) =>
            Effect.die(new Error('runbook dispatch exploded'))
        )
        const { dispatcher, send } = makeDispatcher(
            repository,
            true,
            undefined,
            null,
            null,
            triggerRunbooks as RunbookIncidentTrigger
        )

        const logged = await captureWarnings(
            dispatcher.dispatchAlert({ message: alertMessage() })
        )

        expect(send).toHaveBeenCalledTimes(1)
        expect(logged.join('\n')).toContain('runbook trigger')
        expect(logged.join('\n')).toContain('runbook dispatch exploded')
    })
})
