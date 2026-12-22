import { describe, expect, it } from 'vitest'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g04.errors'
import {
    G04_TEST_IMAGE_DIGEST,
    testClaims,
} from './runtime-app.g04.test-helpers'
import {
    JobNodeAdminTransportPort,
    liveJobNodeAdminTransportPort,
    resolveNodeAdminSocketFromEnv,
} from './runtime-app.jobs.node-transport'
import {
    classifyJobPayload,
    computeJobBackoffMs,
    executorFailureErrorString,
    scheduleJobPayloadFor,
    syntheticJobClaims,
    ExecutorFailure,
    JOB_EXECUTOR_MANUAL_PATH,
} from './runtime-app.jobs.rules'
import {
    JOBS_TEST_NOW,
    makeScheduleJobPayload,
    makeStrictJobsRepository,
    makeWorkerHarness,
} from './runtime-app.jobs.test-helpers'

const claims = testClaims()

function jobInput(overrides: Record<string, unknown> = {}) {
    return {
        name: 'report',
        payload: { x: 1 },
        maxAttempts: 3,
        timeoutMs: 30_000,
        ttlSeconds: 3600,
        ...overrides,
    }
}

describe('runtime-app jobs lease rules', () => {
    it('computes bounded exponential backoff', () => {
        expect(computeJobBackoffMs(1, 1000, 4000)).toBe(1000)
        expect(computeJobBackoffMs(2, 1000, 4000)).toBe(2000)
        expect(computeJobBackoffMs(3, 1000, 4000)).toBe(4000)
        expect(computeJobBackoffMs(4, 1000, 4000)).toBe(4000)
        expect(computeJobBackoffMs(1)).toBe(5000)
        expect(computeJobBackoffMs(2)).toBe(10_000)
        expect(computeJobBackoffMs(20, 1000, 5000)).toBe(5000)
    })

    it('classifies payloads, ignores payload tenant fields and derives row claims', () => {
        const schedulePayload = makeScheduleJobPayload({
            organizationId: 'foreign-org',
            serviceId: 'foreign-service',
            workloadId: 'foreign-workload',
            nodeId: 'foreign-node',
        })
        const schedule = classifyJobPayload(schedulePayload)
        expect(schedule.kind).toBe('schedule')
        if (schedule.kind === 'schedule') {
            expect(schedule.payload.imageDigest).toBe(G04_TEST_IMAGE_DIGEST)
            expect('organizationId' in schedule.payload).toBe(false)
        }
        const task = classifyJobPayload({
            kind: 'task',
            command: ['echo', 'hi'],
            env: { FOO: 'bar' },
        })
        expect(task.kind).toBe('task')
        expect(classifyJobPayload({ kind: 'task', command: [] })).toMatchObject(
            { kind: 'unsupported', code: 'invalid_job_payload' }
        )
        expect(classifyJobPayload({ kind: 'mystery' })).toMatchObject({
            kind: 'unsupported',
            code: 'unsupported_job_kind',
        })
        expect(classifyJobPayload({ x: 1 })).toMatchObject({
            kind: 'unsupported',
            code: 'unsupported_job_kind',
        })
        expect(classifyJobPayload({ placement: 'node' }).kind).toBe('node-task')
        expect(classifyJobPayload({ target: 'node' }).kind).toBe('node-task')
        expect(classifyJobPayload({ kind: 'node-task' }).kind).toBe('node-task')
        expect(scheduleJobPayloadFor({ scheduleId: 'not-a-uuid' })).toBeNull()

        const row = {
            id: 'job-row-1',
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            environmentId: claims.environmentId,
            environment: claims.environment,
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            workloadId: claims.sub,
            nodeId: null,
        }
        const synthetic = syntheticJobClaims(row)
        expect(synthetic).toMatchObject({
            organizationId: row.organizationId,
            projectId: row.projectId,
            environmentId: row.environmentId,
            serviceId: row.serviceId,
            deploymentId: row.deploymentId,
            sub: row.workloadId,
            node: 'local',
            scopes: [],
            act: 'node-agent',
            jti: 'job:job-row-1',
            requestId: 'job:job-row-1',
            traceparent: null,
            iat: 0,
            exp: 0,
        })

        const failure = new ExecutorFailure({
            code: 'unsupported_job_kind',
            dependency: 'job-executor',
            manualPath: JOB_EXECUTOR_MANUAL_PATH,
            retryable: false,
            detailMessage: 'token=supersecret unknown kind',
        })
        expect(failure.message).not.toContain('supersecret')
        const errorString = executorFailureErrorString(failure)
        expect(errorString).toContain('unsupported_job_kind:')
        expect(errorString).toContain('[dependency: job-executor;')
        expect(errorString).toContain(JOB_EXECUTOR_MANUAL_PATH)
    })

    it('resolves node admin sockets from env and never fakes node execution', async () => {
        const missing = resolveNodeAdminSocketFromEnv('node_a', {})
        expect(missing).toMatchObject({
            ok: false,
            code: 'job_executor_unavailable',
            dependency: 'node-admin-transport',
        })
        if (!missing.ok) {
            expect(missing.manualPath).toContain('NODE_AGENT_ADMIN_SOCKETS')
        }
        expect(
            resolveNodeAdminSocketFromEnv('node_a', {
                NODE_AGENT_ADMIN_SOCKETS: 'not-json',
            })
        ).toMatchObject({ ok: false, code: 'job_executor_unavailable' })
        expect(
            resolveNodeAdminSocketFromEnv('node_a', {
                NODE_AGENT_ADMIN_SOCKETS: JSON.stringify({
                    node_b: '/run/node-b.sock',
                }),
            })
        ).toMatchObject({ ok: false, code: 'job_executor_unavailable' })
        expect(
            resolveNodeAdminSocketFromEnv('node_a', {
                NODE_AGENT_ADMIN_SOCKET: '/run/node-a.sock',
            })
        ).toEqual({ ok: true, socketPath: '/run/node-a.sock' })
        expect(
            resolveNodeAdminSocketFromEnv('node_a', {
                NODE_AGENT_ADMIN_SOCKETS: JSON.stringify({
                    node_a: '/run/node-a.sock',
                }),
            })
        ).toEqual({ ok: true, socketPath: '/run/node-a.sock' })

        const port = liveJobNodeAdminTransportPort({
            NODE_AGENT_ADMIN_SOCKETS: JSON.stringify({
                node_a: '/run/node-a.sock',
            }),
        })
        expect(port.resolveNodeAdminSocket('node_a')).toEqual({
            ok: true,
            socketPath: '/run/node-a.sock',
        })
        await expect(
            port.executeNodeTask({
                nodeId: 'node_a',
                jobId: 'j1',
                payload: {},
            })
        ).resolves.toMatchObject({
            ok: false,
            code: 'node_agent_executor_unavailable',
            dependency: 'node-admin-transport',
        })
        expect(typeof JobNodeAdminTransportPort).toBe('function')
    })
})

