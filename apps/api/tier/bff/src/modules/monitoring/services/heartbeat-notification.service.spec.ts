import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    NotificationDispatchFailed,
    NotificationDispatcher,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    NotificationChannelRow,
    NotificationMessage,
} from '@deployer/shared/core/modules/notifications/index'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { HeartbeatNotificationChannelUnavailableError } from '../monitoring.errors'
import { HeartbeatMonitorRepository } from '../repositories/heartbeat-monitor.repository'
import { HeartbeatNotificationLedgerRepository } from '../repositories/heartbeat-notification.repository'
import {
    HEARTBEAT_NOTIFICATION_MANUAL_PATH,
    heartbeatDeliveryEventId,
} from '../rules/heartbeat-notification.rules'

import { HeartbeatNotificationService } from './heartbeat-notification.service'

import type { PlatformAuditEventInput } from '../../platform-audit/services/platform-audit.service'
import type { HeartbeatNotificationEvent } from '../heartbeat-notification.port'
import type { HeartbeatNotificationServiceOptions } from './heartbeat-notification.service'
import type { HeartbeatMonitorRecord } from '../repositories/heartbeat-monitor.repository'
import type {
    HeartbeatNotificationDeliveryRecord,
    HeartbeatNotificationLedgerRepositoryShape,
    HeartbeatNotificationRouteRecord,
} from '../repositories/heartbeat-notification.repository'



const ORG = currentOrganizationId()
const OTHER_ORG = 'foreign-org'
const NOW = new Date('2026-12-16T12:00:00.000Z')
const MONITOR_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const SERVICE_ID = '44444444-4444-4444-8444-444444444444'
const CHANNEL_A = '55555555-5555-4555-8555-555555555555'
const CHANNEL_B = '66666666-6666-4666-8666-666666666666'
const ROUTE_ID = '77777777-7777-4777-8777-777777777777'

type TestRequirements =
    | HeartbeatNotificationLedgerRepository
    | HeartbeatMonitorRepository
    | NotificationRepository
    | NotificationDispatcher
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

