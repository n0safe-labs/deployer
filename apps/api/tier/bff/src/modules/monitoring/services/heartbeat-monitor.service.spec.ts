import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    NotificationDispatcher,
    NotificationRepository,
} from '@deployer/shared/core/modules/notifications/index'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    HeartbeatNotificationPort,
    type HeartbeatNotificationEvent,
    type HeartbeatNotificationPortShape,
} from '../heartbeat-notification.port'
import { HeartbeatMonitorRepository } from '../repositories/heartbeat-monitor.repository'
import { HeartbeatNotificationLedgerRepository } from '../repositories/heartbeat-notification.repository'

import {
    HEARTBEAT_PING_RATE_LIMITED_BODY,
    HEARTBEAT_PING_REJECTED_BODY,
    HEARTBEAT_PING_UNAVAILABLE_BODY,
    HeartbeatMonitorService,
} from './heartbeat-monitor.service'

import type { HeartbeatMonitorRequirements } from './heartbeat-monitor.service'
import type {
    HeartbeatEvaluatorStateRecord,
    HeartbeatEventWrite,
    HeartbeatMonitorEventRecord,
    HeartbeatMonitorRecord,
    HeartbeatPingRecord,
    HeartbeatPingWriteResult,
} from '../repositories/heartbeat-monitor.repository'

const ORG = currentOrganizationId()
const OTHER_ORG = 'foreign-org'
const NOW = new Date('2026-12-16T12:00:00.000Z')
const USER = 'operator-1'
const MONITOR_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const SERVICE_ID = '44444444-4444-4444-8444-444444444444'
const OTHER_PROJECT_ID = '55555555-5555-4555-8555-555555555555'
const OTHER_SERVICE_ID = '66666666-6666-4666-8666-666666666666'
const MISSING_PROJECT_ID = '77777777-7777-4777-8777-777777777777'