describe('runtime-app jobs lease protocol', () => {
    it('extends heartbeat only for owner and rejects stale complete/fail/heartbeat after expiry', async () => {
        const h = makeWorkerHarness()
        const job = await h.run(h.jobs.enqueue(claims, jobInput()))
        const claimed = await h.run(
            h.jobs.claim('worker-1', {
                now: JOBS_TEST_NOW,
                leaseMs: 1000,
            })
        )
        expect(claimed?.id).toBe(job.id)
        expect(claimed?.leaseOwner).toBe('worker-1')
        expect(h.repo.attempts[0]).toMatchObject({
            jobId: job.id,
            attemptNumber: 1,
            workerId: 'worker-1',
            status: 'leased',
        })

        const extendedAt = new Date(JOBS_TEST_NOW.getTime() + 500)
        const heartbeat = await h.run(
            h.jobs.heartbeat(job.id, 'worker-1', {
                now: extendedAt,
                leaseMs: 5000,
            })
        )
        expect(heartbeat.leaseExpiresAt).toBe(
            new Date(extendedAt.getTime() + 5000).toISOString()
        )
        expect(h.repo.attempts[0]?.leaseExpiresAt.getTime()).toBe(
            extendedAt.getTime() + 5000
        )
        const wrongOwner = await h.runExit(
            h.jobs.heartbeat(job.id, 'worker-2', {
                now: extendedAt,
                leaseMs: 5000,
            })
        )
        expect(wrongOwner.ok).toBe(false)
        if (!wrongOwner.ok) {
            expect(
                (wrongOwner.error as RuntimeAppG03ConflictError).reason
            ).toBe('lease_lost')
        }

        h.setNow(new Date(extendedAt.getTime() + 6000))
        const staleComplete = await h.runExit(
            h.jobs.complete(job.id, 'worker-1', { ok: true })
        )
        expect(staleComplete.ok).toBe(false)
        if (!staleComplete.ok) {
            expect(
                (staleComplete.error as RuntimeAppG03ConflictError).reason
            ).toBe('stale_worker_result')
        }
        const staleFail = await h.runExit(
            h.jobs.fail(job.id, 'worker-1', 'boom')
        )
        expect(staleFail.ok).toBe(false)
        if (!staleFail.ok) {
            expect((staleFail.error as RuntimeAppG03ConflictError).reason).toBe(
                'stale_worker_result'
            )
        }
        const staleHeartbeat = await h.runExit(
            h.jobs.heartbeat(job.id, 'worker-1')
        )
        expect(staleHeartbeat.ok).toBe(false)
        expect(h.repo.state.jobs[0]?.status).toBe('leased')
        expect(h.repo.attempts[0]?.status).toBe('leased')
    })

    it('retries with increasing backoff, honors permanent failures and persists terminal refusal', async () => {
        const h = makeWorkerHarness()
        const job = await h.run(
            h.jobs.enqueue(claims, jobInput({ maxAttempts: 3 }))
        )
        await h.run(
            h.jobs.claim('worker-1', { now: JOBS_TEST_NOW, leaseMs: 60_000 })
        )
        const first = await h.run(
            h.jobs.fail(job.id, 'worker-1', 'boom-1', {
                now: JOBS_TEST_NOW,
                backoffBaseMs: 1000,
                backoffMaxMs: 4000,
            })
        )
        expect(first.status).toBe('queued')
        expect(first.runAt).toBe(
            new Date(JOBS_TEST_NOW.getTime() + 1000).toISOString()
        )
        expect(first.result).toBeNull()
        expect(first.leaseOwner).toBeNull()
        expect(
            h.repo.state.jobs.find((row) => row.id === job.id)?.heartbeatAt
        ).toBeNull()
        expect(h.repo.attempts[0]).toMatchObject({
            attemptNumber: 1,
            status: 'failed',
            error: 'boom-1',
            result: null,
        })

        const t1 = new Date(JOBS_TEST_NOW.getTime() + 1000)
        const claimed2 = await h.run(
            h.jobs.claim('worker-2', { now: t1, leaseMs: 60_000 })
        )
        expect(claimed2?.attempts).toBe(2)
        const second = await h.run(
            h.jobs.fail(job.id, 'worker-2', 'boom-2', {
                now: t1,
                backoffBaseMs: 1000,
                backoffMaxMs: 4000,
            })
        )
        expect(second.status).toBe('queued')
        expect(second.runAt).toBe(new Date(t1.getTime() + 2000).toISOString())

        const t2 = new Date(t1.getTime() + 2000)
        await h.run(h.jobs.claim('worker-3', { now: t2, leaseMs: 60_000 }))
        const refusal = { refusal: { code: 'unsupported_job_kind' } }
        const permanent = await h.run(
            h.jobs.fail(job.id, 'worker-3', 'unsupported_job_kind: nope', {
                now: t2,
                permanent: true,
                result: refusal,
            })
        )
        expect(permanent.status).toBe('failed')
        expect(permanent.result).toEqual(refusal)
        expect(permanent.completedAt).toBe(t2.toISOString())
        expect(permanent.leaseOwner).toBeNull()
        expect(h.repo.attempts[2]).toMatchObject({
            attemptNumber: 3,
            status: 'failed',
            error: 'unsupported_job_kind: nope',
            result: refusal,
        })
        expect(h.repo.state.events.map((event) => event.type)).toContain(
            'app.job.failed'
        )
    })

    it('dead-letters on maxAttempts and recovers expired leases until terminal', async () => {
        const h = makeWorkerHarness()
        const job = await h.run(
            h.jobs.enqueue(claims, jobInput({ maxAttempts: 2 }))
        )
        await h.run(
            h.jobs.claim('worker-1', { now: JOBS_TEST_NOW, leaseMs: 1000 })
        )
        const expiredAt = new Date(JOBS_TEST_NOW.getTime() + 2000)
        h.setNow(expiredAt)
        const recovered = await h.run(h.jobs.recoverExpiredLeases(expiredAt))
        expect(recovered).toHaveLength(1)
        expect(recovered[0]).toMatchObject({
            id: job.id,
            status: 'queued',
            error: 'lease_expired',
            leaseOwner: null,
        })
        expect(recovered[0]?.runAt).toBe(
            new Date(expiredAt.getTime() + 5000).toISOString()
        )
        expect(h.repo.attempts[0]).toMatchObject({
            attemptNumber: 1,
            status: 'expired',
            error: 'lease_expired',
        })

        const retryAt = new Date(expiredAt.getTime() + 5000)
        await h.run(h.jobs.claim('worker-2', { now: retryAt, leaseMs: 1000 }))
        const expiredAgain = new Date(retryAt.getTime() + 2000)
        h.setNow(expiredAgain)
        const dead = await h.run(h.jobs.recoverExpiredLeases(expiredAgain))
        expect(dead[0]).toMatchObject({
            id: job.id,
            status: 'failed',
            error: 'lease_expired',
            completedAt: expiredAgain.toISOString(),
        })
        expect(h.repo.attempts[1]).toMatchObject({
            attemptNumber: 2,
            status: 'expired',
            error: 'lease_expired',
        })
        expect(h.repo.state.events.map((event) => event.type)).toEqual(
            expect.arrayContaining(['app.job.retried', 'app.job.failed'])
        )
    })

    it('fails expired-TTL leased jobs as ttl_expired instead of requeueing', async () => {
        const h = makeWorkerHarness()
        const job = await h.run(
            h.jobs.enqueue(claims, jobInput({ ttlSeconds: 30 }))
        )
        await h.run(
            h.jobs.claim('worker-1', { now: JOBS_TEST_NOW, leaseMs: 1000 })
        )
        const afterTtl = new Date(JOBS_TEST_NOW.getTime() + 31_000)
        h.setNow(afterTtl)
        const recovered = await h.run(h.jobs.recoverExpiredLeases(afterTtl))
        expect(recovered).toHaveLength(1)
        expect(recovered[0]).toMatchObject({
            id: job.id,
            status: 'failed',
            error: 'ttl_expired',
            completedAt: afterTtl.toISOString(),
            leaseOwner: null,
        })
        expect(h.repo.attempts[0]).toMatchObject({
            status: 'expired',
            error: 'ttl_expired',
        })
    })

    it('expires only active due jobs in bounded expiry order without overwriting terminals', async () => {
        const h = makeWorkerHarness()
        const dueEarly = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'early', ttlSeconds: 30 }))
        )
        const dueLate = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'late', ttlSeconds: 60 }))
        )
        const completed = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'done', ttlSeconds: 30 }))
        )
        // Mark one terminal directly so expiry only touches active due rows.
        const allJobs = h.repo.state.jobs
        const doneRow = allJobs.find((row) => row.id === completed.id)!
        const doneIndex = allJobs.indexOf(doneRow)
        h.repo.state.jobs[doneIndex] = {
            ...doneRow,
            status: 'completed',
            result: { kept: true },
            completedAt: JOBS_TEST_NOW,
        }
        const later = new Date(JOBS_TEST_NOW.getTime() + 61_000)
        h.setNow(later)
        const firstBatch = await h.run(h.jobs.expireJobs(later, { limit: 1 }))
        expect(firstBatch).toHaveLength(1)
        expect(firstBatch[0]?.id).toBe(dueEarly.id)
        expect(firstBatch[0]?.error).toBe('ttl_expired')
        expect(firstBatch[0]?.completedAt).toBe(later.toISOString())
        const secondBatch = await h.run(h.jobs.expireJobs(later, { limit: 10 }))
        expect(secondBatch).toHaveLength(1)
        expect(secondBatch[0]?.id).toBe(dueLate.id)
        expect(
            h.repo.state.jobs.find((row) => row.id === completed.id)
        ).toMatchObject({
            status: 'completed',
            result: { kept: true },
        })
        expect(
            h.repo.state.events.filter(
                (event) =>
                    event.type === 'app.job.failed' &&
                    event.payload.jobId === completed.id
            )
        ).toHaveLength(0)
    })
})

