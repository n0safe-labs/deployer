import { Clock, Effect, Fiber, Queue } from 'effect'
import { TestClock } from 'effect/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ScheduleTickInput,
    type ServiceScheduleRun,
} from '../../repositories/service-schedule.repository'
import { ServiceScheduleRunner } from '../service-schedule-runner/service-schedule-runner.service'
import { ServiceScheduleWakeup } from '../service-schedule-wakeup.service'

import { ServiceScheduleScheduler } from './service-schedule-scheduler.service'

const MINUTE = 60_000
/** Mirrors the scheduler's bounded safety wake. */
const RECOVERY_DELAY_MS = 30_000
const START = Date.UTC(2026, 0, 1, 0, 0, 0)

const schedule = (
    overrides: Partial<ServiceSchedule> = {}
): ServiceSchedule => ({
    id: 'schedule-1',
    serviceId: 'service-1',
    name: 'heartbeat',
    enabled: true,
    kind: 'interval',
    expression: '1m',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'bun run beat',
    steps: null,
    placement: { provider: 'docker' },
    retries: 0,
    pausedAt: null,
    pausedBy: null,
    missedRunPolicy: 'run_once',
    retryBackoffSeconds: 0,
    timeoutSeconds: 60,
    ttlSeconds: 600,
    rowVersion: 0,
    createdAt: new Date(START - 5 * MINUTE),
    updatedAt: new Date(START - 5 * MINUTE),
    ...overrides,
})

const run = (id: string, scheduleId: string): ServiceScheduleRun => ({
    id,
    scheduleId,
    status: 'queued',
    trigger: 'clock',
    actor: null,
    scheduledFor: null,
    attempt: 1,
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    containerId: null,
    error: null,
    stepResults: null,
    logExcerpt: null,
    hasLogs: false,
    createdAt: new Date(START),
})

/**
 * The shared worksheet two scheduler replicas act on.
 *
 * `lastRunAt` is the durable anchor the real repository derives from run rows; the fake runner and
 * the fake skip writer move it from the TestClock, exactly as the repository's `created_at` does.
 */
function harness(options?: {
    readonly leader?: boolean
    readonly nodeConfigured?: boolean
}) {
    const lastRunAt = new Map<string, Date | null>()
    const starts: string[] = []
    const skips: string[] = []
    const skipInputs: {
        readonly scheduleId: string
        readonly error?: string | null
        readonly scheduledFor?: Date | null
    }[] = []
    let inputs: ScheduleTickInput[] = []
    let holder: string | null = options?.leader === false ? 'other' : null
    let nodeConfigured = options?.nodeConfigured !== false

    const repository = {
        listTickInputs: vi.fn(() =>
            Effect.succeed(
                inputs.map((input) => ({
                    ...input,
                    lastRunAt: lastRunAt.has(input.schedule.id)
                        ? (lastRunAt.get(input.schedule.id) ?? null)
                        : input.lastRunAt,
                }))
            )
        ),
        finishRun: vi.fn(() => Effect.succeed(null)),
        createRun: vi.fn(
            (input: {
                readonly scheduleId: string
                readonly trigger: string
                readonly status: string
                readonly error?: string | null
                readonly scheduledFor?: Date | null
            }) => {
                skips.push(input.scheduleId)
                skipInputs.push(input)
                return Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis
                    lastRunAt.set(input.scheduleId, new Date(now))
                    return run(`skip-${String(skips.length)}`, input.scheduleId)
                })
            }
        ),
    }

    const runner = {
        startRun: vi.fn(
            (input: {
                readonly scheduleId: string
                readonly trigger: string
                readonly replaceRunId?: string | null
            }) => {
                starts.push(input.scheduleId)
                return Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis
                    lastRunAt.set(input.scheduleId, new Date(now))
                    return run(`run-${String(starts.length)}`, input.scheduleId)
                })
            }
        ),
        executeRun: vi.fn(() => Effect.void),
    }

    /**
     * One replica's view of the shared duty. Replicas share `holder`, but each only sees the lease
     * as its own when it is the recorded owner — which is what makes an unconfigured replica that
     * grabbed the lease able to starve a configured one.
     */
    const leaderFor = (owner: string) => ({
        isLeader: vi.fn((_lease?: string) => holder === owner),
        tryAcquire: vi.fn((_lease?: string) =>
            Effect.sync(() => {
                holder ??= owner
                return holder === owner
            })
        ),
        release: vi.fn((_lease?: string) =>
            Effect.sync(() => {
                if (holder === owner) holder = null
            })
        ),
    })

    const leader = leaderFor('me')

    const node = {
        find: () =>
            Effect.succeed({
                setupState: nodeConfigured ? 'setup_done' : 'setup_in_progress',
            }),
    }

    const doorbell = Effect.runSync(Queue.sliding<undefined>(1))
    const ring = () => Queue.offerUnsafe(doorbell, undefined)
    const wakeup = {
        queue: doorbell,
        publish: () => Effect.sync(ring),
        ring: () => Effect.sync(ring),
        await: () => Queue.take(doorbell).pipe(Effect.asVoid),
    }

    const setInputs = (next: readonly ScheduleTickInput[]) => {
        inputs = next.map((input) => ({ ...input }))
    }

    const setNodeConfigured = (next: boolean) => {
        nodeConfigured = next
    }

    const current = (id: string): ScheduleTickInput | undefined =>
        inputs.find((input) => input.schedule.id === id)

    return {
        repository,
        runner,
        leader,
        leaderFor,
        node,
        wakeup,
        starts,
        skips,
        skipInputs,
        setInputs,
        setNodeConfigured,
        current,
        lastRunAt,
    }
}

