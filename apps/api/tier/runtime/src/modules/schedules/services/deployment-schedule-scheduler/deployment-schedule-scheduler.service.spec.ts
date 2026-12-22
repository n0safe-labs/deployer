/* eslint-disable @typescript-eslint/no-unnecessary-type-arguments -- CI/local Bun linter disagreement on Effect type defaults. */
import { Effect, Queue } from 'effect'
import { TestClock } from 'effect/testing'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    DeploymentScheduleRepository,
    type DeploymentScheduleOutcomeInput,
    type DueDeploymentSchedule,
} from '../../repositories/deployment-schedule.repository'
import { ScheduleDeploymentDispatchPort } from '../../schedule.ports'

import { DeploymentScheduleScheduler } from './deployment-schedule-scheduler.service'
import { ServiceScheduleWakeup } from '../service-schedule-wakeup.service'

const START = Date.UTC(2026, 0, 5, 10, 0, 0)
const LEASE = 'runtime/deployment-schedules'

const candidate = (
    overrides: Partial<DueDeploymentSchedule> = {}
): DueDeploymentSchedule => ({
    serviceId: '0d6f3c2a-1b4e-4f5a-8c7d-9e0f1a2b3c4d',
    projectId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    // Three days before `START`: several daily occurrences are already due.
    createdAt: new Date(Date.UTC(2026, 0, 2, 3, 0, 0)),
    providerConfig: {
        releaseMode: 'schedule',
        releaseSchedule: '0 3 * * *',
        releaseTimezone: 'UTC',
        releaseCatchUp: 'runOnce',
        environment: 'production',
    },
    lastSlot: null,
    lastRunAt: null,
    nextRunAt: null,
    ...overrides,
})

function harness(options?: {
    readonly leader?: boolean
    readonly nodeConfigured?: boolean
}) {
    let current: DueDeploymentSchedule | null = candidate()
    const records: DeploymentScheduleOutcomeInput[] = []
    const dispatched: { serviceId: string; environment?: string }[] = []
    let recordFails: (input: DeploymentScheduleOutcomeInput) => boolean = () =>
        false
    let dispatchFails = false
    let dispatchDeploymentId = 'deployment-1'

    const repository = {
        dueSchedules: vi.fn(() =>
            Effect.succeed(current === null ? [] : [current])
        ),
        recordOutcome: vi.fn((input: DeploymentScheduleOutcomeInput) =>
            Effect.suspend(() => {
                if (recordFails(input)) {
                    return Effect.fail(new Error('state write failed'))
                }
                records.push(input)
                if (current !== null) {
                    current = {
                        ...current,
                        lastSlot: input.slot,
                        lastRunAt: input.ranAt,
                        nextRunAt: input.nextRunAt,
                    }
                }
                return Effect.succeed({
                    serviceId: input.serviceId,
                    lastSlot: input.slot,
                    lastRunAt: input.ranAt,
                    lastDeploymentId: input.deploymentId ?? null,
                    lastOutcome: input.outcome,
                    lastReason: input.reason ?? null,
                    nextRunAt: input.nextRunAt,
                    rowVersion: records.length,
                    createdAt: new Date(START),
                    updatedAt: new Date(START),
                })
            })
        ),
        listStates: vi.fn(() => Effect.succeed([])),
    }

    const dispatcher = {
        triggerDeploymentAsSystem: vi.fn(
            (input: { serviceId: string; environment?: string }) => {
                dispatched.push(input)
                return dispatchFails
                    ? Effect.fail(new Error('queue unavailable'))
                    : Effect.succeed({
                          id: dispatchDeploymentId,
                          status: 'queued',
                      })
            }
        ),
    }

    let holder: string | null = options?.leader === false ? 'other' : null
    let nodeConfigured = options?.nodeConfigured !== false
    const leader = {
        isLeader: vi.fn((_lease?: string) => holder === 'me'),
        tryAcquire: vi.fn((_lease?: string) =>
            Effect.sync(() => {
                holder ??= 'me'
                return holder === 'me'
            })
        ),
        release: vi.fn((_lease?: string) =>
            Effect.sync(() => {
                if (holder === 'me') holder = null
            })
        ),
    }

    const node = {
        find: () =>
            Effect.succeed({
                setupState: nodeConfigured ? 'setup_done' : 'setup_in_progress',
            }),
    }

    const doorbell = Effect.runSync(Queue.sliding<undefined>(1))
    const wakeup = {
        queue: doorbell,
        publish: () =>
            Effect.sync(() => Queue.offerUnsafe(doorbell, undefined)),
        ring: () => Effect.sync(() => Queue.offerUnsafe(doorbell, undefined)),
        await: () => Queue.take(doorbell).pipe(Effect.asVoid),
    }

    const setCurrent = (next: DueDeploymentSchedule | null) => {
        current = next
    }
    const setNodeConfigured = (next: boolean) => {
        nodeConfigured = next
    }
    const failRecordWhen = (
        predicate: (input: DeploymentScheduleOutcomeInput) => boolean
    ) => {
        recordFails = predicate
    }
    const failDispatch = (next: boolean) => {
        dispatchFails = next
    }

    return {
        repository,
        dispatcher,
        leader,
        node,
        wakeup,
        records,
        dispatched,
        setCurrent,
        setNodeConfigured,
        failRecordWhen,
        failDispatch,
        setDispatchDeploymentId: (id: string) => {
            dispatchDeploymentId = id
        },
        current: () => current,
    }
}