describe('runtime-app jobs cancel and expiry races', () => {
    it('cancels queued/leased jobs conditionally, replays cancel and refuses terminal overwrites', async () => {
        const h = makeWorkerHarness()
        const queued = await h.run(h.jobs.enqueue(claims, jobInput()))
        const cancelled = await h.run(h.jobs.cancel(claims, queued.id))
        expect(cancelled.status).toBe('cancelled')
        expect(cancelled.cancelledAt).not.toBeNull()
        const replay = await h.run(h.jobs.cancel(claims, queued.id))
        expect(replay.status).toBe('cancelled')
        expect(replay.cancelledAt).toBe(cancelled.cancelledAt)

        const leasedJob = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'leased' }))
        )
        await h.run(
            h.jobs.claim('worker-1', { now: JOBS_TEST_NOW, leaseMs: 60_000 })
        )
        const cancelledLeased = await h.run(h.jobs.cancel(claims, leasedJob.id))
        expect(cancelledLeased.status).toBe('cancelled')
        expect(h.repo.attempts[0]).toMatchObject({
            status: 'stale',
            error: 'cancelled',
        })
        const lateComplete = await h.runExit(
            h.jobs.complete(leasedJob.id, 'worker-1', { ok: true })
        )
        expect(lateComplete.ok).toBe(false)
        if (!lateComplete.ok) {
            expect(
                (lateComplete.error as RuntimeAppG03ConflictError).reason
            ).toBe('stale_worker_result')
        }
        expect(
            h.repo.state.jobs.find((row) => row.id === leasedJob.id)?.status
        ).toBe('cancelled')

        const completed = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'completed' }))
        )
        await h.run(
            h.jobs.claim('worker-2', { now: JOBS_TEST_NOW, leaseMs: 60_000 })
        )
        await h.run(h.jobs.complete(completed.id, 'worker-2', { kept: true }))
        const cancelCompleted = await h.runExit(
            h.jobs.cancel(claims, completed.id)
        )
        expect(cancelCompleted.ok).toBe(false)
        if (!cancelCompleted.ok) {
            expect(
                (cancelCompleted.error as RuntimeAppG03ConflictError).reason
            ).toBe('job_already_completed')
        }
        expect(
            h.repo.state.jobs.find((row) => row.id === completed.id)
        ).toMatchObject({ status: 'completed', result: { kept: true } })

        const failed = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'failed', maxAttempts: 1 }))
        )
        // Claim whichever queued job is due first; drive by id explicitly.
        const row = h.repo.state.jobs.find((entry) => entry.id === failed.id)!
        Object.assign(row, {
            status: 'leased',
            attempts: 1,
            leaseOwner: 'worker-3',
            leaseExpiresAt: new Date(JOBS_TEST_NOW.getTime() + 60_000),
        })
        await h.run(
            h.jobs.fail(failed.id, 'worker-3', 'boom', {
                now: JOBS_TEST_NOW,
                permanent: true,
            })
        )
        const cancelFailed = await h.runExit(h.jobs.cancel(claims, failed.id))
        expect(cancelFailed.ok).toBe(false)
        if (!cancelFailed.ok) {
            expect(
                (cancelFailed.error as RuntimeAppG03ConflictError).reason
            ).toBe('job_already_failed')
        }

        const missing = await h.runExit(h.jobs.cancel(claims, 'unknown-id'))
        expect(missing.ok).toBe(false)
    })

    it('guards expireIfDue against terminal races, emits TTL audit/event and does not swallow store errors', async () => {
        const h = makeWorkerHarness()
        const completed = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'done', ttlSeconds: 30 }))
        )
        const claimed = await h.run(
            h.jobs.claim('worker-1', { now: JOBS_TEST_NOW, leaseMs: 30_000 })
        )
        expect(claimed?.id).toBe(completed.id)
        await h.run(
            h.jobs.complete(
                completed.id,
                'worker-1',
                { kept: true },
                {
                    now: new Date(JOBS_TEST_NOW.getTime() + 1000),
                }
            )
        )
        h.setNow(new Date(JOBS_TEST_NOW.getTime() + 31_000))
        const fetched = await h.run(h.jobs.get(claims, completed.id))
        expect(fetched.status).toBe('completed')
        expect(fetched.result).toEqual({ kept: true })
        expect(
            h.repo.state.audits.some((audit) => audit.action === 'jobs.expire')
        ).toBe(false)

        const due = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'ttl', ttlSeconds: 30 }))
        )
        h.setNow(new Date(JOBS_TEST_NOW.getTime() + 62_000))
        const expired = await h.run(h.jobs.get(claims, due.id))
        expect(expired.status).toBe('failed')
        expect(expired.error).toBe('ttl_expired')
        expect(expired.completedAt).not.toBeNull()
        expect(
            h.repo.state.audits.filter(
                (audit) =>
                    audit.action === 'jobs.expire' &&
                    audit.resourceId === due.id
            )
        ).toHaveLength(1)
        expect(
            h.repo.state.events.filter(
                (event) =>
                    event.type === 'app.job.failed' &&
                    event.payload.jobId === due.id &&
                    event.payload.error === 'ttl_expired'
            )
        ).toHaveLength(1)

        const repo = makeStrictJobsRepository()
        Object.defineProperty(repo, 'expireJobIfDue', {
            value: async () => {
                throw new Error('store down')
            },
        })
        const broken = makeWorkerHarness({ repo })
        const job = await broken.run(
            broken.jobs.enqueue(
                claims,
                jobInput({ name: 'broken', ttlSeconds: 30 })
            )
        )
        broken.setNow(new Date(JOBS_TEST_NOW.getTime() + 31_000))
        const outcome = await broken.runExit(broken.jobs.get(claims, job.id))
        expect(outcome.ok).toBe(false)
        if (!outcome.ok) {
            expect(outcome.error).toBeInstanceOf(RuntimeAppG03UnavailableError)
            expect(
                (outcome.error as RuntimeAppG03UnavailableError).reason
            ).toBe('runtime_store_unavailable')
        }
    })
})