function monitorRow(
    overrides: Partial<HeartbeatMonitorRecord> = {}
): HeartbeatMonitorRecord {
    return {
        id: MONITOR_ID,
        organizationId: ORG,
        projectId: null,
        serviceId: null,
        name: 'Backup job',
        description: '',
        expectedIntervalSeconds: 3600,
        graceSeconds: 600,
        tokenHash: 'a'.repeat(64),
        state: 'unknown',
        status: 'active',
        pausedAt: null,
        revokedAt: null,
        lastPingAt: null,
        lastStateChangedAt: null,
        createdBy: USER,
        updatedBy: USER,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function makeWorld(
    seed: {
        readonly monitors?: readonly HeartbeatMonitorRecord[]
        readonly notifications?: HeartbeatNotificationPortShape
        readonly projects?: readonly {
            readonly id: string
            readonly organizationId: string
        }[]
        readonly services?: readonly {
            readonly id: string
            readonly organizationId: string
        }[]
    } = {}
) {
    const rows: HeartbeatMonitorRecord[] = (seed.monitors ?? []).map((row) => ({
        ...row,
    }))
    const projects = [...(seed.projects ?? [])]
    const services = [...(seed.services ?? [])]
    const pings: HeartbeatPingRecord[] = []
    const events: HeartbeatMonitorEventRecord[] = []
    let monitorSequence = 0
    let pingSequence = 0
    let eventSequence = 0
    let evaluator: HeartbeatEvaluatorStateRecord | null = {
        id: 'default',
        leaseOwner: null,
        leaseExpiresAt: null,
        lastStartedAt: null,
        lastFinishedAt: null,
        lastSuccessAt: null,
        lastError: null,
        evaluatedMonitors: 0,
        transitions: 0,
        updatedAt: NOW,
    }
    const orgNow = () => currentOrganizationId()
    const appendEvent = (
        monitorId: string,
        event: HeartbeatEventWrite
    ): HeartbeatMonitorEventRecord => {
        eventSequence += 1
        const row: HeartbeatMonitorEventRecord = {
            id: `00000000-0000-4000-8000-${String(eventSequence).padStart(12, '0')}`,
            monitorId,
            kind: event.kind,
            previousState: event.previousState,
            nextState: event.nextState,
            occurredAt: event.occurredAt,
            detail: { ...(event.detail ?? {}) },
            dedupeKey: event.dedupeKey ?? null,
        }
        events.push(row)
        return row
    }
    const scoped = (id: string) =>
        rows.find((row) => row.id === id && row.organizationId === orgNow())
    const repo = {
        list: vi.fn(() =>
            Effect.succeed(
                rows
                    .filter((row) => row.organizationId === orgNow())
                    .map((row) => ({ ...row }))
            )
        ),
        findById: vi.fn((id: string) => {
            const row = scoped(id)
            return Effect.succeed(row === undefined ? null : { ...row })
        }),
        findByName: vi.fn((name: string) => {
            const row = rows.find(
                (candidate) =>
                    candidate.organizationId === orgNow() &&
                    candidate.name === name
            )
            return Effect.succeed(row === undefined ? null : { ...row })
        }),
        checkScopeOwnership: vi.fn(
            (input: {
                readonly projectId: string | null
                readonly serviceId: string | null
            }) =>
                Effect.succeed({
                    projectExists:
                        input.projectId === null ||
                        projects.some(
                            (project) =>
                                project.id === input.projectId &&
                                project.organizationId === orgNow()
                        ),
                    serviceExists:
                        input.serviceId === null ||
                        services.some(
                            (service) =>
                                service.id === input.serviceId &&
                                service.organizationId === orgNow()
                        ),
                })
        ),
        insert: vi.fn(
            (
                input: {
                    projectId: string | null
                    serviceId: string | null
                    name: string
                    description: string | null
                    expectedIntervalSeconds: number
                    graceSeconds: number
                    tokenHash: string
                    createdBy: string | null
                },
                event: HeartbeatEventWrite
            ) => {
                if (
                    rows.some(
                        (row) =>
                            row.organizationId === orgNow() &&
                            row.name === input.name
                    )
                ) {
                    return Effect.succeed(null)
                }
                monitorSequence += 1
                const row = monitorRow({
                    id: `00000000-0000-4000-8000-${String(monitorSequence).padStart(12, '0')}`,
                    organizationId: orgNow(),
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                    name: input.name,
                    description: input.description,
                    expectedIntervalSeconds: input.expectedIntervalSeconds,
                    graceSeconds: input.graceSeconds,
                    tokenHash: input.tokenHash,
                    state: 'unknown',
                    status: 'active',
                    pausedAt: null,
                    revokedAt: null,
                    lastPingAt: null,
                    lastStateChangedAt: null,
                    createdBy: input.createdBy,
                    updatedBy: input.createdBy,
                    createdAt: event.occurredAt,
                    updatedAt: event.occurredAt,
                })
                rows.push(row)
                appendEvent(row.id, event)
                return Effect.succeed({ ...row })
            }
        ),
        update: vi.fn(
            (
                id: string,
                patch: Record<string, unknown>,
                event: HeartbeatEventWrite
            ) => {
                const row = scoped(id)
                if (row === undefined) return Effect.succeed(null)
                if (patch.name !== undefined) row.name = patch.name as string
                if (patch.description !== undefined)
                    row.description = patch.description as string | null
                if (patch.projectId !== undefined)
                    row.projectId = patch.projectId as string | null
                if (patch.serviceId !== undefined)
                    row.serviceId = patch.serviceId as string | null
                if (patch.expectedIntervalSeconds !== undefined)
                    row.expectedIntervalSeconds =
                        patch.expectedIntervalSeconds as number
                if (patch.graceSeconds !== undefined)
                    row.graceSeconds = patch.graceSeconds as number
                row.updatedBy = patch.updatedBy as string | null
                row.updatedAt = event.occurredAt
                appendEvent(row.id, event)
                return Effect.succeed({ ...row })
            }
        ),
        remove: vi.fn((id: string) => {
            const index = rows.findIndex(
                (row) => row.id === id && row.organizationId === orgNow()
            )
            if (index === -1) return Effect.succeed(false)
            rows.splice(index, 1)
            for (let i = pings.length - 1; i >= 0; i -= 1) {
                if (pings[i]?.monitorId === id) pings.splice(i, 1)
            }
            for (let i = events.length - 1; i >= 0; i -= 1) {
                if (events[i]?.monitorId === id) events.splice(i, 1)
            }
            return Effect.succeed(true)
        }),
        setStatus: vi.fn(
            (
                id: string,
                input: {
                    expectedStatus: HeartbeatMonitorRecord['status']
                    nextStatus: HeartbeatMonitorRecord['status']
                    at: Date
                    pausedAt: Date | null
                    revokedAt: Date | null
                    actorId: string | null
                    event: HeartbeatEventWrite
                }
            ) => {
                const row = scoped(id)
                if (row?.status !== input.expectedStatus)
                    return Effect.succeed(null)
                row.status = input.nextStatus
                row.pausedAt = input.pausedAt
                row.revokedAt = input.revokedAt
                row.updatedBy = input.actorId
                row.updatedAt = input.at
                appendEvent(row.id, input.event)
                return Effect.succeed({ ...row })
            }
        ),
        rotateToken: vi.fn(
            (
                id: string,
                tokenHash: string,
                event: HeartbeatEventWrite,
                actorId: string | null
            ) => {
                const row = scoped(id)
                if (row === undefined) return Effect.succeed(null)
                row.tokenHash = tokenHash
                row.updatedAt = event.occurredAt
                row.updatedBy = actorId ?? row.updatedBy
                appendEvent(row.id, event)
                return Effect.succeed({ ...row })
            }
        ),
        listPings: vi.fn((monitorId: string, limit: number) =>
            Effect.succeed(
                pings
                    .filter((ping) => ping.monitorId === monitorId)
                    .sort(
                        (left, right) =>
                            right.receivedAt.getTime() -
                            left.receivedAt.getTime()
                    )
                    .slice(0, limit)
                    .map((ping) => ({ ...ping }))
            )
        ),
        listEvents: vi.fn((monitorId: string, limit: number) =>
            Effect.succeed(
                events
                    .filter((event) => event.monitorId === monitorId)
                    .slice(-limit)
                    .reverse()
                    .map((event) => ({ ...event }))
            )
        ),
        findByTokenHash: vi.fn(
            (
                tokenHash: string
            ): Effect.Effect<HeartbeatMonitorRecord | null, StorageFailure> => {
                const row = rows.find(
                    (candidate) => candidate.tokenHash === tokenHash
                )
                return Effect.succeed(row === undefined ? null : { ...row })
            }
        ),
        recordPing: vi.fn(
            (input: {
                tokenHash: string
                receivedAt: Date
                source: string | null
                userAgent: string | null
            }): Effect.Effect<HeartbeatPingWriteResult, StorageFailure> => {
                const row = rows.find(
                    (candidate) =>
                        candidate.tokenHash === input.tokenHash &&
                        candidate.status === 'active'
                )
                if (row === undefined) {
                    return Effect.succeed({ kind: 'rejected' as const })
                }
                const previousState = row.state
                const recovered =
                    previousState === 'late' || previousState === 'down'
                const eventKind = recovered ? 'recovered' : 'ping'
                pingSequence += 1
                pings.push({
                    id: pingSequence,
                    monitorId: row.id,
                    receivedAt: input.receivedAt,
                    source: input.source,
                    userAgent: input.userAgent,
                })
                row.state = 'healthy'
                row.lastPingAt = input.receivedAt
                if (previousState !== 'healthy')
                    row.lastStateChangedAt = input.receivedAt
                row.updatedAt = input.receivedAt
                const event = appendEvent(row.id, {
                    kind: eventKind,
                    previousState,
                    nextState: 'healthy',
                    occurredAt: input.receivedAt,
                    detail: { pingId: pingSequence, source: input.source },
                    dedupeKey:
                        eventKind === 'ping'
                            ? `ping:${String(pingSequence)}`
                            : null,
                })
                return Effect.succeed({
                    kind: 'ok' as const,
                    monitor: { ...row },
                    pingId: pingSequence,
                    previousState,
                    nextState: 'healthy' as const,
                    eventKind: eventKind,
                    eventId: event.id,
                    receivedAt: input.receivedAt,
                })
            }
        ),
        attachNotificationOutcome: vi.fn(
            (eventId: string, outcome: Readonly<Record<string, unknown>>) => {
                const event = events.find(
                    (candidate) => candidate.id === eventId
                )
                if (event !== undefined) {
                    event.detail = { ...event.detail, notification: outcome }
                }
                return Effect.void
            }
        ),
        readEvaluatorState: vi.fn(() =>
            Effect.succeed(evaluator === null ? null : { ...evaluator })
        ),
        claimEvaluatorLease: vi.fn(),
        finishEvaluatorRun: vi.fn(),
        listActiveMonitors: vi.fn(),
        applyStateTransition: vi.fn(),
    }
    const notifications: HeartbeatNotificationPortShape =
        seed.notifications ?? {
            notify: vi.fn(() =>
                Effect.succeed({
                    status: 'delivered' as const,
                    dependency: null,
                    reason: null,
                })
            ),
        }
    return {
        rows,
        pings,
        events,
        repo,
        notifications,
        setEvaluator: (next: HeartbeatEvaluatorStateRecord | null) => {
            evaluator = next
        },
    }
}

function provide(
    world: ReturnType<typeof makeWorld>,
    options: { readonly now?: () => Date } = {}
) {
    const service = new HeartbeatMonitorService.live({
        now: options.now ?? (() => NOW),
    })
    const run = <A, E>(
        effect: Effect.Effect<A, E, HeartbeatMonitorRequirements>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    HeartbeatMonitorRepository,
                    world.repo as never
                ),
                Effect.provideService(
                    HeartbeatNotificationPort,
                    world.notifications as never
                ),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(
                    HeartbeatNotificationLedgerRepository,
                    {} as never
                ),
                Effect.provideService(NotificationRepository, {} as never),
                Effect.provideService(NotificationDispatcher, {} as never),
                Effect.provideService(PlatformAuditService, {} as never),
                Effect.provideService(PlatformAuditRepository, {} as never)
            )
        )
    return { service, run }
}

