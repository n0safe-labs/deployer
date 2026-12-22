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

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    HeartbeatNotificationPort,
    type HeartbeatNotificationEvent,
    type HeartbeatNotificationOutcome,
    type HeartbeatNotificationPortShape,
} from '../heartbeat-notification.port'
import { HeartbeatNotificationLedgerRepository } from '../repositories/heartbeat-notification.repository'
import { HeartbeatMonitorRepository } from '../repositories/heartbeat-monitor.repository'

import {
    HEARTBEAT_EVALUATOR_INTERVAL_MS,
    HeartbeatEvaluatorService,
    type HeartbeatEvaluatorTickResult,
} from './heartbeat-evaluator.service'

import type { HeartbeatEvaluatorRequirements } from './heartbeat-evaluator.service'
import type {
    HeartbeatEvaluatorStateRecord,
    HeartbeatMonitorEventRecord,
    HeartbeatMonitorRecord,
} from '../repositories/heartbeat-monitor.repository'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const INTERVAL_MS = HEARTBEAT_EVALUATOR_INTERVAL_MS

function monitorRow(
    id: string,
    overrides: Partial<HeartbeatMonitorRecord> = {}
): HeartbeatMonitorRecord {
    return {
        id,
        organizationId: 'org-1',
        projectId: null,
        serviceId: null,
        name: `Monitor ${id}`,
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

function makeWorld(
    seed: {
        readonly monitors?: readonly HeartbeatMonitorRecord[]
        readonly evaluator?: Partial<HeartbeatEvaluatorStateRecord>
        readonly notification?: HeartbeatNotificationPortShape
    } = {}
) {
    const rows = (seed.monitors ?? []).map((row) => ({ ...row }))
    const events: HeartbeatMonitorEventRecord[] = []
    const dedupe = new Set<string>()
    let eventSequence = 0
    const evaluator: HeartbeatEvaluatorStateRecord = {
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
        ...seed.evaluator,
    }

    const apply = (input: {
        monitorId: string
        expectedState: HeartbeatMonitorRecord['state']
        expectedLastPingAt: Date | null
        nextState: HeartbeatMonitorRecord['state']
        occurredAt: Date
        kind: 'late' | 'down' | 'recovered'
        dedupeKey: string
        detail: Record<string, unknown>
    }) => {
        const row = rows.find((candidate) => candidate.id === input.monitorId)
        if (row?.status !== 'active') {
            return Effect.succeed({
                applied: false,
                eventId: null as string | null,
            })
        }
        if (
            row.state !== input.expectedState ||
            (row.lastPingAt?.getTime() ?? null) !==
                (input.expectedLastPingAt?.getTime() ?? null)
        ) {
            return Effect.succeed({
                applied: false,
                eventId: null as string | null,
            })
        }
        row.state = input.nextState
        row.lastStateChangedAt = input.occurredAt
        row.updatedAt = input.occurredAt
        if (dedupe.has(input.dedupeKey)) {
            return Effect.succeed({
                applied: true,
                eventId: null as string | null,
            })
        }
        dedupe.add(input.dedupeKey)
        eventSequence += 1
        const event: HeartbeatMonitorEventRecord = {
            id: `00000000-0000-4000-8000-${String(eventSequence).padStart(12, '0')}`,
            monitorId: input.monitorId,
            kind: input.kind,
            previousState: input.expectedState,
            nextState: input.nextState,
            occurredAt: input.occurredAt,
            detail: { ...input.detail },
            dedupeKey: input.dedupeKey,
        }
        events.push(event)
        return Effect.succeed({
            applied: true,
            eventId: event.id,
        })
    }

    const originalApply = vi.fn(apply)
    const repo = {
        claimEvaluatorLease: vi.fn(
            (input: {
                owner: string
                ttlMs: number
                now: Date
            }): Effect.Effect<boolean, StorageFailure> => {
                if (
                    evaluator.leaseOwner !== null &&
                    evaluator.leaseExpiresAt !== null &&
                    evaluator.leaseExpiresAt.getTime() > input.now.getTime()
                ) {
                    return Effect.succeed(false)
                }
                evaluator.leaseOwner = input.owner
                evaluator.leaseExpiresAt = new Date(
                    input.now.getTime() + input.ttlMs
                )
                evaluator.lastStartedAt = input.now
                evaluator.updatedAt = input.now
                return Effect.succeed(true)
            }
        ),
        finishEvaluatorRun: vi.fn(
            (input: {
                owner: string
                startedAt: Date
                finishedAt: Date
                error: string | null
                evaluatedMonitors: number
                transitions: number
            }) => {
                if (evaluator.leaseOwner !== input.owner) {
                    return Effect.void
                }
                evaluator.leaseOwner = null
                evaluator.leaseExpiresAt = null
                evaluator.lastStartedAt = input.startedAt
                evaluator.lastFinishedAt = input.finishedAt
                evaluator.lastError = input.error
                evaluator.updatedAt = input.finishedAt
                if (input.error === null) {
                    evaluator.lastSuccessAt = input.finishedAt
                    evaluator.evaluatedMonitors = input.evaluatedMonitors
                    evaluator.transitions = input.transitions
                }
                return Effect.void
            }
        ),
        listActiveMonitors: vi.fn(
            (input: {
                limit: number
                afterId?: string | null
            }): Effect.Effect<HeartbeatMonitorRecord[], StorageFailure> =>
                Effect.succeed(
                    rows
                        .filter(
                            (row) =>
                                row.status === 'active' &&
                                (input.afterId === null ||
                                    input.afterId === undefined ||
                                    row.id > input.afterId)
                        )
                        .sort((left, right) =>
                            left.id < right.id ? -1 : left.id > right.id ? 1 : 0
                        )
                        .slice(0, input.limit)
                        .map((row) => ({ ...row }))
                )
        ),
        applyStateTransition: originalApply,
        attachNotificationOutcome: vi.fn(
            (eventId: string, outcome: Readonly<Record<string, unknown>>) => {
                const event = events.find((entry) => entry.id === eventId)
                if (event !== undefined) {
                    event.detail = { ...event.detail, notification: outcome }
                }
                return Effect.void
            }
        ),
        readEvaluatorState: vi.fn(() => Effect.succeed({ ...evaluator })),
    }
    const notify = vi.fn((_event: HeartbeatNotificationEvent) =>
        Effect.succeed<HeartbeatNotificationOutcome>({
            status: 'delivered',
            dependency: null,
            reason: null,
        })
    )
    const notificationPort: HeartbeatNotificationPortShape =
        seed.notification ?? { notify }
    return {
        rows,
        events,
        evaluator,
        repo,
        originalApply,
        notifications: notificationPort,
        notify,
    }
}

function makeService(
    world: ReturnType<typeof makeWorld>,
    options: {
        readonly owner?: string
        readonly batchSize?: number
        readonly now?: () => Date
    } = {}
) {
    const service = new HeartbeatEvaluatorService.live({
        owner: options.owner ?? 'replica-a',
        intervalMs: INTERVAL_MS,
        batchSize: options.batchSize,
        now: options.now ?? (() => NOW),
    })
    const run = (
        effect: Effect.Effect<
            HeartbeatEvaluatorTickResult,
            never,
            HeartbeatEvaluatorRequirements
        >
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

describe('HeartbeatEvaluatorService state transitions', () => {
    it('keeps never-pinged monitors unknown and leaves healthy boundary monitors untouched', async () => {
        const world = makeWorld({
            monitors: [
                monitorRow('11111111-1111-4111-8111-111111111111', {
                    lastPingAt: new Date(NOW.getTime() - 60_000),
                    state: 'healthy',
                }),
                monitorRow('22222222-2222-4222-8222-222222222222', {
                    state: 'unknown',
                    lastPingAt: null,
                    lastStateChangedAt: null,
                }),
            ],
        })
        const { service, run } = makeService(world)
        const result = await run(service.tick(NOW))
        expect(result).toEqual({
            leaseHeld: true,
            evaluatedMonitors: 2,
            transitions: 0,
            error: null,
        })
        expect(world.events).toEqual([])
        expect(world.notify).not.toHaveBeenCalled()
        expect(world.evaluator).toMatchObject({
            leaseOwner: null,
            leaseExpiresAt: null,
            lastSuccessAt: NOW,
            evaluatedMonitors: 2,
            transitions: 0,
            lastError: null,
        })
    })

    it('persists late/down transitions, notifies with secret-free payloads, and is idempotent', async () => {
        const world = makeWorld({
            monitors: [
                monitorRow('11111111-1111-4111-8111-111111111111', {
                    lastPingAt: new Date(NOW.getTime() - 61_000),
                }),
                monitorRow('22222222-2222-4222-8222-222222222222', {
                    lastPingAt: new Date(NOW.getTime() - 90_001),
                }),
                monitorRow('33333333-3333-4333-8333-333333333333', {
                    lastPingAt: new Date(NOW.getTime() - 90_000),
                }),
            ],
        })
        const { service, run } = makeService(world)
        const first = await run(service.tick(NOW))
        expect(first).toMatchObject({
            leaseHeld: true,
            evaluatedMonitors: 3,
            transitions: 3,
            error: null,
        })
        expect(world.events.map((event) => event.kind).sort()).toEqual([
            'down',
            'late',
            'late',
        ])
        expect(world.notify).toHaveBeenCalledTimes(3)
        for (const call of world.notify.mock.calls) {
            const payload = call[0]
            expect(JSON.stringify(payload)).not.toContain('tokenHash')
            expect(JSON.stringify(payload)).not.toContain('pingToken')
            expect(payload).not.toHaveProperty('tokenHash')
            expect(payload).not.toHaveProperty('pingToken')
            expect(payload.source).toBe('heartbeat-evaluator')
            expect(payload.eventId).toBe(
                world.events.find(
                    (event) =>
                        event.kind === payload.kind &&
                        event.monitorId === payload.monitorId
                )?.id
            )
        }
        for (const event of world.events) {
            expect(event.detail).toMatchObject({
                notification: { status: 'delivered' },
            })
        }
        const second = await run(service.tick(NOW))
        expect(second).toMatchObject({ transitions: 0, evaluatedMonitors: 3 })
        expect(world.events).toHaveLength(3)
        expect(world.notify).toHaveBeenCalledTimes(3)
    })

    it('does not overwrite a concurrent ping that changes lastPingAt', async () => {
        const world = makeWorld({
            monitors: [
                monitorRow('11111111-1111-4111-8111-111111111111', {
                    lastPingAt: new Date(NOW.getTime() - 61_000),
                }),
            ],
        })
        world.repo.applyStateTransition.mockImplementationOnce(
            (input: Parameters<typeof world.originalApply>[0]) => {
                const row = world.rows[0]
                if (row !== undefined) {
                    row.lastPingAt = new Date(NOW.getTime() - 1_000)
                    row.state = 'healthy'
                }
                return world.originalApply(input)
            }
        )
        const { service, run } = makeService(world)
        const result = await run(service.tick(NOW))
        expect(result).toMatchObject({ transitions: 0 })
        expect(world.events).toEqual([])
        expect(world.notify).not.toHaveBeenCalled()
        expect(world.rows[0]?.state).toBe('healthy')
    })

    it('skips paused/revoked monitors returned by a defensive batch', async () => {
        const world = makeWorld({
            monitors: [
                monitorRow('11111111-1111-4111-8111-111111111111', {
                    status: 'paused',
                    pausedAt: NOW,
                    lastPingAt: new Date(NOW.getTime() - 10_000_000),
                }),
            ],
        })
        world.repo.listActiveMonitors.mockImplementationOnce(() =>
            Effect.succeed(world.rows.map((row) => ({ ...row })))
        )
        const { service, run } = makeService(world)
        const result = await run(service.tick(NOW))
        expect(result).toMatchObject({
            leaseHeld: true,
            evaluatedMonitors: 0,
            transitions: 0,
        })
        expect(world.events).toEqual([])
        expect(world.notify).not.toHaveBeenCalled()
    })

    it('records a refused notification outcome without inventing delivery', async () => {
        const world = makeWorld({
            monitors: [
                monitorRow('11111111-1111-4111-8111-111111111111', {
                    lastPingAt: new Date(NOW.getTime() - 90_001),
                }),
            ],
            notification: {
                notify: vi.fn(() =>
                    Effect.succeed({
                        status: 'refused' as const,
                        dependency: 'heartbeat-webhook',
                        reason: 'webhook refused',
                    })
                ),
            },
        })
        const { service, run } = makeService(world)
        await run(service.tick(NOW))
        expect(world.events[0]?.detail).toMatchObject({
            notification: {
                status: 'refused',
                dependency: 'heartbeat-webhook',
                reason: 'webhook refused',
            },
        })
        expect(JSON.stringify(world.events[0]?.detail ?? {})).not.toContain(
            'delivered'
        )
    })
})

describe('HeartbeatEvaluatorService lease and batch bounds', () => {
    it('skips when another replica holds a live lease and takes over an expired lease', async () => {
        const world = makeWorld({
            monitors: [
                monitorRow('11111111-1111-4111-8111-111111111111', {
                    lastPingAt: new Date(NOW.getTime() - 90_001),
                }),
            ],
            evaluator: {
                leaseOwner: 'replica-other',
                leaseExpiresAt: new Date(NOW.getTime() + 1_000),
            },
        })
        const { service, run } = makeService(world)
        const skipped = await run(service.tick(NOW))
        expect(skipped).toEqual({
            leaseHeld: false,
            evaluatedMonitors: 0,
            transitions: 0,
            error: null,
        })
        expect(world.events).toEqual([])
        expect(world.evaluator.leaseOwner).toBe('replica-other')

        // Exactly at expiry the lease is stale and may be taken over.
        world.evaluator.leaseExpiresAt = new Date(NOW.getTime())
        const taken = await run(service.tick(NOW))
        expect(taken).toMatchObject({
            leaseHeld: true,
            evaluatedMonitors: 1,
            transitions: 1,
        })
        expect(world.evaluator.leaseOwner).toBeNull()
        expect(world.events[0]?.kind).toBe('down')
    })

    it('only finishes/releases the lease held by its own owner', async () => {
        const world = makeWorld({
            evaluator: {
                leaseOwner: 'replica-other',
                leaseExpiresAt: new Date(NOW.getTime() + 60_000),
            },
        })
        await Effect.runPromise(
            world.repo
                .finishEvaluatorRun({
                    owner: 'replica-a',
                    startedAt: NOW,
                    finishedAt: NOW,
                    error: null,
                    evaluatedMonitors: 9,
                    transitions: 9,
                })
                .pipe(Effect.provideService(DatabasePort, {} as never))
        )
        expect(world.evaluator).toMatchObject({
            leaseOwner: 'replica-other',
            evaluatedMonitors: 0,
            transitions: 0,
        })
    })

    it('records a failed tick without clearing the previous success proof', async () => {
        const previousSuccess = new Date(NOW.getTime() - 30_000)
        const world = makeWorld({
            evaluator: {
                lastSuccessAt: previousSuccess,
                evaluatedMonitors: 4,
                transitions: 2,
            },
        })
        world.repo.listActiveMonitors.mockImplementationOnce(() =>
            Effect.fail(new StorageFailure({ cause: new Error('db down') }))
        )
        const { service, run } = makeService(world)
        const result = await run(service.tick(NOW))
        expect(result).toMatchObject({
            leaseHeld: true,
            evaluatedMonitors: 0,
            transitions: 0,
        })
        expect(result.error).not.toBeNull()
        expect(world.evaluator).toMatchObject({
            leaseOwner: null,
            leaseExpiresAt: null,
            lastSuccessAt: previousSuccess,
            evaluatedMonitors: 4,
            transitions: 2,
        })
        expect(world.evaluator.lastError).not.toBeNull()
    })

    it('walks active monitors in bounded batches across ticks', async () => {
        const world = makeWorld({
            monitors: [
                monitorRow('11111111-1111-4111-8111-111111111111', {
                    state: 'unknown',
                    lastPingAt: null,
                }),
                monitorRow('22222222-2222-4222-8222-222222222222', {
                    state: 'unknown',
                    lastPingAt: null,
                }),
                monitorRow('33333333-3333-4333-8333-333333333333', {
                    state: 'unknown',
                    lastPingAt: null,
                }),
            ],
        })
        const { service, run } = makeService(world, { batchSize: 2 })
        const first = await run(service.tick(NOW))
        expect(first.evaluatedMonitors).toBe(2)
        const second = await run(service.tick(NOW))
        expect(second.evaluatedMonitors).toBe(1)
        expect(world.repo.listActiveMonitors).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ limit: 2, afterId: null })
        )
        expect(world.repo.listActiveMonitors).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                limit: 2,
                afterId: '22222222-2222-4222-8222-222222222222',
            })
        )
    })

    it('returns a failed result instead of throwing when the lease claim fails', async () => {
        const world = makeWorld()
        world.repo.claimEvaluatorLease.mockImplementationOnce(() =>
            Effect.fail(new StorageFailure({ cause: new Error('claim down') }))
        )
        const { service, run } = makeService(world)
        const result = await run(service.tick(NOW))
        expect(result).toMatchObject({
            leaseHeld: false,
            evaluatedMonitors: 0,
            transitions: 0,
        })
        expect(result.error).not.toBeNull()
    })
})