type Harness = ReturnType<typeof harness>

function provide<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    h: Harness,
    leader: Harness['leader'] = h.leader
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(ServiceScheduleRepository, h.repository as never),
        Effect.provideService(ServiceScheduleRunner, h.runner as never),
        Effect.provideService(LocalNodeConfig, h.node as never),
        Effect.provideService(ControlPlaneLeaderService, leader as never),
        Effect.provideService(ServiceScheduleWakeup, h.wakeup as never)
    ) as Effect.Effect<A, E>
}

/** Three turns are enough for the forked loop to run its synchronous first cycle and block. */
const settle = Effect.gen(function* () {
    yield* Effect.yieldNow
    yield* Effect.yieldNow
    yield* Effect.yieldNow
})

describe('ServiceScheduleScheduler — event-driven clock', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('runs a due occurrence immediately and returns the next occurrence', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule(),
                lastRunAt: null,
                running: [],
            },
        ])

        const next = await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    const scheduler = new ServiceScheduleScheduler.live()
                    const result = yield* provide(scheduler.runCycle(), h)
                    return result
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual(['schedule-1'])
        expect(next?.getTime()).toBe(START + MINUTE)
    })

    it('computes a cron wake in the schedule timezone, not the host zone', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({
                    kind: 'cron',
                    expression: '0 9 * * *',
                    timezone: 'Europe/Berlin',
                    createdAt: new Date(START),
                }),
                lastRunAt: null,
                running: [],
            },
        ])

        const next = await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    return yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        // 09:00 in Berlin on 1 January is 08:00Z (CET), not 09:00Z.
        expect(next?.toISOString()).toBe('2026-01-01T08:00:00.000Z')
        expect(h.starts).toEqual([])
    })

    it('records a due occurrence as skipped while the previous run is within its TTL', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule(),
                lastRunAt: null,
                running: [
                    {
                        id: 'run-live',
                        startedAt: new Date(START - MINUTE),
                        createdAt: new Date(START - 2 * MINUTE),
                    },
                ],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual([])
        expect(h.skips).toEqual(['schedule-1'])
    })

    it('settles a TTL-dead run and then starts the due occurrence', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({ overlap: 'replace', ttlSeconds: 60 }),
                lastRunAt: null,
                running: [
                    {
                        id: 'run-dead',
                        startedAt: new Date(START - 10 * MINUTE),
                        createdAt: new Date(START - 10 * MINUTE),
                    },
                ],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.repository.finishRun).toHaveBeenCalledWith(
            'run-dead',
            expect.objectContaining({ status: 'failed' })
        )
        expect(h.starts).toEqual(['schedule-1'])
    })

    it('wakes exactly at the next occurrence, not on an interval', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({ createdAt: new Date(START) }),
                lastRunAt: null,
                running: [],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    const fiber = yield* Effect.forkChild(
                        provide(new ServiceScheduleScheduler.live().run(), h)
                    )

                    yield* settle
                    expect(h.starts).toEqual([])

                    yield* TestClock.adjust(MINUTE)
                    yield* settle
                    expect(h.starts).toEqual(['schedule-1'])

                    yield* Fiber.interrupt(fiber)
                }),
                TestClock.layer()
            )
        )
    })

    it('keeps re-checking on the safety poll while the node is not configured', async () => {
        const h = harness({ nodeConfigured: false })
        h.setInputs([{ schedule: schedule(), lastRunAt: null, running: [] }])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    const fiber = yield* Effect.forkChild(
                        provide(new ServiceScheduleScheduler.live().run(), h)
                    )

                    yield* settle
                    // A setup-pending node must not run the persisted schedule…
                    expect(h.starts).toEqual([])
                    expect(h.repository.listTickInputs).toHaveBeenCalledTimes(1)
                    // …and must not take the duty at all: a lease it only released on module
                    // destroy would starve every configured replica.
                    expect(h.leader.isLeader).not.toHaveBeenCalled()
                    expect(h.leader.tryAcquire).not.toHaveBeenCalled()
                    // A node that regressed after holding the lease gives it back.
                    expect(h.leader.release).toHaveBeenCalledWith(
                        'runtime/service-schedules'
                    )

                    // …but it must not sleep until that schedule's next occurrence either:
                    // the bounded wake re-checks, so finishing setup makes the work runnable.
                    yield* TestClock.adjust(RECOVERY_DELAY_MS)
                    yield* settle
                    expect(h.starts).toEqual([])
                    expect(h.repository.listTickInputs).toHaveBeenCalledTimes(2)
                    expect(h.leader.tryAcquire).not.toHaveBeenCalled()

                    yield* Fiber.interrupt(fiber)
                }),
                TestClock.layer()
            )
        )
    })

    it('lets a configured replica take the duty when an unconfigured replica ran first', async () => {
        const h = harness({ nodeConfigured: false })
        h.setInputs([{ schedule: schedule(), lastRunAt: null, running: [] }])
        // Two replicas over one shared lease. The setup-pending one must not claim it: the old
        // gate held the lock until module destroy, so a configured replica could never acquire it.
        const unconfiguredReplica = h.leaderFor('unconfigured-replica')
        const configuredReplica = h.leaderFor('configured-replica')

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h,
                        unconfiguredReplica
                    )
                    expect(h.starts).toEqual([])
                    expect(
                        unconfiguredReplica.tryAcquire
                    ).not.toHaveBeenCalled()

                    // The node finishes setup (or a configured peer polls): the duty is still free,
                    // so the occurrence runs immediately instead of waiting for the setup-pending
                    // replica to shut down.
                    h.setNodeConfigured(true)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h,
                        configuredReplica
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual(['schedule-1'])
        expect(configuredReplica.tryAcquire).toHaveBeenCalledWith(
            'runtime/service-schedules'
        )
    })

    it('polls on the bounded safety delay when nothing is scheduled', async () => {
        const h = harness()
        h.setInputs([])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    const fiber = yield* Effect.forkChild(
                        provide(new ServiceScheduleScheduler.live().run(), h)
                    )

                    yield* settle
                    expect(h.repository.listTickInputs).toHaveBeenCalledTimes(1)

                    // A null next is a safety poll, not `Effect.never`.
                    yield* TestClock.adjust(RECOVERY_DELAY_MS - 1)
                    yield* settle
                    expect(h.repository.listTickInputs).toHaveBeenCalledTimes(1)

                    yield* TestClock.adjust(1)
                    yield* settle
                    expect(h.repository.listTickInputs).toHaveBeenCalledTimes(2)

                    yield* Fiber.interrupt(fiber)
                }),
                TestClock.layer()
            )
        )
    })

    it('is woken before the deadline by a schedule mutation from a peer', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({
                    expression: '1h',
                    createdAt: new Date(START),
                }),
                lastRunAt: null,
                running: [],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    const fiber = yield* Effect.forkChild(
                        provide(new ServiceScheduleScheduler.live().run(), h)
                    )

                    yield* settle
                    expect(h.starts).toEqual([])

                    // A peer moved the anchor into the past and rang the doorbell; the loop
                    // recomputes from the row instead of waiting for the 1h sleep.
                    h.lastRunAt.set(
                        'schedule-1',
                        new Date(START - 2 * 60 * MINUTE)
                    )
                    const input = h.current('schedule-1')
                    if (input !== undefined) {
                        h.setInputs([
                            {
                                ...input,
                                lastRunAt: new Date(START - 2 * 60 * MINUTE),
                            },
                        ])
                    }
                    yield* h.wakeup.publish()
                    yield* settle
                    expect(h.starts).toEqual(['schedule-1'])

                    yield* Fiber.interrupt(fiber)
                }),
                TestClock.layer()
            )
        )
    })

    it('starts one run when two replicas wake for the same occurrence', async () => {
        const h = harness()
        h.setInputs([{ schedule: schedule(), lastRunAt: null, running: [] }])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    const first = new ServiceScheduleScheduler.live()
                    const second = new ServiceScheduleScheduler.live()
                    // One shared lease: both ask, only one becomes the leader.
                    yield* Effect.all(
                        [
                            provide(first.runCycle(), h),
                            provide(second.runCycle(), h),
                        ],
                        { concurrency: 2 }
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual(['schedule-1'])
    })

    it('does not replay an occurrence after a restart', async () => {
        const h = harness()
        h.setInputs([{ schedule: schedule(), lastRunAt: null, running: [] }])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                    // A new process over the same rows: the run row moved `lastRunAt`, so the
                    // same occurrence is not re-fired.
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual(['schedule-1'])
    })

    it('coalesces missed occurrences instead of firing once per interval', async () => {
        const h = harness()
        h.setInputs([{ schedule: schedule(), lastRunAt: null, running: [] }])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    const scheduler = new ServiceScheduleScheduler.live()
                    yield* provide(scheduler.runCycle(), h)
                    // Five intervals pass while the process was asleep/down: the ledger still
                    // records ONE run and re-anchors, matching the old tick semantics.
                    yield* TestClock.setTime(START + 5 * MINUTE)
                    yield* provide(scheduler.runCycle(), h)
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual(['schedule-1', 'schedule-1'])
    })

    it('does not fire after the loop is cancelled', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({ createdAt: new Date(START) }),
                lastRunAt: null,
                running: [],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    const fiber = yield* Effect.forkChild(
                        provide(new ServiceScheduleScheduler.live().run(), h)
                    )
                    yield* settle
                    yield* Fiber.interrupt(fiber)
                    yield* TestClock.adjust(2 * MINUTE)
                    yield* settle
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual([])
    })

    it('does not start a run while another replica holds the lease', async () => {
        const h = harness({ leader: false })
        h.setInputs([{ schedule: schedule(), lastRunAt: null, running: [] }])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual([])
    })

    it('never fires or records a paused schedule', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({ pausedAt: new Date(START - MINUTE) }),
                lastRunAt: null,
                running: [],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual([])
        expect(h.skips).toEqual([])
    })

    it('never fires or records a draft service schedule even if the repository returns it', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule(),
                lastRunAt: null,
                running: [],
                serviceState: 'draft',
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual([])
        expect(h.skips).toEqual([])
    })

    it('writes one missed-run row when the policy is skip', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({
                    expression: '1m',
                    missedRunPolicy: 'skip',
                    createdAt: new Date(START - 10 * MINUTE),
                }),
                lastRunAt: new Date(START - 10 * MINUTE),
                running: [],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual([])
        expect(h.skips).toEqual(['schedule-1'])
        expect(h.skipInputs[0]).toMatchObject({
            status: 'skipped',
            error: 'missed_run: skipped by policy',
            scheduledFor: new Date(START - 9 * MINUTE),
        })
    })

    it('does not label an overlap skip as a missed run under run_once', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({
                    expression: '1m',
                    missedRunPolicy: 'run_once',
                    createdAt: new Date(START - 10 * MINUTE),
                }),
                lastRunAt: new Date(START - 10 * MINUTE),
                running: [
                    {
                        id: 'run-live',
                        startedAt: new Date(START - MINUTE),
                        createdAt: new Date(START - 2 * MINUTE),
                    },
                ],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        // The slot is late, but the run was skipped because one is still
        // running; `run_once` never promised to drop it as missed.
        expect(h.starts).toEqual([])
        expect(h.skips).toEqual(['schedule-1'])
        expect(h.skipInputs[0]?.error ?? null).toBeNull()
    })

    it('fires the latest missed slot once when the policy is run_once', async () => {
        const h = harness()
        h.setInputs([
            {
                schedule: schedule({
                    expression: '1m',
                    missedRunPolicy: 'run_once',
                    createdAt: new Date(START - 10 * MINUTE),
                }),
                lastRunAt: new Date(START - 10 * MINUTE),
                running: [],
            },
        ])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        expect(h.starts).toEqual(['schedule-1'])
        // Coalesced: one run for the newest occurrence, not one per missed minute.
        expect(h.runner.startRun).toHaveBeenCalledWith(
            expect.objectContaining({
                scheduleId: 'schedule-1',
                scheduledFor: new Date(START),
            })
        )
    })

    it('asks for its own named lease, never the default control-plane lease', async () => {
        const h = harness()
        h.setInputs([{ schedule: schedule(), lastRunAt: null, running: [] }])

        await Effect.runPromise(
            Effect.provide(
                Effect.gen(function* () {
                    yield* TestClock.setTime(START)
                    yield* provide(
                        new ServiceScheduleScheduler.live().runCycle(),
                        h
                    )
                }),
                TestClock.layer()
            )
        )

        // The scheduler's gate is a duty of its own: sharing the default lease would let an
        // unrelated supervisor gate (or be gated by) every schedule on the node.
        expect(h.leader.isLeader).toHaveBeenCalledWith(
            'runtime/service-schedules'
        )
        expect(h.leader.tryAcquire).toHaveBeenCalledWith(
            'runtime/service-schedules'
        )
        expect(
            h.leader.isLeader.mock.calls.every(
                ([lease]) => lease === 'runtime/service-schedules'
            )
        ).toBe(true)
        expect(
            h.leader.tryAcquire.mock.calls.every(
                ([lease]) => lease === 'runtime/service-schedules'
            )
        ).toBe(true)
        // A configured replica keeps its duty; it never releases between cycles.
        expect(h.leader.release).not.toHaveBeenCalled()
    })
})
