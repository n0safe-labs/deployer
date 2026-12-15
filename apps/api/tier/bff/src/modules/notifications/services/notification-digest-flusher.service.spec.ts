import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import {
    NotificationDispatcher,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    ChannelTarget,
    NotificationChannelRow,
    NotificationMessage,
    NotificationRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'

import { digestDeliveryEventId } from '../notifications.model'
import { NotificationEnvPort } from '../notifications.ports'
import {
    NotificationRouteRepository,
    type NotificationRouteDigestClaimInput,
    type NotificationRouteDigestViewRow,
    type NotificationRouteDigestWorkerStateRow,
    type NotificationRouteRepositoryShape,
    type NotificationRouteRow,
} from '../repositories/notification-route.repository'

import { NotificationRouteDigestFlusher } from './notification-route-digest-flusher.service'
import { NotificationRoutesService } from './notification-route.service'

const NOW = new Date('2026-01-01T12:00:00.000Z')
const LATER = new Date('2026-01-01T12:05:00.000Z')
const ROUTE_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const CHANNEL_OK = '33333333-3333-4333-8333-333333333333'
const CHANNEL_BLOCKED = '44444444-4444-4444-8444-444444444444'

const route = (
    overrides: Partial<NotificationRouteRow> = {}
): NotificationRouteRow => ({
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
    channelIds: [CHANNEL_OK],
    cooldownSeconds: 0,
    escalationPolicyId: null,
    acknowledgeWithinMinutes: 0,
    digestWindowMinutes: 15,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const digest = (
    overrides: Partial<NotificationRouteDigestViewRow> = {}
): NotificationRouteDigestViewRow => ({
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
    channelIds: [CHANNEL_OK],
    occurredAt: NOW,
    dueAt: NOW,
    status: 'pending',
    attempts: 0,
    lastError: null,
    deliveredAt: null,
    createdAt: NOW,
    claimOwner: null,
    claimExpiresAt: null,
    ...overrides,
})

const emptyWorkerState = (): NotificationRouteDigestWorkerStateRow => ({
    id: 'default',
    lastStartedAt: null,
    lastFinishedAt: null,
    lastSuccessAt: null,
    lastError: null,
    claimed: 0,
    flushed: 0,
    failed: 0,
    notConfigured: 0,
    suppressed: 0,
    leaseOwner: null,
    leaseExpiresAt: null,
    updatedAt: NOW,
})

function makeChannels() {
    const channels = new Map<string, NotificationChannelRow>([
        [
            CHANNEL_OK,
            {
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
            },
        ],
        [
            CHANNEL_BLOCKED,
            {
                id: CHANNEL_BLOCKED,
                scope: 'platform',
                projectId: null,
                kind: 'gotify',
                name: 'Unconfigured push',
                target: 'https://gotify-2.example.com',
                signingSecret: null,
                secrets: null,
                config: {},
                eventTypes: [],
                enabled: true,
                createdAt: NOW,
                updatedAt: NOW,
            },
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

type DispatcherShape = Context.Service.Shape<typeof NotificationDispatcher>

function makeDispatcher(repository: NotificationRepositoryShape) {
    const send = vi.fn(
        (_target: ChannelTarget, _message: NotificationMessage) =>
            Effect.succeed({ delivered: true })
    )
    const dispatcher: DispatcherShape = new NotificationDispatcher.live(
        repository,
        {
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
        }
    )
    return { dispatcher, send }
}

function makeRouteRepository(
    options: {
        routes?: readonly NotificationRouteRow[]
        digests?: readonly NotificationRouteDigestViewRow[]
        state?: NotificationRouteDigestWorkerStateRow | null
    } = {}
) {
    const routes = new Map(
        (options.routes ?? [route()]).map((row) => [row.id, row])
    )
    const digests = new Map(
        (options.digests ?? [digest()]).map((row) => [row.id, row])
    )
    let workerState: NotificationRouteDigestWorkerStateRow | null =
        options.state === undefined ? emptyWorkerState() : options.state
    const claims: NotificationRouteDigestClaimInput[] = []
    const releases: { id: string; owner: string }[] = []
    const control = {
        failClaim: false,
        failFindRoute: false,
        failMark: false,
    }
    const storageDown = () =>
        Effect.fail(new StorageFailure({ cause: new Error('store is down') }))
    const retryable = new Set(['pending', 'failed', 'not_configured'])
    const setStatus = (
        id: string,
        status: NotificationRouteDigestViewRow['status'],
        reason: string | null,
        at: Date | null,
        owner?: string
    ) =>
        Effect.gen(function* () {
            if (control.failMark) return yield* storageDown()
            const existing = digests.get(id)
            if (existing === undefined) return
            if (owner !== undefined && existing.claimOwner !== owner) return
            digests.set(id, {
                ...existing,
                status,
                lastError: reason,
                deliveredAt: at,
                attempts: existing.attempts + 1,
                claimOwner: null,
                claimExpiresAt: null,
            })
        })
    const shape: NotificationRouteRepositoryShape = {
        listRoutes: () => Effect.succeed([...routes.values()]),
        findRoute: (id) =>
            control.failFindRoute
                ? storageDown()
                : Effect.succeed(routes.get(id) ?? null),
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
        listDigests: () =>
            Effect.succeed(
                [...digests.values()].filter((entry) =>
                    retryable.has(entry.status)
                )
            ),
        listRecentDigests: () =>
            Effect.succeed(
                [...digests.values()].sort(
                    (left, right) =>
                        right.dueAt.getTime() - left.dueAt.getTime()
                )
            ),
        countDigests: (at) => {
            const pending = [...digests.values()].filter((entry) =>
                retryable.has(entry.status)
            )
            return Effect.succeed({
                pendingCount: pending.length,
                dueCount: pending.filter((entry) => entry.dueAt <= at).length,
            })
        },
        listDueDigests: (routeId, at, limit) =>
            Effect.succeed(
                [...digests.values()]
                    .filter(
                        (entry) =>
                            retryable.has(entry.status) &&
                            entry.dueAt <= at &&
                            (routeId === null || entry.routeId === routeId)
                    )
                    .slice(0, limit)
            ),
        claimDueDigests: (input) =>
            Effect.gen(function* () {
                if (control.failClaim) return yield* storageDown()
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
                        routeName: routes.get(entry.routeId)?.name ?? null,
                    }
                    digests.set(entry.id, next)
                    claimed.push(next)
                }
                return claimed
            }),
        releaseDigestClaim: (id, owner) =>
            Effect.sync(() => {
                releases.push({ id, owner })
                const existing = digests.get(id)
                if (existing === undefined || existing.claimOwner !== owner)
                    return
                digests.set(id, {
                    ...existing,
                    claimOwner: null,
                    claimExpiresAt: null,
                })
            }),
        markDigestFlushed: (id, at, owner) =>
            setStatus(id, 'flushed', null, at, owner),
        markDigestFailed: (id, reason, owner) =>
            setStatus(id, 'failed', reason, null, owner),
        markDigestNotConfigured: (id, reason, owner) =>
            setStatus(id, 'not_configured', reason, null, owner),
        markDigestSuppressed: (id, reason, owner) =>
            setStatus(id, 'suppressed', reason, null, owner),
        readDigestWorkerState: () => Effect.succeed(workerState),
        startDigestWorkerTick: (input) =>
            Effect.sync(() => {
                const base = workerState ?? emptyWorkerState()
                workerState = {
                    ...base,
                    lastStartedAt: input.at,
                    leaseOwner: input.owner,
                    leaseExpiresAt: new Date(
                        input.at.getTime() + input.leaseTtlMs
                    ),
                    updatedAt: input.at,
                }
            }),
        finishDigestWorkerTick: (input) =>
            Effect.sync(() => {
                const base = workerState ?? emptyWorkerState()
                const leaseOwner =
                    base.leaseOwner === input.owner ? null : base.leaseOwner
                workerState = {
                    ...base,
                    lastFinishedAt: input.finishedAt,
                    lastError: input.error,
                    leaseOwner,
                    leaseExpiresAt:
                        base.leaseOwner === input.owner
                            ? null
                            : base.leaseExpiresAt,
                    updatedAt: input.finishedAt,
                    ...(input.error === null
                        ? {
                              lastSuccessAt: input.finishedAt,
                              claimed: input.counts.claimed,
                              flushed: input.counts.flushed,
                              failed: input.counts.failed,
                              notConfigured: input.counts.notConfigured,
                              suppressed: input.counts.suppressed,
                          }
                        : {}),
                }
            }),
    }
    return {
        shape,
        routes,
        digests,
        claims,
        releases,
        control,
        readState: () => workerState,
        setState: (next: NotificationRouteDigestWorkerStateRow | null) => {
            workerState = next
        },
    }
}

type Repo = ReturnType<typeof makeRouteRepository>
type Channels = ReturnType<typeof makeChannels>
type Dispatcher = ReturnType<typeof makeDispatcher>

function flusherHarness(
    repo: Repo,
    channels: Channels,
    dispatcher: Dispatcher,
    options: {
        owner?: string
        now?: () => Date
        intervalMs?: number
        claimTtlMs?: number
    } = {}
) {
    const service = new NotificationRouteDigestFlusher.live({
        owner: options.owner ?? 'worker-a',
        now: options.now ?? (() => NOW),
        intervalMs: options.intervalMs ?? 60_000,
        claimTtlMs: options.claimTtlMs ?? 60_000,
    })
    return (at?: Date) =>
        Effect.runPromise(
            service.flushDue(at).pipe(
                Effect.provideService(NotificationRouteRepository, repo.shape),
                Effect.provideService(NotificationRepository, channels.shape),
                Effect.provideService(
                    NotificationDispatcher,
                    dispatcher.dispatcher
                ),
                Effect.provideService(NotificationEnvPort, {
                    get: () => undefined,
                })
            )
        )
}

function digestsView(repo: Repo, channels: Channels) {
    return Effect.runPromise(
        new NotificationRoutesService.live().digests().pipe(
            Effect.provideService(NotificationRouteRepository, repo.shape),
            Effect.provideService(NotificationRepository, channels.shape),
            Effect.provideService(NotificationEnvPort, {
                get: () => undefined,
            })
        )
    )
}

describe('NotificationRouteDigestFlusher', () => {
    it('claims due digests on a tick and delivers through the real dispatcher ledger', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository()
        const dispatcher = makeDispatcher(channels.shape)
        const flush = flusherHarness(repo, channels, dispatcher)

        await flush(NOW)

        expect(dispatcher.send).toHaveBeenCalledTimes(1)
        expect(repo.digests.get('digest-1')?.status).toBe('flushed')
        expect(repo.digests.get('digest-1')?.claimOwner).toBeNull()
        expect(repo.claims).toHaveLength(1)
        expect(repo.claims[0]).toMatchObject({
            owner: 'worker-a',
            routeId: null,
            limit: 200,
        })
        expect(
            channels.deliveries.has(
                `${digestDeliveryEventId(ROUTE_ID, EVENT_ID)}:${CHANNEL_OK}`
            )
        ).toBe(true)
        const state = repo.readState()
        expect(state?.lastSuccessAt?.getTime()).toBe(NOW.getTime())
        expect(state?.lastError).toBeNull()
        expect(state).toMatchObject({
            claimed: 1,
            flushed: 1,
            failed: 0,
            notConfigured: 0,
            suppressed: 0,
            leaseOwner: null,
            leaseExpiresAt: null,
        })
    })

    it('does not double-send when another owner holds an unexpired claim', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository()
        const dispatcher = makeDispatcher(channels.shape)

        await Effect.runPromise(
            repo.shape.claimDueDigests({
                owner: 'worker-other',
                at: NOW,
                routeId: null,
                limit: 10,
                claimTtlMs: 60_000,
            })
        )
        const flush = flusherHarness(repo, channels, dispatcher)
        await flush(NOW)

        expect(dispatcher.send).not.toHaveBeenCalled()
        expect(repo.digests.get('digest-1')?.status).toBe('pending')
        expect(repo.digests.get('digest-1')?.claimOwner).toBe('worker-other')
        expect(repo.readState()?.lastSuccessAt?.getTime()).toBe(NOW.getTime())
    })

    it('allows takeover after a claim lease expires', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository()
        const dispatcher = makeDispatcher(channels.shape)

        await Effect.runPromise(
            repo.shape.claimDueDigests({
                owner: 'crashed-worker',
                at: NOW,
                routeId: null,
                limit: 10,
                claimTtlMs: 1_000,
            })
        )
        const flush = flusherHarness(repo, channels, dispatcher, {
            owner: 'worker-b',
            now: () => LATER,
        })
        await flush(LATER)

        expect(dispatcher.send).toHaveBeenCalledTimes(1)
        expect(repo.digests.get('digest-1')?.status).toBe('flushed')
        expect(repo.digests.get('digest-1')?.claimOwner).toBeNull()
    })

    it('reuses the deterministic delivery id so a retry skips an already-delivered channel', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository({
            digests: [digest({ channelIds: [CHANNEL_OK, CHANNEL_BLOCKED] })],
        })
        const dispatcher = makeDispatcher(channels.shape)
        const flush = flusherHarness(repo, channels, dispatcher)

        await flush(NOW)
        expect(repo.digests.get('digest-1')?.status).toBe('not_configured')
        expect(dispatcher.send).toHaveBeenCalledTimes(1)

        channels.channels.set(CHANNEL_BLOCKED, {
            ...(channels.channels.get(CHANNEL_BLOCKED) ??
                ({} as NotificationChannelRow)),
            secrets: JSON.stringify({ token: 'fixed-token' }),
        })
        await flush(NOW)

        expect(repo.digests.get('digest-1')?.status).toBe('flushed')
        expect(dispatcher.send).toHaveBeenCalledTimes(2)
        const okCalls = dispatcher.send.mock.calls.filter(
            (call) => call[0].url === 'https://gotify.example.com'
        )
        expect(okCalls).toHaveLength(1)
    })

    it('does not call an unconfigured channel and records not_configured', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository({
            digests: [digest({ channelIds: [CHANNEL_BLOCKED] })],
        })
        const dispatcher = makeDispatcher(channels.shape)
        const flush = flusherHarness(repo, channels, dispatcher)

        await flush(NOW)

        expect(dispatcher.send).not.toHaveBeenCalled()
        expect(repo.digests.get('digest-1')?.status).toBe('not_configured')
        expect(repo.readState()).toMatchObject({
            claimed: 1,
            notConfigured: 1,
            flushed: 0,
        })
    })

    it('marks a disabled route digest suppressed without sending', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository({
            routes: [route({ enabled: false })],
        })
        const dispatcher = makeDispatcher(channels.shape)
        const flush = flusherHarness(repo, channels, dispatcher)

        await flush(NOW)

        expect(dispatcher.send).not.toHaveBeenCalled()
        expect(repo.digests.get('digest-1')?.status).toBe('suppressed')
        expect(repo.digests.get('digest-1')?.lastError).toBe(
            'the route is switched off'
        )
        expect(repo.readState()).toMatchObject({
            claimed: 1,
            suppressed: 1,
        })
    })

    it('marks a digest failed when its route is missing', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository({ routes: [] })
        const dispatcher = makeDispatcher(channels.shape)
        const flush = flusherHarness(repo, channels, dispatcher)

        await flush(NOW)

        expect(dispatcher.send).not.toHaveBeenCalled()
        expect(repo.digests.get('digest-1')?.status).toBe('failed')
        expect(repo.digests.get('digest-1')?.lastError).toBe(
            'the route was deleted'
        )
        expect(repo.digests.get('digest-1')?.claimOwner).toBeNull()
        expect(repo.readState()).toMatchObject({ claimed: 1, failed: 1 })
    })

    it('persists a claim failure as lastError and does not report success', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository()
        const dispatcher = makeDispatcher(channels.shape)
        repo.control.failClaim = true
        const flush = flusherHarness(repo, channels, dispatcher)

        await flush(NOW)

        const failedState = repo.readState()
        expect(failedState?.lastError).toContain('store is down')
        expect(failedState?.lastSuccessAt).toBeNull()
        expect(failedState?.lastFinishedAt?.getTime()).toBe(NOW.getTime())
        expect(failedState?.claimed).toBe(0)
        expect(failedState?.leaseOwner).toBeNull()
        expect(dispatcher.send).not.toHaveBeenCalled()

        // The loop continues: the next tick can succeed and clear lastError.
        repo.control.failClaim = false
        await flush(NOW)
        expect(dispatcher.send).toHaveBeenCalledTimes(1)
        expect(repo.readState()?.lastError).toBeNull()
        expect(repo.readState()?.lastSuccessAt?.getTime()).toBe(NOW.getTime())
    })

    it('releases the claim and persists lastError when processing fails', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository()
        const dispatcher = makeDispatcher(channels.shape)
        repo.control.failFindRoute = true
        const flush = flusherHarness(repo, channels, dispatcher)

        await flush(NOW)

        expect(repo.digests.get('digest-1')?.status).toBe('pending')
        expect(repo.digests.get('digest-1')?.claimOwner).toBeNull()
        expect(repo.releases).toContainEqual({
            id: 'digest-1',
            owner: 'worker-a',
        })
        expect(repo.readState()?.lastError).toContain('store is down')
        expect(repo.readState()?.lastSuccessAt).toBeNull()
        expect(dispatcher.send).not.toHaveBeenCalled()

        repo.control.failFindRoute = false
        await flush(NOW)
        expect(dispatcher.send).toHaveBeenCalledTimes(1)
        expect(repo.digests.get('digest-1')?.status).toBe('flushed')
        expect(repo.readState()?.lastSuccessAt?.getTime()).toBe(NOW.getTime())
    })

    it('keeps lastSuccessAt and counts honest across failed ticks and exposes running lease state', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository()
        const dispatcher = makeDispatcher(channels.shape)
        let clock = NOW
        const flush = flusherHarness(repo, channels, dispatcher, {
            now: () => clock,
        })

        await flush(NOW)
        expect(repo.readState()?.lastSuccessAt?.getTime()).toBe(NOW.getTime())

        // A later failed tick records lastError/lastFinishedAt but must not
        // move lastSuccessAt or overwrite the last successful counts.
        clock = LATER
        repo.control.failClaim = true
        await flush(LATER)
        expect(repo.readState()?.lastSuccessAt?.getTime()).toBe(NOW.getTime())
        expect(repo.readState()?.lastFinishedAt?.getTime()).toBe(
            LATER.getTime()
        )
        expect(repo.readState()?.lastError).toContain('store is down')
        expect(repo.readState()?.flushed).toBe(1)

        // A lease in the future is running; an expired lease is stale, not success.
        repo.setState({
            ...emptyWorkerState(),
            leaseOwner: 'live-worker',
            leaseExpiresAt: new Date(Date.now() + 60_000),
        })
        const runningView = await digestsView(repo, channels)
        expect(runningView.flusher.running).toBe(true)
        expect(runningView.flusher.leaseOwner).toBe('live-worker')
        expect(runningView.flusher.intervalSeconds).toBe(60)

        repo.setState({
            ...emptyWorkerState(),
            leaseOwner: 'dead-worker',
            leaseExpiresAt: new Date(Date.now() - 60_000),
        })
        const staleView = await digestsView(repo, channels)
        expect(staleView.flusher.running).toBe(false)
        expect(staleView.flusher.lastSuccessAt).toBeNull()
    })

    it('exposes recent digest statuses and backlog counts on the digests view', async () => {
        const channels = makeChannels()
        const repo = makeRouteRepository({
            digests: [
                digest({ id: 'digest-due', dueAt: NOW }),
                digest({
                    id: 'digest-later',
                    eventId: '55555555-5555-4555-8555-555555555555',
                    dueAt: LATER,
                }),
                digest({
                    id: 'digest-flushed',
                    eventId: '66666666-6666-4666-8666-666666666666',
                    status: 'flushed',
                    deliveredAt: NOW,
                }),
            ],
        })

        const view = await digestsView(repo, channels)

        expect(view.pendingCount).toBe(2)
        expect(view.dueCount).toBe(2)
        expect(view.flusher.pendingCount).toBe(2)
        expect(view.flusher.dueCount).toBe(2)
        expect(view.recentDigests.map((row) => row.id)).toContain(
            'digest-flushed'
        )
        expect(view.digests.map((row) => row.id)).not.toContain(
            'digest-flushed'
        )
        expect(view.flusher.running).toBe(false)
        expect(view.flusher.lastSuccessAt).toBeNull()
    })
})
