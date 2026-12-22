import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    openRuntimeAdminJobStore,
    type RuntimeAdminJobStoredResult,
} from './runtime-admin-job-store'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-admin-job-store-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const RESULT: RuntimeAdminJobStoredResult = {
    taskId: 'task-1',
    exitCode: 0,
    outputTruncated: false,
    timedOut: false,
    durationMs: 12,
}

const input = (overrides: Record<string, unknown> = {}) => ({
    jobId: 'job-1',
    nodeId: 'node-a',
    idempotencyKey: 'runtime-job:job-1:1',
    requestHash: 'hash-1',
    leaseOwner: 'worker-1',
    attempt: 1,
    leaseMs: 1_000,
    now: 1_000,
    ...overrides,
})

describe('runtime admin job store', () => {
    it('acquires, heartbeats only for its owner, completes, and replays idempotently', async () => {
        const store = await openRuntimeAdminJobStore(freshDir())
        await expect(run(store.beginExec(input()))).resolves.toEqual({
            kind: 'acquired',
            takeover: false,
        })
        await expect(run(store.getJob('job-1'))).resolves.toMatchObject({
            status: 'running',
            leaseOwner: 'worker-1',
            attempt: 1,
            leaseExpiresAt: 2_000,
            heartbeatAt: 1_000,
        })

        await expect(
            run(store.beginExec(input({ leaseOwner: 'worker-2', attempt: 2 })))
        ).resolves.toEqual({
            kind: 'lease_held',
            leaseOwner: 'worker-1',
            attempt: 1,
            leaseExpiresAt: 2_000,
        })

        await expect(
            run(
                store.heartbeat({
                    jobId: 'job-1',
                    leaseOwner: 'worker-1',
                    attempt: 1,
                    leaseMs: 500,
                    now: 1_500,
                })
            )
        ).resolves.toEqual({
            ok: true,
            leaseExpiresAt: 2_000,
            heartbeatAt: 1_500,
        })
        await expect(
            run(
                store.heartbeat({
                    jobId: 'job-1',
                    leaseOwner: 'worker-2',
                    attempt: 1,
                    leaseMs: 500,
                    now: 1_600,
                })
            )
        ).resolves.toMatchObject({ ok: false, reason: 'lease_lost' })
        await expect(
            run(
                store.complete({
                    jobId: 'job-1',
                    leaseOwner: 'worker-2',
                    attempt: 1,
                    now: 1_600,
                    result: RESULT,
                })
            )
        ).resolves.toEqual({ ok: false, reason: 'lease_lost' })
        await expect(
            run(
                store.complete({
                    jobId: 'job-1',
                    leaseOwner: 'worker-1',
                    attempt: 1,
                    now: 1_700,
                    result: RESULT,
                })
            )
        ).resolves.toEqual({ ok: true })

        await expect(
            run(
                store.beginExec(
                    input({
                        leaseOwner: 'worker-9',
                        attempt: 7,
                        now: 9_000,
                    })
                )
            )
        ).resolves.toEqual({ kind: 'replayed', result: RESULT })
        await expect(
            run(
                store.beginExec(
                    input({
                        idempotencyKey: 'runtime-job:job-1:9',
                        now: 9_000,
                    })
                )
            )
        ).resolves.toEqual({
            kind: 'conflict',
            reason: 'idempotency_conflict',
        })
        await expect(
            run(
                store.beginExec(
                    input({ requestHash: 'hash-other', now: 9_000 })
                )
            )
        ).resolves.toEqual({
            kind: 'conflict',
            reason: 'idempotency_conflict',
        })
        await run(store.close())
    })

    it('allows a failed row to rerun on a new attempt and rejects other node ids', async () => {
        const store = await openRuntimeAdminJobStore(freshDir())
        await run(store.beginExec(input()))
        await expect(
            run(
                store.beginExec(
                    input({
                        nodeId: 'node-b',
                        leaseOwner: 'worker-2',
                        attempt: 2,
                    })
                )
            )
        ).resolves.toEqual({ kind: 'conflict', reason: 'node_mismatch' })
        await expect(
            run(
                store.fail({
                    jobId: 'job-1',
                    leaseOwner: 'worker-1',
                    attempt: 1,
                    now: 1_500,
                    error: 'engine down',
                })
            )
        ).resolves.toEqual({ ok: true })
        await expect(run(store.getJob('job-1'))).resolves.toMatchObject({
            status: 'failed',
            error: 'engine down',
        })
        await expect(
            run(
                store.beginExec(
                    input({
                        idempotencyKey: 'runtime-job:job-1:2',
                        leaseOwner: 'worker-2',
                        attempt: 2,
                        now: 2_000,
                    })
                )
            )
        ).resolves.toEqual({ kind: 'acquired', takeover: true })
        await expect(
            run(
                store.beginExec(
                    input({
                        idempotencyKey: 'runtime-job:job-1:3',
                        requestHash: 'hash-changed',
                        leaseOwner: 'worker-3',
                        attempt: 3,
                        now: 2_000,
                    })
                )
            )
        ).resolves.toEqual({
            kind: 'conflict',
            reason: 'idempotency_conflict',
        })
        await run(store.close())
    })

    it('allows an expired lease takeover and refuses the stale owner afterward', async () => {
        const store = await openRuntimeAdminJobStore(freshDir())
        await run(store.beginExec(input({ now: 100, leaseMs: 1_000 })))
        await expect(
            run(
                store.beginExec(
                    input({
                        idempotencyKey: 'runtime-job:job-1:2',
                        leaseOwner: 'worker-2',
                        attempt: 2,
                        now: 1_100,
                        leaseMs: 2_000,
                    })
                )
            )
        ).resolves.toEqual({ kind: 'acquired', takeover: true })
        await expect(run(store.getJob('job-1'))).resolves.toMatchObject({
            leaseOwner: 'worker-2',
            attempt: 2,
            leaseExpiresAt: 3_100,
        })
        await expect(
            run(
                store.complete({
                    jobId: 'job-1',
                    leaseOwner: 'worker-1',
                    attempt: 1,
                    now: 1_200,
                    result: RESULT,
                })
            )
        ).resolves.toEqual({ ok: false, reason: 'lease_lost' })
        await expect(
            run(
                store.complete({
                    jobId: 'job-1',
                    leaseOwner: 'worker-2',
                    attempt: 2,
                    now: 1_500,
                    result: RESULT,
                })
            )
        ).resolves.toEqual({ ok: true })
        await run(store.close())
    })

    it('persists rows across reopen', async () => {
        const dir = freshDir()
        const store = await openRuntimeAdminJobStore(dir)
        await run(store.beginExec(input()))
        await run(store.close())
        const reopened = await openRuntimeAdminJobStore(dir)
        await expect(run(reopened.getJob('job-1'))).resolves.toMatchObject({
            jobId: 'job-1',
            status: 'running',
            attempt: 1,
        })
        await run(reopened.close())
    })
})
