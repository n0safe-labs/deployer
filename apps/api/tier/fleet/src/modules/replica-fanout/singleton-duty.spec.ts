import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    ReplicaDutyNotLeader,
    ReplicaStaleFence,
} from './replica-fanout.errors'
import { SingletonDuty, type SingletonLeaderPort } from './singleton-duty'

import type {
    SingletonDutyFenceAcquireInput,
    SingletonDutyFenceRecordInput,
    SingletonDutyFenceReleaseInput,
    SingletonDutyFenceRenewInput,
    SingletonDutyFenceRepositoryShape,
} from './singleton-duty.repository'

type FakeRow = {
    id: string
    duty: string
    holderId: string
    epoch: number
    acquiredAt: Date
    expiresAt: Date
    releasedAt: Date | null
}

function makeFakeRepository() {
    const rows: FakeRow[] = []
    let nextId = 1
    const calls = { acquire: 0, renew: 0, release: 0, recordFence: 0 }

    const repository: SingletonDutyFenceRepositoryShape = {
        acquire: (input: SingletonDutyFenceAcquireInput) =>
            Effect.sync(() => {
                calls.acquire += 1
                const active = rows
                    .filter(
                        (row) =>
                            row.duty === input.duty && row.releasedAt === null
                    )
                    .sort((a, b) => b.epoch - a.epoch)[0]
                if (
                    active !== undefined &&
                    active.holderId !== input.holderId &&
                    active.expiresAt.getTime() > input.now.getTime()
                ) {
                    return null
                }
                const maxEpoch = rows
                    .filter((row) => row.duty === input.duty)
                    .reduce((max, row) => Math.max(max, row.epoch), 0)
                for (const row of rows) {
                    if (row.duty === input.duty && row.releasedAt === null) {
                        row.releasedAt = input.now
                    }
                }
                const row: FakeRow = {
                    id: `fence-${String(nextId++)}`,
                    duty: input.duty,
                    holderId: input.holderId,
                    epoch: maxEpoch + 1,
                    acquiredAt: input.now,
                    expiresAt: new Date(input.now.getTime() + input.ttlMs),
                    releasedAt: null,
                }
                rows.push(row)
                return { ...row }
            }),
        renew: (input: SingletonDutyFenceRenewInput) =>
            Effect.sync(() => {
                calls.renew += 1
                const row = rows.find(
                    (candidate) =>
                        candidate.duty === input.duty &&
                        candidate.holderId === input.holderId &&
                        candidate.epoch === input.epoch &&
                        candidate.releasedAt === null &&
                        candidate.expiresAt.getTime() > input.now.getTime()
                )
                if (row === undefined) return null
                row.expiresAt = new Date(input.now.getTime() + input.ttlMs)
                return { ...row }
            }),
        release: (input: SingletonDutyFenceReleaseInput) =>
            Effect.sync(() => {
                calls.release += 1
                for (const row of rows) {
                    if (
                        row.duty === input.duty &&
                        row.holderId === input.holderId &&
                        row.epoch === input.epoch &&
                        row.releasedAt === null
                    ) {
                        row.releasedAt = input.now
                    }
                }
            }),
        recordFence: (input: SingletonDutyFenceRecordInput) =>
            Effect.sync(() => {
                calls.recordFence += 1
                const row = rows.find(
                    (candidate) =>
                        candidate.duty === input.duty &&
                        candidate.holderId === input.holderId &&
                        candidate.epoch === input.epoch &&
                        candidate.releasedAt === null &&
                        candidate.expiresAt.getTime() > input.now.getTime()
                )
                if (row === undefined) return null
                row.expiresAt = new Date(input.now.getTime() + input.ttlMs)
                return { ...row }
            }),
    }
    return { repository, rows, calls }
}

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<E> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected effect failure')
    return Cause.squash(exit.cause) as E
}

const NOW = new Date('2026-12-22T00:00:00Z')