const CREATE_INPUT = {
    name: 'Backup job',
    description: 'nightly',
    projectId: null,
    serviceId: null,
    expectedIntervalSeconds: 3600,
    graceSeconds: 600,
}

describe('HeartbeatMonitorService management', () => {
    it('creates a monitor returning the ping secret once and stores only its hash', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const created = await run(service.create(USER, CREATE_INPUT))
        expect(created.monitor).toMatchObject({
            name: 'Backup job',
            description: 'nightly',
            expectedIntervalSeconds: 3600,
            graceSeconds: 600,
            state: 'unknown',
            status: 'active',
            lastPingAt: null,
        })
        expect(created.ping.tokenShownOnce).toBe(true)
        expect(created.ping.pingToken).toHaveLength(43)
        expect(created.ping.pingUrl).toBe(
            `/monitors/heartbeat/${created.ping.pingToken}`
        )
        expect(world.rows[0]?.tokenHash).not.toContain(created.ping.pingToken)
        expect(world.rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(world.events)).not.toContain(
            created.ping.pingToken
        )
        const listed = await run(service.list())
        const got = await run(service.get(created.monitor.id))
        expect(JSON.stringify(listed)).not.toContain(created.ping.pingToken)
        expect(JSON.stringify(listed)).not.toContain(world.rows[0]?.tokenHash)
        expect(JSON.stringify(got)).not.toContain(created.ping.pingToken)
        expect(got).not.toHaveProperty('pingToken')
        expect(got).not.toHaveProperty('pingUrl')
    })

    it('refuses duplicate names and invalid bounds with typed errors', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        await run(service.create(USER, CREATE_INPUT))
        await expect(
            run(service.create(USER, { ...CREATE_INPUT, name: ' Backup job ' }))
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorNameTakenError' })
        await expect(
            run(
                service.create(USER, {
                    ...CREATE_INPUT,
                    name: 'Other',
                    expectedIntervalSeconds: 0,
                })
            )
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorInvalidError' })
        await expect(
            run(
                service.create(USER, {
                    ...CREATE_INPUT,
                    name: 'Other',
                    graceSeconds: -1,
                })
            )
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorInvalidError' })
        expect(
            world.events.filter((event) => event.kind === 'created')
        ).toHaveLength(1)
    })

    it('updates metadata with an updated event and keeps revoked state terminal', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const created = await run(service.create(USER, CREATE_INPUT))
        const updated = await run(
            service.update('admin-1', created.monitor.id, {
                description: 'hourly',
                graceSeconds: 0,
            })
        )
        expect(updated).toMatchObject({
            description: 'hourly',
            graceSeconds: 0,
        })
        expect(updated.updatedBy).toBe('admin-1')
        expect(world.events.at(-1)?.kind).toBe('updated')

        const paused = await run(service.pause(USER, created.monitor.id))
        expect(paused.status).toBe('paused')
        expect(paused.pausedAt).toBe(NOW.toISOString())
        const pausedAgain = await run(service.pause(USER, created.monitor.id))
        expect(pausedAgain.status).toBe('paused')
        expect(
            world.events.filter((event) => event.kind === 'paused')
        ).toHaveLength(1)

        const resumed = await run(service.resume(USER, created.monitor.id))
        expect(resumed.status).toBe('active')
        expect(resumed.pausedAt).toBeNull()
        expect(
            world.events.filter((event) => event.kind === 'resumed')
        ).toHaveLength(1)

        const revoked = await run(service.revoke(USER, created.monitor.id))
        expect(revoked.status).toBe('revoked')
        expect(revoked.revokedAt).toBe(NOW.toISOString())
        await expect(
            run(service.update(USER, created.monitor.id, { name: 'new' }))
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorStateConflictError' })
        await expect(
            run(service.pause(USER, created.monitor.id))
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorStateConflictError' })
        await expect(
            run(service.resume(USER, created.monitor.id))
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorStateConflictError' })
        await expect(
            run(service.rotateToken(USER, created.monitor.id))
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorStateConflictError' })
    })

    it('rotates the token (old hash replaced) and deletes the monitor', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const created = await run(service.create(USER, CREATE_INPUT))
        const oldHash = world.rows[0]?.tokenHash
        const rotated = await run(service.rotateToken(USER, created.monitor.id))
        expect(rotated.ping.pingToken).not.toBe(created.ping.pingToken)
        expect(world.rows[0]?.tokenHash).not.toBe(oldHash)
        expect(JSON.stringify(world.events)).not.toContain(
            rotated.ping.pingToken
        )
        const history = await run(
            service.history(created.monitor.id, { limit: 50 })
        )
        expect(history.items).toEqual([])
        const timeline = await run(
            service.timeline(created.monitor.id, { limit: 50 })
        )
        expect(timeline.items.map((event) => event.kind)).toEqual([
            'updated',
            'created',
        ])
        expect(await run(service.remove(created.monitor.id))).toEqual({
            deleted: true,
        })
        await expect(
            run(service.get(created.monitor.id))
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorNotFoundError' })
    })

    it('reports evaluator running only while the lease is unexpired', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        expect(await run(service.status())).toMatchObject({
            running: false,
            leaseOwner: null,
            generatedAt: NOW.toISOString(),
        })
        world.setEvaluator({
            id: 'default',
            leaseOwner: 'replica-a',
            leaseExpiresAt: new Date(NOW.getTime() + 30_000),
            lastStartedAt: NOW,
            lastFinishedAt: null,
            lastSuccessAt: null,
            lastError: null,
            evaluatedMonitors: 0,
            transitions: 0,
            updatedAt: NOW,
        })
        expect(await run(service.status())).toMatchObject({
            running: true,
            leaseOwner: 'replica-a',
        })
        world.setEvaluator({
            id: 'default',
            leaseOwner: 'replica-a',
            leaseExpiresAt: new Date(NOW.getTime()),
            lastStartedAt: NOW,
            lastFinishedAt: null,
            lastSuccessAt: null,
            lastError: null,
            evaluatedMonitors: 0,
            transitions: 0,
            updatedAt: NOW,
        })
        expect((await run(service.status())).running).toBe(false)
    })
})

describe('HeartbeatMonitorService tenant scope', () => {
    it('binds project/service ids to the current organization on create and update', async () => {
        const world = makeWorld({
            projects: [
                { id: PROJECT_ID, organizationId: ORG },
                { id: OTHER_PROJECT_ID, organizationId: OTHER_ORG },
            ],
            services: [
                { id: SERVICE_ID, organizationId: ORG },
                { id: OTHER_SERVICE_ID, organizationId: OTHER_ORG },
            ],
        })
        const { service, run } = provide(world)
        for (const input of [
            {
                ...CREATE_INPUT,
                name: 'Foreign project',
                projectId: OTHER_PROJECT_ID,
            },
            {
                ...CREATE_INPUT,
                name: 'Foreign service',
                serviceId: OTHER_SERVICE_ID,
            },
            {
                ...CREATE_INPUT,
                name: 'Missing project',
                projectId: MISSING_PROJECT_ID,
            },
        ]) {
            await expect(
                run(service.create(USER, input))
            ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorInvalidError' })
        }
        expect(world.rows).toHaveLength(0)

        const created = await run(
            service.create(USER, {
                ...CREATE_INPUT,
                name: 'Scoped',
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
            })
        )
        expect(created.monitor).toMatchObject({
            projectId: PROJECT_ID,
            serviceId: SERVICE_ID,
        })
        await expect(
            run(
                service.update(USER, created.monitor.id, {
                    projectId: OTHER_PROJECT_ID,
                })
            )
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorInvalidError' })
        await expect(
            run(
                service.update(USER, created.monitor.id, {
                    serviceId: OTHER_SERVICE_ID,
                })
            )
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorInvalidError' })
        expect(world.rows[0]).toMatchObject({
            projectId: PROJECT_ID,
            serviceId: SERVICE_ID,
        })

        const cleared = await run(
            service.update(USER, created.monitor.id, {
                projectId: null,
                serviceId: null,
            })
        )
        expect(cleared).toMatchObject({ projectId: null, serviceId: null })

        await expect(
            runWithTenant(OTHER_ORG, () =>
                run(
                    service.create(USER, {
                        ...CREATE_INPUT,
                        name: 'Cross tenant scope',
                        projectId: PROJECT_ID,
                    })
                )
            )
        ).rejects.toMatchObject({ _tag: 'HeartbeatMonitorInvalidError' })
        expect(world.rows).toHaveLength(1)
    })

    it('hides and refuses cross-tenant reads and mutations', async () => {
        const world = makeWorld({
            monitors: [
                monitorRow({
                    tokenHash: 'b'.repeat(64),
                }),
            ],
        })
        const { service, run } = provide(world)
        const foreign = <A, E>(
            effect: Effect.Effect<A, E, HeartbeatMonitorRequirements>
        ) => runWithTenant(OTHER_ORG, () => run(effect))

        expect((await foreign(service.list())).items).toEqual([])
        for (const effect of [
            service.get(MONITOR_ID),
            service.update(USER, MONITOR_ID, { name: 'x' }),
            service.remove(MONITOR_ID),
            service.pause(USER, MONITOR_ID),
            service.resume(USER, MONITOR_ID),
            service.revoke(USER, MONITOR_ID),
            service.rotateToken(USER, MONITOR_ID),
            service.history(MONITOR_ID, { limit: 50 }),
            service.timeline(MONITOR_ID, { limit: 50 }),
        ]) {
            await expect(foreign(effect as never)).rejects.toMatchObject({
                _tag: 'HeartbeatMonitorNotFoundError',
            })
        }
        expect(world.rows).toHaveLength(1)
        expect(world.rows[0]?.name).toBe('Backup job')
        expect(world.rows[0]?.organizationId).toBe(ORG)
    })
})

describe('HeartbeatMonitorService public ping', () => {
    it('accepts an active ping atomically and stores bounded redacted metadata', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const created = await run(service.create(USER, CREATE_INPUT))
        const result = await run(
            service.ping({
                token: created.ping.pingToken,
                source: '127.0.0.1',
                userAgent: 'curl/8.0',
            })
        )
        expect(result).toEqual({ httpStatus: 200, body: { ok: true } })
        expect(world.rows[0]).toMatchObject({
            state: 'healthy',
            lastPingAt: NOW,
            lastStateChangedAt: NOW,
        })
        expect(world.pings).toHaveLength(1)
        expect(world.pings[0]).toMatchObject({
            source: '127.0.0.x',
            userAgent: 'curl/8.0',
            receivedAt: NOW,
        })
        expect(world.events.at(-1)?.kind).toBe('ping')
        expect(JSON.stringify(world.events)).not.toContain(
            created.ping.pingToken
        )
        const history = await run(
            service.history(created.monitor.id, { limit: 50 })
        )
        expect(history.items).toHaveLength(1)
        expect(history.items[0]?.source).toBe('127.0.0.x')
    })

    it('recovers from late/down, calls the notification hook once and records its outcome', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const created = await run(service.create(USER, CREATE_INPUT))
        const row = world.rows[0]
        if (row === undefined) throw new Error('missing monitor')
        row.state = 'down'
        row.lastPingAt = new Date(NOW.getTime() - 10_000_000)
        row.lastStateChangedAt = new Date(NOW.getTime() - 5_000_000)
        const result = await run(
            service.ping({
                token: created.ping.pingToken,
                source: '::ffff:10.1.2.3',
                userAgent: 'probe',
            })
        )
        expect(result.httpStatus).toBe(200)
        const notify = world.notifications.notify as ReturnType<typeof vi.fn>
        expect(notify).toHaveBeenCalledTimes(1)
        const payload = notify.mock.calls[0]?.[0] as HeartbeatNotificationEvent
        expect(payload).toMatchObject({
            monitorId: created.monitor.id,
            kind: 'recovered',
            previousState: 'down',
            nextState: 'healthy',
            source: 'heartbeat-ping',
        })
        expect(payload.eventId).toBe(
            world.events.find((event) => event.kind === 'recovered')?.id
        )
        expect(JSON.stringify(payload)).not.toContain(created.ping.pingToken)
        expect(JSON.stringify(payload)).not.toContain(row.tokenHash)
        const recovered = world.events.find(
            (event) => event.kind === 'recovered'
        )
        expect(recovered?.detail).toMatchObject({
            notification: { status: 'delivered', dependency: null },
        })
    })

    it('records a refused notification honestly instead of inventing delivery', async () => {
        const world = makeWorld({
            notifications: {
                notify: vi.fn(() =>
                    Effect.succeed({
                        status: 'refused' as const,
                        dependency: 'notification-route',
                        reason: 'no route configured',
                    })
                ),
            },
        })
        const { service, run } = provide(world)
        const created = await run(service.create(USER, CREATE_INPUT))
        const row = world.rows[0]
        if (row === undefined) throw new Error('missing monitor')
        row.state = 'late'
        row.lastPingAt = new Date(NOW.getTime() - 10_000_000)
        const result = await run(
            service.ping({ token: created.ping.pingToken })
        )
        expect(result.httpStatus).toBe(200)
        const recovered = world.events.find(
            (event) => event.kind === 'recovered'
        )
        expect(recovered?.detail).toMatchObject({
            notification: {
                status: 'refused',
                dependency: 'notification-route',
                reason: 'no route configured',
            },
        })
        expect(JSON.stringify(recovered?.detail ?? {})).not.toContain(
            '"delivered"'
        )
    })

    it('refuses invalid, deleted, paused, revoked and mismatched tokens with one generic 404 shape', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const deleted = await run(
            service.create(USER, { ...CREATE_INPUT, name: 'Deleted' })
        )
        const paused = await run(
            service.create(USER, { ...CREATE_INPUT, name: 'Paused' })
        )
        const revoked = await run(
            service.create(USER, { ...CREATE_INPUT, name: 'Revoked' })
        )
        await run(service.remove(deleted.monitor.id))
        await run(service.pause(USER, paused.monitor.id))
        await run(service.revoke(USER, revoked.monitor.id))
        const cases = [
            await run(service.ping({ token: 'A'.repeat(43) })),
            await run(service.ping({ token: deleted.ping.pingToken })),
            await run(service.ping({ token: paused.ping.pingToken })),
            await run(service.ping({ token: revoked.ping.pingToken })),
            await run(service.ping({ token: 'short' })),
        ]
        for (const result of cases) {
            expect(result.httpStatus).toBe(404)
            expect(result.body).toEqual(HEARTBEAT_PING_REJECTED_BODY)
        }
        const text = JSON.stringify(cases)
        expect(text).not.toContain('Deleted')
        expect(text).not.toContain('Paused')
        expect(text).not.toContain('Revoked')

        // A stored digest that differs from the computed hash is refused by
        // the constant-time comparison even if a lookup returned a row.
        const originalFind = world.repo.findByTokenHash
        world.repo.findByTokenHash.mockImplementationOnce(() =>
            Effect.succeed({
                ...monitorRow(),
                tokenHash: 'f'.repeat(64),
            })
        )
        const mismatch = await run(service.ping({ token: 'B'.repeat(43) }))
        expect(mismatch.httpStatus).toBe(404)
        expect(mismatch.body).toEqual(HEARTBEAT_PING_REJECTED_BODY)
        expect(originalFind).toBeDefined()
        expect(world.pings).toHaveLength(0)
    })

    it('maps storage failure to a typed 503 without claiming success', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        world.repo.findByTokenHash.mockImplementationOnce(() =>
            Effect.fail(new StorageFailure({ cause: new Error('db down') }))
        )
        const result = await run(service.ping({ token: 'C'.repeat(43) }))
        expect(result).toEqual({
            httpStatus: 503,
            body: HEARTBEAT_PING_UNAVAILABLE_BODY,
        })
    })

    it('returns a typed generic 429 when the persisted rate limiter refuses a ping', async () => {
        const world = makeWorld()
        const { service, run } = provide(world)
        const created = await run(service.create(USER, CREATE_INPUT))
        world.repo.recordPing.mockImplementationOnce(() =>
            Effect.succeed({ kind: 'rate_limited' })
        )
        const result = await run(
            service.ping({ token: created.ping.pingToken })
        )
        expect(result).toEqual({
            httpStatus: 429,
            body: HEARTBEAT_PING_RATE_LIMITED_BODY,
        })
        expect(JSON.stringify(result)).not.toContain(created.ping.pingToken)
        expect(JSON.stringify(result)).not.toContain(created.monitor.id)
        expect(world.pings).toHaveLength(0)
        expect(world.rows[0]?.state).toBe('unknown')
    })
})