type Harness = ReturnType<typeof harness>

function provide<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    h: Harness
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(
            DeploymentScheduleRepository,
            h.repository as never
        ),
        Effect.provideService(
            ScheduleDeploymentDispatchPort,
            h.dispatcher as never
        ),
        Effect.provideService(LocalNodeConfig, h.node as never),
        Effect.provideService(ControlPlaneLeaderService, h.leader as never),
        Effect.provideService(ServiceScheduleWakeup, h.wakeup as never)
    ) as Effect.Effect<A, E>
}

const runCycle = (h: Harness) =>
    Effect.runPromise(
        Effect.provide(
            Effect.gen(function* () {
                yield* TestClock.setTime(START)
                return yield* provide(
                    new DeploymentScheduleScheduler.live().runCycle(),
                    h
                )
            }),
            TestClock.layer()
        )
    )

describe('DeploymentScheduleScheduler', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('deploys the current slot through the system path and records it', async () => {
        const h = harness()
        h.setDispatchDeploymentId('deployment-42')

        const next = await runCycle(h)

        expect(h.dispatched).toHaveLength(1)
        expect(h.dispatched[0]).toEqual(
            expect.objectContaining({
                serviceId: '0d6f3c2a-1b4e-4f5a-8c7d-9e0f1a2b3c4d',
                environment: 'production',
                source: expect.objectContaining({ sourceType: 'custom' }),
            })
        )
        // The slot is claimed before dispatch, then settled as deployed.
        expect(h.records.map((record) => record.reason)).toEqual([
            'dispatching',
            null,
        ])
        expect(h.records[0]?.outcome).toBe('failed')
        expect(h.records[1]).toEqual(
            expect.objectContaining({
                outcome: 'deployed',
                deploymentId: 'deployment-42',
                slot: '2026-01-05T03:00:00.000Z',
            })
        )
        expect(next?.toISOString()).toBe('2026-01-06T03:00:00.000Z')
    })

    it('records a skip and never invents an environment', async () => {
        const h = harness()
        h.setCurrent(
            candidate({
                providerConfig: {
                    releaseMode: 'schedule',
                    releaseSchedule: '0 3 * * *',
                    releaseCatchUp: 'runOnce',
                },
            })
        )

        const next = await runCycle(h)

        expect(h.dispatched).toEqual([])
        expect(h.records).toEqual([
            expect.objectContaining({
                outcome: 'skipped',
                reason: 'no_environment',
            }),
        ])
        expect(next?.toISOString()).toBe('2026-01-06T03:00:00.000Z')
    })

    it('records a draft service candidate as skipped and never dispatches', async () => {
        const h = harness()
        h.setCurrent(candidate({ serviceState: 'draft' }))

        const next = await runCycle(h)

        expect(h.dispatched).toEqual([])
        expect(h.records).toEqual([
            expect.objectContaining({
                outcome: 'skipped',
                reason: 'service_draft',
                slot: '2026-01-05T03:00:00.000Z',
            }),
        ])
        expect(next?.toISOString()).toBe('2026-01-06T03:00:00.000Z')
    })

    it('consumes missed slots under skip instead of deploying them', async () => {
        const h = harness()
        h.setCurrent(
            candidate({
                providerConfig: {
                    releaseMode: 'schedule',
                    releaseSchedule: '0 3 * * *',
                    releaseCatchUp: 'skip',
                    environment: 'production',
                },
            })
        )

        const next = await runCycle(h)

        expect(h.dispatched).toEqual([])
        expect(h.records).toEqual([
            expect.objectContaining({
                outcome: 'skipped',
                reason: 'catch_up_skip',
                slot: '2026-01-05T03:00:00.000Z',
            }),
        ])
        expect(next?.toISOString()).toBe('2026-01-06T03:00:00.000Z')
    })

    it('records a dispatch failure and keeps the loop alive', async () => {
        const h = harness()
        h.failDispatch(true)

        const next = await runCycle(h)

        expect(h.dispatched).toHaveLength(1)
        expect(h.records.at(-1)).toEqual(
            expect.objectContaining({
                outcome: 'failed',
                reason: 'queue unavailable',
            })
        )
        expect(next?.toISOString()).toBe('2026-01-06T03:00:00.000Z')
    })

    it('does not dispatch a slot the state already names', async () => {
        const h = harness()
        h.setCurrent(
            candidate({
                lastSlot: '2026-01-05T03:00:00.000Z',
                lastRunAt: new Date('2026-01-05T03:00:00.000Z'),
            })
        )

        const next = await runCycle(h)

        expect(h.dispatched).toEqual([])
        expect(h.records).toEqual([])
        expect(next?.toISOString()).toBe('2026-01-06T03:00:00.000Z')
    })

    it('does not dispatch twice when the post-dispatch state write fails', async () => {
        const h = harness()
        h.failRecordWhen((input) => input.outcome === 'deployed')

        await runCycle(h)
        // The pre-dispatch claim advanced the slot; a second cycle must not queue it again.
        await runCycle(h)

        expect(h.dispatched).toHaveLength(1)
    })

    it('does not dispatch when the slot cannot be claimed', async () => {
        const h = harness()
        h.failRecordWhen(() => true)

        const next = await runCycle(h)

        expect(h.dispatched).toEqual([])
        // The cycle comes straight back rather than waiting for the next occurrence.
        expect(next?.getTime()).toBe(START + 5_000)
    })

    it('waits on the next occurrence when nothing is due yet', async () => {
        const h = harness()
        h.setCurrent(
            candidate({
                createdAt: new Date(Date.UTC(2026, 0, 5, 3, 0, 0)),
                lastRunAt: new Date(Date.UTC(2026, 0, 5, 3, 0, 0)),
            })
        )

        const next = await runCycle(h)

        expect(h.dispatched).toEqual([])
        expect(h.records).toEqual([])
        expect(next?.toISOString()).toBe('2026-01-06T03:00:00.000Z')
    })

    it('uses its own lease, never the workload scheduler lease', async () => {
        const h = harness()
        await runCycle(h)

        expect(h.leader.isLeader).toHaveBeenCalledWith(LEASE)
        expect(h.leader.tryAcquire).toHaveBeenCalledWith(LEASE)
        expect(
            h.leader.isLeader.mock.calls.every(([lease]) => lease === LEASE)
        ).toBe(true)
        expect(
            h.leader.tryAcquire.mock.calls.every(([lease]) => lease === LEASE)
        ).toBe(true)
    })

    it('lets a replica that does not hold the duty sleep without deploying', async () => {
        const h = harness({ leader: false })
        const next = await runCycle(h)

        expect(h.dispatched).toEqual([])
        expect(next?.toISOString()).toBe('2026-01-06T03:00:00.000Z')
    })

    it('does not take the lease on a node that has not finished setup', async () => {
        const h = harness({ nodeConfigured: false })
        const next = await runCycle(h)

        expect(h.dispatched).toEqual([])
        expect(h.leader.tryAcquire).not.toHaveBeenCalled()
        expect(h.leader.release).toHaveBeenCalledWith(LEASE)
        expect(next?.getTime()).toBe(START + 30_000)
    })
})