describe('SingletonDuty', () => {
    it('executes the callback with the acquired fencing epoch as leader', async () => {
        const { repository, calls, rows } = makeFakeRepository()
        const duty = new SingletonDuty.live(repository, {
            holderId: 'replica-a',
            now: () => NOW,
            ttlMs: 30_000,
        })
        let seenEpoch = 0
        const result = await Effect.runPromise(
            duty.runAsLeader('fleet.status-sweep', (epoch) => {
                seenEpoch = epoch
                return Effect.succeed('ran')
            })
        )
        expect(result).toBe('ran')
        expect(seenEpoch).toBe(1)
        expect(calls.acquire).toBe(1)
        expect(calls.release).toBe(1)
        expect(rows[0]?.releasedAt).toEqual(NOW)
    })

    it('refuses a follower with ReplicaDutyNotLeader and does not run the callback', async () => {
        const { repository } = makeFakeRepository()
        const leader = new SingletonDuty.live(repository, {
            holderId: 'replica-a',
            now: () => NOW,
            ttlMs: 30_000,
        })
        await Effect.runPromise(
            leader.runAsLeader('fleet.status-sweep', (epoch) =>
                Effect.succeed(epoch)
            )
        )
        // Reacquire as the peer so the first holder is now a follower.
        await Effect.runPromise(
            repository.acquire({
                duty: 'fleet.status-sweep',
                holderId: 'replica-b',
                now: NOW,
                ttlMs: 30_000,
            })
        )
        const follower = new SingletonDuty.live(repository, {
            holderId: 'replica-a',
            now: () => NOW,
            ttlMs: 30_000,
        })
        let ran = false
        const error = await failureOf(
            follower.runAsLeader('fleet.status-sweep', () => {
                ran = true
                return Effect.succeed('nope')
            })
        )
        expect(error).toBeInstanceOf(ReplicaDutyNotLeader)
        expect(ran).toBe(false)
    })

    it('rejects a stale fencing epoch with ReplicaStaleFence', async () => {
        const { repository } = makeFakeRepository()
        const first = new SingletonDuty.live(repository, {
            holderId: 'replica-a',
            now: () => NOW,
            ttlMs: 30_000,
        })
        await Effect.runPromise(
            first.runAsLeader('fleet.status-sweep', (epoch) =>
                Effect.succeed(epoch)
            )
        )
        const second = new SingletonDuty.live(repository, {
            holderId: 'replica-b',
            now: () => NOW,
            ttlMs: 30_000,
        })
        const epoch = await Effect.runPromise(
            second.runAsLeader('fleet.status-sweep', (current) =>
                Effect.map(
                    second.recordFence('fleet.status-sweep', current),
                    () => current
                )
            )
        )
        expect(epoch).toBe(2)
        const error = await failureOf(
            first.recordFence('fleet.status-sweep', 1)
        )
        expect(error).toBeInstanceOf(ReplicaStaleFence)
    })

    it('accepts a ControlPlaneLeaderService-shaped leader port', async () => {
        let leader = true
        let epoch = 7
        const port: SingletonLeaderPort = {
            isLeader: () => leader,
            epoch: () => epoch,
            tryAcquire: () => Effect.succeed(leader),
        }
        const duty = new SingletonDuty.live(undefined, {
            holderId: 'replica-a',
            leader: port,
        })
        expect(
            await Effect.runPromise(
                duty.runAsLeader('fleet.sweep', (value) =>
                    Effect.succeed(value)
                )
            )
        ).toBe(7)
        expect(
            await Effect.runPromise(duty.recordFence('fleet.sweep', 7))
        ).toBe(7)

        leader = false
        epoch = 8
        const error = await failureOf(duty.recordFence('fleet.sweep', 7))
        expect(error).toBeInstanceOf(ReplicaStaleFence)
        const notLeader = await failureOf(
            duty.runAsLeader('fleet.sweep', () => Effect.succeed('no'))
        )
        expect(notLeader).toBeInstanceOf(ReplicaDutyNotLeader)
    })
})