function channelRow(
    overrides: Partial<NotificationChannelRow> = {}
): NotificationChannelRow {
    return {
        id: CHANNEL_A,
        scope: 'platform',
        projectId: null,
        kind: 'webhook',
        name: 'Ops webhook',
        target: 'https://hooks.example.test/deployer',
        signingSecret: null,
        secrets: null,
        config: {},
        eventTypes: [],
        enabled: true,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function routeRow(
    overrides: Partial<HeartbeatNotificationRouteRecord> = {}
): HeartbeatNotificationRouteRecord {
    return {
        id: ROUTE_ID,
        name: 'Heartbeat pages',
        description: null,
        enabled: true,
        scope: 'platform',
        projectId: null,
        serviceId: null,
        environmentId: null,
        eventTypes: ['heartbeat.late', 'heartbeat.down', 'heartbeat.recovered'],
        severities: ['warning', 'critical', 'resolved'],
        channelIds: [CHANNEL_A],
        cooldownSeconds: 900,
        escalationPolicyId: null,
        acknowledgeWithinMinutes: 0,
        digestWindowMinutes: 0,
        createdBy: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function monitorRow(
    overrides: Partial<HeartbeatMonitorRecord> = {}
): HeartbeatMonitorRecord {
    return {
        id: MONITOR_ID,
        organizationId: ORG,
        projectId: PROJECT_ID,
        serviceId: SERVICE_ID,
        name: 'Backup job',
        description: '',
        expectedIntervalSeconds: 60,
        graceSeconds: 30,
        tokenHash: 'a'.repeat(64),
        state: 'healthy',
        status: 'active',
        pausedAt: null,
        revokedAt: null,
        lastPingAt: NOW,
        lastStateChangedAt: NOW,
        createdBy: 'user-1',
        updatedBy: 'user-1',
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function event(
    overrides: Partial<HeartbeatNotificationEvent> = {}
): HeartbeatNotificationEvent {
    return {
        eventId: EVENT_ID,
        monitorId: MONITOR_ID,
        organizationId: ORG,
        name: 'Backup job',
        projectId: PROJECT_ID,
        serviceId: SERVICE_ID,
        kind: 'down',
        previousState: 'late',
        nextState: 'down',
        occurredAt: NOW,
        expectedIntervalSeconds: 60,
        graceSeconds: 30,
        lastPingAt: new Date(NOW.getTime() - 90_000),
        source: 'heartbeat-evaluator',
        ...overrides,
    }
}

type DeliveryPlan =
    | { readonly delivered: true; readonly statusCode?: number }
    | {
          readonly delivered: false
          readonly error: string
          readonly statusCode?: number
          readonly fail?: boolean
      }

function makeWorld(
    seed: {
        readonly routes?: readonly HeartbeatNotificationRouteRecord[]
        readonly channels?: readonly NotificationChannelRow[]
        readonly monitors?: readonly HeartbeatMonitorRecord[]
    } = {}
) {
    const routes = [...(seed.routes ?? [routeRow()])]
    const channels = new Map(
        (seed.channels ?? [channelRow()]).map((row) => [row.id, { ...row }])
    )
    const monitors = (seed.monitors ?? [monitorRow()]).map((row) => ({
        ...row,
    }))
    const deliveries: HeartbeatNotificationDeliveryRecord[] = []
    const recorded = new Map<string, 'delivered' | 'failed' | 'suppressed'>()
    const plans = new Map<string, DeliveryPlan>()
    const audits: PlatformAuditEventInput[] = []
    let sequence = 0

    const findDeliveryRow = (id: string) =>
        deliveries.find((row) => row.id === id)
    const ownerMatches = (
        row: HeartbeatNotificationDeliveryRecord,
        owner?: string
    ) => owner === undefined || row.claimOwner === owner

    const ledger = {
        listEnabledRoutesForMonitor: vi.fn(
            (): ReturnType<
                HeartbeatNotificationLedgerRepositoryShape['listEnabledRoutesForMonitor']
            > => Effect.succeed(routes.map((row) => ({ ...row })))
        ),
        ensureDelivery: vi.fn(
            (
                input: Parameters<
                    HeartbeatNotificationLedgerRepositoryShape['ensureDelivery']
                >[0]
            ) => {
                const existing = deliveries.find(
                    (row) =>
                        row.eventId === input.eventId &&
                        row.channelId === input.channelId
                )
                if (existing !== undefined) {
                    return Effect.succeed({
                        row: { ...existing },
                        created: false,
                    })
                }
                sequence += 1
                const row: HeartbeatNotificationDeliveryRecord = {
                    id: `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
                    organizationId: input.organizationId,
                    monitorId: input.monitorId,
                    eventId: input.eventId,
                    deliveryEventId: input.deliveryEventId,
                    kind: input.kind,
                    channelId: input.channelId,
                    routeId: input.routeId,
                    title: input.title,
                    body: input.body,
                    link: input.link,
                    status: input.status ?? 'pending',
                    attempts: input.attempts ?? 0,
                    nextAttemptAt: input.nextAttemptAt ?? null,
                    claimOwner: null,
                    claimExpiresAt: null,
                    lastError: input.lastError ?? null,
                    statusCode: input.statusCode ?? null,
                    deliveredAt: input.deliveredAt ?? null,
                    occurredAt: input.occurredAt,
                    createdAt: NOW,
                    updatedAt: NOW,
                }
                deliveries.push(row)
                return Effect.succeed({ row: { ...row }, created: true })
            }
        ),
        findDelivery: vi.fn((eventId: string, channelId: string | null) => {
            const row = deliveries.find(
                (candidate) =>
                    candidate.eventId === eventId &&
                    candidate.channelId === channelId
            )
            return Effect.succeed(row === undefined ? null : { ...row })
        }),
        markDeliveryDelivered: vi.fn(
            (
                id: string,
                input: {
                    at: Date
                    attempts: number
                    statusCode?: number | null
                    owner?: string
                }
            ) => {
                const row = findDeliveryRow(id)
                if (row === undefined || !ownerMatches(row, input.owner))
                    return Effect.void
                row.status = 'delivered'
                row.attempts = input.attempts
                row.statusCode = input.statusCode ?? null
                row.lastError = null
                row.nextAttemptAt = null
                row.deliveredAt = input.at
                row.claimOwner = null
                row.claimExpiresAt = null
                row.updatedAt = input.at
                return Effect.void
            }
        ),
        markDeliveryFailed: vi.fn(
            (
                id: string,
                input: {
                    at: Date
                    attempts: number
                    lastError?: string | null
                    nextAttemptAt?: Date | null
                    statusCode?: number | null
                    owner?: string
                }
            ) => {
                const row = findDeliveryRow(id)
                if (row === undefined || !ownerMatches(row, input.owner))
                    return Effect.void
                row.status = 'failed'
                row.attempts = input.attempts
                row.nextAttemptAt = input.nextAttemptAt ?? null
                row.lastError = input.lastError ?? null
                row.statusCode = input.statusCode ?? null
                row.claimOwner = null
                row.claimExpiresAt = null
                row.updatedAt = input.at
                return Effect.void
            }
        ),
        markDeliverySuppressed: vi.fn(
            (
                id: string,
                input: {
                    at: Date
                    attempts: number
                    lastError?: string | null
                    owner?: string
                }
            ) => {
                const row = findDeliveryRow(id)
                if (row === undefined || !ownerMatches(row, input.owner))
                    return Effect.void
                row.status = 'suppressed'
                row.attempts = input.attempts
                row.nextAttemptAt = null
                row.lastError = input.lastError ?? null
                row.claimOwner = null
                row.claimExpiresAt = null
                row.updatedAt = input.at
                return Effect.void
            }
        ),
        markDeliveryNotConfigured: vi.fn(
            (
                id: string,
                input: { at: Date; error: string; owner?: string }
            ) => {
                const row = findDeliveryRow(id)
                if (row === undefined || !ownerMatches(row, input.owner))
                    return Effect.void
                row.status = 'not_configured'
                row.nextAttemptAt = null
                row.lastError = input.error
                row.claimOwner = null
                row.claimExpiresAt = null
                row.updatedAt = input.at
                return Effect.void
            }
        ),
        releaseDeliveryClaim: vi.fn((id: string, owner: string) => {
            const row = findDeliveryRow(id)
            if (row?.claimOwner === owner) {
                row.claimOwner = null
                row.claimExpiresAt = null
            }
            return Effect.void
        }),
        claimDueDeliveries: vi.fn(
            (input: {
                owner: string
                at: Date
                limit: number
                claimTtlMs: number
            }) => {
                const due = deliveries
                    .filter(
                        (row) =>
                            (row.status === 'pending' ||
                                row.status === 'failed') &&
                            row.nextAttemptAt !== null &&
                            row.nextAttemptAt.getTime() <= input.at.getTime() &&
                            row.channelId !== null &&
                            row.kind !== 'test' &&
                            (row.claimExpiresAt === null ||
                                row.claimExpiresAt.getTime() <=
                                    input.at.getTime())
                    )
                    .slice(0, input.limit)
                for (const row of due) {
                    row.claimOwner = input.owner
                    row.claimExpiresAt = new Date(
                        input.at.getTime() + input.claimTtlMs
                    )
                }
                return Effect.succeed(
                    due.map((row) => {
                        const monitor = monitors.find(
                            (candidate) => candidate.id === row.monitorId
                        )
                        return {
                            ...row,
                            monitorName: monitor?.name ?? 'Heartbeat monitor',
                            projectId: monitor?.projectId ?? null,
                            serviceId: monitor?.serviceId ?? null,
                        }
                    })
                )
            }
        ),
        listDeliveriesForMonitor: vi.fn((monitorId: string, limit: number) => {
            const organizationId = currentOrganizationId()
            return Effect.succeed(
                deliveries
                    .filter(
                        (row) =>
                            row.organizationId === organizationId &&
                            row.monitorId === monitorId
                    )
                    .slice()
                    .sort(
                        (left, right) =>
                            right.createdAt.getTime() -
                                left.createdAt.getTime() ||
                            right.id.localeCompare(left.id)
                    )
                    .slice(0, limit)
                    .map((row) => ({ ...row }))
            )
        }),
    }

    const monitorRepo = {
        findById: vi.fn((id: string) =>
            Effect.succeed(
                (() => {
                    const row = monitors.find(
                        (candidate) =>
                            candidate.id === id &&
                            candidate.organizationId === currentOrganizationId()
                    )
                    return row === undefined ? null : { ...row }
                })()
            )
        ),
    }

    const notificationRepo = {
        findChannel: vi.fn((id: string) => {
            const row = channels.get(id)
            return Effect.succeed(row === undefined ? null : { ...row })
        }),
        findDelivery: vi.fn((eventId: string, channelId: string) => {
            const status = recorded.get(`${eventId}:${channelId}`)
            return Effect.succeed(status === undefined ? null : { status })
        }),
    }

    const deliverToChannel = vi.fn(
        (input: {
            channelId: string
            eventId: string
            message: NotificationMessage
        }) => {
            const plan = plans.get(input.channelId) ?? {
                delivered: true as const,
                statusCode: 200,
            }
            const key = `${input.eventId}:${input.channelId}`
            if (plan.delivered) {
                recorded.set(key, 'delivered')
                return Effect.succeed({
                    delivered: true,
                    statusCode: plan.statusCode,
                    attempts: 1,
                })
            }
            const suppressed =
                plan.error.includes('muted') ||
                plan.error.includes('suppressed')
            recorded.set(key, suppressed ? 'suppressed' : 'failed')
            if (plan.fail === true) {
                return Effect.fail(
                    new NotificationDispatchFailed({
                        channelId: input.channelId,
                        eventId: input.eventId,
                        reason: plan.error,
                    })
                )
            }
            return Effect.succeed({
                delivered: false,
                error: plan.error,
                statusCode: plan.statusCode,
                attempts: 1,
            })
        }
    )

    const audit = {
        recordQuietly: vi.fn((input: PlatformAuditEventInput) => {
            audits.push(input)
            return Effect.void
        }),
    }

    const ledgerService =
        ledger as unknown as HeartbeatNotificationLedgerRepository
    return {
        routes,
        channels,
        monitors,
        deliveries,
        plans,
        audits,
        ledger,
        monitorRepo,
        notificationRepo,
        dispatcher: { deliverToChannel },
        audit,
        services: {
            ledger: ledgerService,
            monitor: monitorRepo,
            notification: notificationRepo,
            dispatcher: { deliverToChannel },
            audit,
        },
    }
}

function provide(
    world: ReturnType<typeof makeWorld>,
    options: HeartbeatNotificationServiceOptions = {}
) {
    const service = new HeartbeatNotificationService.live({
        now: () => NOW,
        ...options,
    })
    const run = <A, E>(effect: Effect.Effect<A, E, TestRequirements>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    HeartbeatNotificationLedgerRepository,
                    world.services.ledger as never
                ),
                Effect.provideService(
                    HeartbeatMonitorRepository,
                    world.services.monitor as never
                ),
                Effect.provideService(
                    NotificationRepository,
                    world.services.notification as never
                ),
                Effect.provideService(
                    NotificationDispatcher,
                    world.services.dispatcher as never
                ),
                Effect.provideService(
                    PlatformAuditService,
                    world.services.audit as never
                ),
                Effect.provideService(PlatformAuditRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
    return { service, run }
}

describe('HeartbeatNotificationService transitions', () => {
    it('persists not_configured and refuses with notification-route when no route matches', async () => {
        const world = makeWorld({ routes: [] })
        const { service, run } = provide(world)
        const outcome = await run(service.notify(event()))
        expect(outcome).toMatchObject({
            status: 'refused',
            dependency: 'notification-route',
            counts: {
                delivered: 0,
                failed: 0,
                pending: 0,
                suppressed: 0,
                notConfigured: 1,
            },
        })
        expect(outcome.reason).toContain(HEARTBEAT_NOTIFICATION_MANUAL_PATH)
        expect(world.dispatcher.deliverToChannel).not.toHaveBeenCalled()
        expect(world.deliveries).toHaveLength(1)
        expect(world.deliveries[0]).toMatchObject({
            eventId: EVENT_ID,
            channelId: null,
            status: 'not_configured',
            deliveryEventId: heartbeatDeliveryEventId(EVENT_ID, null),
        })
        expect(world.audits).toHaveLength(1)
        expect(world.audits[0]).toMatchObject({
            actorLabel: 'system:heartbeat-evaluator',
            action: 'heartbeat.notification.outcome',
            resourceType: 'heartbeat_monitor',
            resourceId: MONITOR_ID,
        })
        expect(world.audits[0]?.summary).toContain('notification-route')
    })

    it('marks a routed but missing/unconfigured channel not_configured and never sends', async () => {
        const missing = makeWorld({ channels: [] })
        const missingRun = provide(missing)
        const missingOutcome = await missingRun.run(
            missingRun.service.notify(event())
        )
        expect(missingOutcome).toMatchObject({
            status: 'refused',
            dependency: 'notification-route',
        })
        expect(missing.dispatcher.deliverToChannel).not.toHaveBeenCalled()
        expect(missing.deliveries[0]).toMatchObject({
            channelId: CHANNEL_A,
            status: 'not_configured',
        })

        const unconfigured = makeWorld({
            channels: [channelRow({ target: null })],
        })
        const unconfiguredRun = provide(unconfigured)
        const outcome = await unconfiguredRun.run(
            unconfiguredRun.service.notify(event())
        )
        expect(outcome.status).toBe('refused')
        expect(outcome.reason).toContain('Not configured')
        expect(unconfigured.dispatcher.deliverToChannel).not.toHaveBeenCalled()
        expect(unconfigured.deliveries[0]?.status).toBe('not_configured')
    })

    it('delivers late/down/recovered with deterministic ids and audits the right system actor', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const kinds = [
            {
                kind: 'late' as const,
                eventType: 'heartbeat.late',
                source: 'heartbeat-evaluator' as const,
            },
            {
                kind: 'down' as const,
                eventType: 'heartbeat.down',
                source: 'heartbeat-evaluator' as const,
            },
            {
                kind: 'recovered' as const,
                eventType: 'heartbeat.recovered',
                source: 'heartbeat-ping' as const,
            },
        ]
        for (const [index, entry] of kinds.entries()) {
            const eventId = `22222222-2222-4222-8222-${String(index + 1).padStart(12, '0')}`
            const outcome = await run(
                service.notify(
                    event({
                        eventId,
                        kind: entry.kind,
                        previousState:
                            entry.kind === 'recovered' ? 'down' : 'healthy',
                        nextState:
                            entry.kind === 'recovered' ? 'healthy' : entry.kind,
                        source: entry.source,
                    })
                )
            )
            expect(outcome).toMatchObject({
                status: 'delivered',
                dependency: null,
                counts: {
                    delivered: 1,
                    failed: 0,
                    pending: 0,
                    suppressed: 0,
                    notConfigured: 0,
                },
            })
            const call =
                world.dispatcher.deliverToChannel.mock.calls[index]?.[0]
            expect(call?.message.eventType).toBe(entry.eventType)
            expect(call?.eventId).toBe(
                heartbeatDeliveryEventId(eventId, CHANNEL_A)
            )
            expect(world.deliveries[index]).toMatchObject({
                eventId,
                channelId: CHANNEL_A,
                kind: entry.kind,
                status: 'delivered',
                attempts: 1,
            })
        }
        expect(world.audits.map((entry) => entry.actorLabel)).toEqual([
            'system:heartbeat-evaluator',
            'system:heartbeat-evaluator',
            'system:heartbeat-ping',
        ])
        expect(world.audits.map((entry) => entry.action)).toEqual([
            'heartbeat.notification.outcome',
            'heartbeat.notification.outcome',
            'heartbeat.notification.outcome',
        ])

        // A replayed event reuses the delivered row and never sends twice.
        const callsBefore = world.dispatcher.deliverToChannel.mock.calls.length
        const replayed = await run(
            service.notify(
                event({
                    eventId: '22222222-2222-4222-8222-000000000001',
                    kind: 'late',
                    previousState: 'healthy',
                    nextState: 'late',
                    source: 'heartbeat-evaluator',
                })
            )
        )
        expect(replayed.status).toBe('delivered')
        expect(world.dispatcher.deliverToChannel.mock.calls.length).toBe(
            callsBefore
        )
    })

    it('aggregates partial delivery, records failed backoff and retries due rows', async () => {
        const world = makeWorld({
            routes: [
                routeRow({
                    eventTypes: ['heartbeat.down'],
                    severities: ['critical'],
                    channelIds: [CHANNEL_A, CHANNEL_B],
                }),
            ],
            channels: [
                channelRow({ id: CHANNEL_A }),
                channelRow({ id: CHANNEL_B, name: 'Backup webhook' }),
            ],
        })
        world.plans.set(CHANNEL_B, {
            delivered: false,
            error: 'connection refused',
            fail: true,
        })
        const { service, run } = provide(world, {
            baseDelayMs: 1_000,
            maxDelayMs: 5_000,
            maxAttempts: 2,
        })
        const outcome = await run(service.notify(event()))
        expect(outcome.status).toBe('partial')
        expect(outcome.dependency).toBe('heartbeat-notification-transport')
        expect(outcome.counts).toMatchObject({ delivered: 1, failed: 1 })
        const failedRow = world.deliveries.find(
            (row) => row.channelId === CHANNEL_B
        )
        expect(failedRow).toMatchObject({
            status: 'failed',
            attempts: 1,
            lastError: 'connection refused',
        })
        expect(failedRow?.nextAttemptAt?.getTime()).toBe(NOW.getTime() + 1_000)

        // Not due yet: no claim.
        const early = await run(service.retryDue(new Date(NOW.getTime() + 999)))
        expect(early.claimed).toBe(0)

        // Due: retry succeeds and the ledger marks delivered on attempt 2.
        world.plans.set(CHANNEL_B, { delivered: true, statusCode: 204 })
        const retried = await run(
            service.retryDue(new Date(NOW.getTime() + 1_000))
        )
        expect(retried).toMatchObject({
            claimed: 1,
            retried: 1,
            delivered: 1,
            failed: 0,
        })
        expect(
            world.deliveries.find((row) => row.channelId === CHANNEL_B)
        ).toMatchObject({
            status: 'delivered',
            attempts: 2,
            statusCode: 204,
            nextAttemptAt: null,
        })
    })

    it('stops retrying after the bounded attempt budget and leaves the failure visible', async () => {
        const world = makeWorld({
            channels: [channelRow({ id: CHANNEL_A })],
        })
        world.plans.set(CHANNEL_A, {
            delivered: false,
            error: 'still down',
            fail: true,
        })
        const { service, run } = provide(world, {
            baseDelayMs: 1_000,
            maxDelayMs: 5_000,
            maxAttempts: 2,
        })
        await run(service.notify(event()))
        const first = world.deliveries[0]
        expect(first).toMatchObject({
            status: 'failed',
            attempts: 1,
        })
        expect(first?.nextAttemptAt?.getTime()).toBe(NOW.getTime() + 1_000)
        const retried = await run(
            service.retryDue(new Date(NOW.getTime() + 1_000))
        )
        expect(retried).toMatchObject({ claimed: 1, failed: 1 })
        const terminal = world.deliveries[0]
        expect(terminal).toMatchObject({
            status: 'failed',
            attempts: 2,
            nextAttemptAt: null,
            lastError: 'still down',
        })
        const after = await run(
            service.retryDue(new Date(NOW.getTime() + 60_000))
        )
        expect(after.claimed).toBe(0)
    })

    it('records a suppressed delivery as terminal without claiming it for retry', async () => {
        const world = makeWorld()
        world.plans.set(CHANNEL_A, {
            delivered: false,
            error: 'channel is muted for heartbeat.down',
        })
        const { service, run } = provide(world)
        const outcome = await run(service.notify(event()))
        expect(outcome.status).toBe('suppressed')
        expect(world.deliveries[0]).toMatchObject({
            status: 'suppressed',
            nextAttemptAt: null,
        })
        const retried = await run(
            service.retryDue(new Date(NOW.getTime() + 60_000))
        )
        expect(retried.claimed).toBe(0)
    })
})

describe('HeartbeatNotificationService test-send and ledger reads', () => {
    it('persists a real test delivery, audits it and replays the same idempotency key', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const input = {
            actorUserId: 'user-1',
            actorLabel: 'Ada Lovelace',
            monitorId: MONITOR_ID,
            channelId: CHANNEL_A,
            idempotencyKey: 'test-key-1',
        }
        const first = await run(service.testSend(input))
        expect(first).toMatchObject({
            monitorId: MONITOR_ID,
            channelId: CHANNEL_A,
            kind: 'test',
            status: 'delivered',
            attempts: 1,
        })
        expect(world.dispatcher.deliverToChannel).toHaveBeenCalledTimes(1)
        expect(
            world.dispatcher.deliverToChannel.mock.calls[0]?.[0].message
                .eventType
        ).toBe('notification.test')
        expect(world.audits).toHaveLength(1)
        expect(world.audits[0]).toMatchObject({
            actorUserId: 'user-1',
            actorLabel: 'Ada Lovelace',
            action: 'heartbeat.notification.test_sent',
            resourceType: 'heartbeat_monitor',
            resourceId: MONITOR_ID,
        })

        const replay = await run(service.testSend(input))
        expect(replay.id).toBe(first.id)
        expect(replay.status).toBe('delivered')
        expect(world.dispatcher.deliverToChannel).toHaveBeenCalledTimes(1)
        expect(world.deliveries).toHaveLength(1)
    })

    it('refuses a missing, disabled, unconfigured or out-of-scope channel with a typed error', async () => {
        const world = makeWorld({
            channels: [
                channelRow({ id: CHANNEL_A, target: null }),
                channelRow({
                    id: CHANNEL_B,
                    scope: 'project',
                    projectId: '99999999-9999-4999-8999-999999999999',
                }),
            ],
        })
        const { service, run } = provide(world)
        for (const channelId of [
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            CHANNEL_A,
            CHANNEL_B,
        ]) {
            await expect(
                run(
                    service.testSend({
                        actorUserId: 'user-1',
                        actorLabel: 'Ada',
                        monitorId: MONITOR_ID,
                        channelId,
                    })
                )
            ).rejects.toMatchObject({
                _tag: 'HeartbeatNotificationChannelUnavailableError',
                dependency: 'notification-channel',
            })
        }
        expect(world.dispatcher.deliverToChannel).not.toHaveBeenCalled()
        expect(world.deliveries).toEqual([])

        const disabled = makeWorld({
            channels: [channelRow({ enabled: false })],
        })
        const disabledRun = provide(disabled)
        await expect(
            disabledRun.run(
                disabledRun.service.testSend({
                    actorUserId: 'user-1',
                    actorLabel: 'Ada',
                    monitorId: MONITOR_ID,
                    channelId: CHANNEL_A,
                })
            )
        ).rejects.toBeInstanceOf(HeartbeatNotificationChannelUnavailableError)
    })

    it('lists deliveries scoped to the monitor and tenant, refusing cross-tenant reads and sends', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        await run(service.notify(event()))
        const listed = await run(
            service.listDeliveries(MONITOR_ID, { limit: 50 })
        )
        expect(listed.items).toHaveLength(1)
        expect(listed.items[0]).toMatchObject({
            monitorId: MONITOR_ID,
            channelId: CHANNEL_A,
            status: 'delivered',
        })

        await expect(
            runWithTenant(OTHER_ORG, () =>
                run(service.listDeliveries(MONITOR_ID, { limit: 50 }))
            )
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorNotFoundError' })
        await expect(
            runWithTenant(OTHER_ORG, () =>
                run(
                    service.testSend({
                        actorUserId: 'user-other',
                        actorLabel: 'Other',
                        monitorId: MONITOR_ID,
                        channelId: CHANNEL_A,
                    })
                )
            )
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorNotFoundError' })
        expect(world.dispatcher.deliverToChannel).toHaveBeenCalledTimes(1)
    })

    it('does not fail notify when the ledger is unavailable; returns a typed refusal', async () => {
        const world = makeWorld()
        world.ledger.listEnabledRoutesForMonitor.mockImplementationOnce(() =>
            Effect.fail(new StorageFailure({ cause: new Error('db down') }))
        )
        const { service, run } = provide(world)
        const outcome = await run(service.notify(event()))
        expect(outcome).toMatchObject({
            status: 'refused',
            dependency: 'heartbeat-notification-ledger',
        })
        expect(world.dispatcher.deliverToChannel).not.toHaveBeenCalled()
        expect(world.audits).toHaveLength(1)
    })
})
