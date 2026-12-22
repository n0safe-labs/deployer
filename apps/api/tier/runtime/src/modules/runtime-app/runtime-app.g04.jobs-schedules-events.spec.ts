import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { encodeRuntimeEventCursor } from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG04PayloadTooLargeError,
} from './runtime-app.g04.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { RuntimeAppG04Repository } from './runtime-app.g04.repository'
import {
    DEFAULT_G04_CONFIG,
    type RuntimeAppG04ConfigShape,
} from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE,
    G04_TEST_IMAGE_DIGEST,
    makeFakeEngine,
    makeMemoryG04Repository,
    testClaims,
    type FakeEngine,
    type MemoryG04Repository,
} from './runtime-app.g04.test-helpers'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { RuntimeAppEventsService } from './runtime-app.events.service'
import { RuntimeAppJobsService } from './runtime-app.jobs.service'
import { RuntimeAppSchedulesService } from './runtime-app.schedules.service'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const claims = testClaims()

function makeHarness(configOverrides: Partial<RuntimeAppG04ConfigShape> = {}) {
    const repo: MemoryG04Repository = makeMemoryG04Repository()
    const engine: FakeEngine = makeFakeEngine()
    let now = NOW
    const config: RuntimeAppG04ConfigShape = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => now,
        ...configOverrides,
    }
    const context = Context.empty().pipe(
        Context.add(RuntimeAppG04Repository, repo),
        Context.add(ProcessEnginePort, engine),
        Context.add(RuntimeAppG04Config, config)
    )
    const jobs = new RuntimeAppJobsService.live({ now: () => now })
    const schedules = new RuntimeAppSchedulesService.live({ now: () => now })
    const events = new RuntimeAppEventsService.live({ now: () => now })
    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E, never>).pipe(
                Effect.provide(context as never)
            )
        )
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) => provide(effect)
    const runExit = async <A, E>(effect: Effect.Effect<A, E, unknown>) => {
        try {
            return { ok: true as const, value: await provide(effect) }
        } catch (error) {
            return { ok: false as const, error: error as E }
        }
    }
    return {
        repo,
        engine,
        config,
        setNow: (date: Date) => {
            now = date
        },
        jobs,
        schedules,
        events,
        run,
        runExit,
    }
}

function jobInput(overrides: Record<string, unknown> = {}) {
    return {
        name: 'report',
        payload: { x: 1 },
        maxAttempts: 2,
        timeoutMs: 500,
        ttlSeconds: 60,
        ...overrides,
    }
}

describe('G04 jobs service', () => {
    it('enqueues, idempotently replays, conflicts, lists and cancels', async () => {
        const h = makeHarness()
        const created = await h.run(
            h.jobs.enqueue(claims, jobInput(), {
                idempotencyKey: 'idem-1',
            })
        )
        expect(created.status).toBe('queued')
        expect(created.attempts).toBe(0)
        expect(created.expiresAt).toBe(
            new Date(NOW.getTime() + 60_000).toISOString()
        )
        const replay = await h.run(
            h.jobs.enqueue(claims, jobInput(), {
                idempotencyKey: 'idem-1',
            })
        )
        expect(replay.id).toBe(created.id)
        expect(h.repo.state.jobs).toHaveLength(1)

        const conflict = await h.runExit(
            h.jobs.enqueue(claims, jobInput({ payload: { x: 2 } }), {
                idempotencyKey: 'idem-1',
            })
        )
        expect(conflict.ok).toBe(false)
        if (!conflict.ok) {
            expect(conflict.error).toBeInstanceOf(RuntimeAppG03ConflictError)
            expect((conflict.error as RuntimeAppG03ConflictError).reason).toBe(
                'idempotency_conflict'
            )
        }

        await h.run(
            h.jobs.enqueue(
                claims,
                jobInput({ name: 'second', ttlSeconds: 120 })
            )
        )
        const page1 = await h.run(h.jobs.list(claims, { limit: 1 } as never))
        expect(page1.jobs).toHaveLength(1)
        expect(page1.truncated).toBe(true)
        expect(page1.nextCursor).not.toBeNull()
        const page2 = await h.run(
            h.jobs.list(claims, {
                limit: 1,
                cursor: page1.nextCursor!,
            } as never)
        )
        expect(page2.jobs).toHaveLength(1)
        expect(page2.jobs[0]!.id).not.toBe(page1.jobs[0]!.id)

        const got = await h.run(h.jobs.get(claims, created.id))
        expect(got.id).toBe(created.id)

        const other = testClaims({ sub: 'wl_other' })
        const foreign = await h.runExit(h.jobs.get(other, created.id))
        expect(foreign.ok).toBe(false)
        if (!foreign.ok) {
            expect(foreign.error).toBeInstanceOf(RuntimeAppG03NotFoundError)
        }
        const foreignList = await h.run(h.jobs.list(other, {} as never))
        expect(foreignList.jobs).toHaveLength(0)

        const cancelled = await h.run(h.jobs.cancel(claims, created.id))
        expect(cancelled.status).toBe('cancelled')
        expect(cancelled.cancelledAt).not.toBeNull()
        const cancelAgain = await h.run(h.jobs.cancel(claims, created.id))
        expect(cancelAgain.status).toBe('cancelled')
        expect(h.repo.state.events.map((e) => e.type)).toContain(
            'app.job.cancelled'
        )
        expect(h.repo.state.audits.map((a) => a.action)).toEqual(
            expect.arrayContaining([
                'jobs.create',
                'jobs.list',
                'jobs.get',
                'jobs.cancel',
            ])
        )
    })

    it('enforces payload limit with typed 413 and refuses no row', async () => {
        const h = makeHarness()
        const big = 'x'.repeat(70 * 1024)
        const result = await h.runExit(
            h.jobs.enqueue(claims, jobInput({ payload: { big } }))
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toBeInstanceOf(
                RuntimeAppG04PayloadTooLargeError
            )
            expect(
                (result.error as RuntimeAppG04PayloadTooLargeError).statusCode
            ).toBe(413)
            expect(
                (result.error as RuntimeAppG04PayloadTooLargeError).reason
            ).toBe('payload_too_large')
        }
        expect(h.repo.state.jobs).toHaveLength(0)
    })

    it('runs claim/heartbeat/complete/fail/recover protocol with stale conflicts', async () => {
        const h = makeHarness()
        const first = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'a' }))
        )
        await h.run(h.jobs.enqueue(claims, jobInput({ name: 'b' })))

        const claimedA = await h.run(h.jobs.claim('worker-1'))
        expect(claimedA?.id).toBe(first.id)
        expect(claimedA?.status).toBe('leased')
        expect(claimedA?.attempts).toBe(1)
        expect(claimedA?.leaseOwner).toBe('worker-1')

        const claimedB = await h.run(h.jobs.claim('worker-2'))
        expect(claimedB?.name).toBe('b')
        expect(await h.run(h.jobs.claim('worker-3'))).toBeNull()

        const heartbeat = await h.run(
            h.jobs.heartbeat(first.id, 'worker-1', {
                leaseMs: 60_000,
            })
        )
        expect(heartbeat.leaseExpiresAt).toBe(
            new Date(NOW.getTime() + 60_000).toISOString()
        )
        const wrongHeartbeat = await h.runExit(
            h.jobs.heartbeat(first.id, 'worker-2')
        )
        expect(wrongHeartbeat.ok).toBe(false)
        if (!wrongHeartbeat.ok) {
            expect(
                (wrongHeartbeat.error as RuntimeAppG03ConflictError).reason
            ).toBe('lease_lost')
        }

        const staleComplete = await h.runExit(
            h.jobs.complete(first.id, 'worker-2', { ok: true })
        )
        expect(staleComplete.ok).toBe(false)
        if (!staleComplete.ok) {
            expect(
                (staleComplete.error as RuntimeAppG03ConflictError).reason
            ).toBe('stale_worker_result')
        }
        const completed = await h.run(
            h.jobs.complete(first.id, 'worker-1', { ok: true })
        )
        expect(completed.status).toBe('completed')
        expect(completed.result).toEqual({ ok: true })
        const staleAfter = await h.runExit(
            h.jobs.complete(first.id, 'worker-1', { ok: true })
        )
        expect(staleAfter.ok).toBe(false)

        // Fail + retry until maxAttempts.
        const failedOnce = await h.run(
            h.jobs.fail(claimedB!.id, 'worker-2', 'boom')
        )
        expect(failedOnce.status).toBe('queued')
        expect(failedOnce.attempts).toBe(1)
        const reclaimed = await h.run(h.jobs.claim('worker-2'))
        expect(reclaimed?.id).toBe(claimedB!.id)
        expect(reclaimed?.attempts).toBe(2)
        const failedTwice = await h.run(
            h.jobs.fail(claimedB!.id, 'worker-2', 'boom')
        )
        expect(failedTwice.status).toBe('failed')
        expect(failedTwice.error).toBe('boom')
        const types = h.repo.state.events.map((e) => e.type)
        expect(types).toContain('app.job.completed')
        expect(types).toContain('app.job.retried')
        expect(types).toContain('app.job.failed')

        // Expired lease recovery.
        await h.run(h.jobs.enqueue(claims, jobInput({ name: 'c' })))
        const leased = await h.run(h.jobs.claim('worker-x', { leaseMs: 1000 }))
        expect(leased?.name).toBe('c')
        h.setNow(new Date(NOW.getTime() + 5000))
        const recovered = await h.run(h.jobs.recoverExpiredLeases())
        expect(recovered[0]?.status).toBe('queued')
        expect(recovered[0]?.error).toBe('lease_expired')

        // TTL expiry.
        h.setNow(NOW)
        await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'ttl', ttlSeconds: 30 }))
        )
        h.setNow(new Date(NOW.getTime() + 31_000))
        const expired = await h.run(h.jobs.expireJobs())
        expect(expired.map((job) => job.name)).toContain('ttl')
        expect(expired.find((job) => job.name === 'ttl')?.status).toBe('failed')
        expect(expired.find((job) => job.name === 'ttl')?.error).toBe(
            'ttl_expired'
        )
    })

    it('awaits via notification wakeup, times out bounded and cleans listener', async () => {
        const h = makeHarness()
        const job = await h.run(h.jobs.enqueue(claims, jobInput()))
        const waitPromise = h.run(
            h.jobs.await(claims, job.id, { timeoutMs: 1000 })
        )
        await new Promise((resolve) => setTimeout(resolve, 10))
        const claimed = await h.run(h.jobs.claim('worker-1'))
        expect(claimed?.id).toBe(job.id)
        await h.run(h.jobs.complete(job.id, 'worker-1', { done: true }))
        const finished = await waitPromise
        expect(finished.status).toBe('completed')
        expect(finished.result).toEqual({ done: true })
        expect(h.repo.state.jobListenerCloseCount).toBeGreaterThanOrEqual(1)

        const stuck = await h.run(
            h.jobs.enqueue(claims, jobInput({ name: 'stuck' }))
        )
        const timeout = await h.runExit(
            h.jobs.await(claims, stuck.id, { timeoutMs: 100 })
        )
        expect(timeout.ok).toBe(false)
        if (!timeout.ok) {
            expect(
                (timeout.error as RuntimeAppG03PreconditionError).reason
            ).toBe('job_await_timeout')
        }
        expect(h.repo.state.jobListeners.size).toBe(0)

        const terminal = await h.run(
            h.jobs.await(claims, job.id, { timeoutMs: 100 })
        )
        expect(terminal.status).toBe('completed')
    })
})

describe('G04 schedules service', () => {
    function scheduleInput(overrides: Record<string, unknown> = {}) {
        return {
            name: 'nightly',
            kind: 'cron',
            expression: '0 3 * * *',
            command: ['node', 'job.js'],
            overlap: 'skip',
            placement: 'docker',
            ...overrides,
        }
    }

    it('creates/validates/lists/gets/updates/pauses/resumes/deletes with rowVersion', async () => {
        const h = makeHarness()
        const created = await h.run(h.schedules.create(claims, scheduleInput()))
        expect(created.rowVersion).toBe(1)
        expect(created.enabled).toBe(true)
        expect(created.nextRunAt).toBe('2026-01-05T03:00:00.000Z')

        const invalid = await h.runExit(
            h.schedules.create(claims, scheduleInput({ expression: 'nope' }))
        )
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) {
            expect(invalid.error).toBeInstanceOf(
                RuntimeAppG03InvalidArgumentError
            )
            expect(
                (invalid.error as RuntimeAppG03InvalidArgumentError).reason
            ).toBe('invalid_schedule_expression')
        }
        const badTz = await h.runExit(
            h.schedules.create(
                claims,
                scheduleInput({ name: 'tz', timezone: 'Not/AZone' })
            )
        )
        expect(badTz.ok).toBe(false)
        if (!badTz.ok) {
            expect(
                (badTz.error as RuntimeAppG03InvalidArgumentError).reason
            ).toBe('invalid_timezone')
        }
        const duplicate = await h.runExit(
            h.schedules.create(claims, scheduleInput())
        )
        expect(duplicate.ok).toBe(false)
        if (!duplicate.ok) {
            expect((duplicate.error as RuntimeAppG03ConflictError).reason).toBe(
                'name_conflict'
            )
        }

        const listed = await h.run(h.schedules.list(claims))
        expect(listed.schedules).toHaveLength(1)
        const got = await h.run(h.schedules.get(claims, created.id))
        expect(got.id).toBe(created.id)

        const other = testClaims({ sub: 'wl_other' })
        const foreign = await h.runExit(h.schedules.get(other, created.id))
        expect(foreign.ok).toBe(false)
        if (!foreign.ok) {
            expect(foreign.error).toBeInstanceOf(RuntimeAppG03NotFoundError)
        }

        const conflict = await h.runExit(
            h.schedules.update(claims, created.id, {
                overlap: 'allow',
                rowVersion: 99,
            })
        )
        expect(conflict.ok).toBe(false)
        if (!conflict.ok) {
            expect((conflict.error as RuntimeAppG03ConflictError).reason).toBe(
                'row_version_conflict'
            )
        }
        const updated = await h.run(
            h.schedules.update(claims, created.id, {
                overlap: 'allow',
                expression: '*/5 * * * *',
                rowVersion: 1,
            })
        )
        expect(updated.rowVersion).toBe(2)
        expect(updated.overlap).toBe('allow')
        expect(updated.nextRunAt).toBe('2026-01-05T00:05:00.000Z')

        const paused = await h.run(
            h.schedules.pause(claims, created.id, { rowVersion: 2 })
        )
        expect(paused.enabled).toBe(false)
        expect(paused.pausedAt).not.toBeNull()
        expect(paused.rowVersion).toBe(3)
        expect(paused.nextRunAt).toBeNull()
        const resumed = await h.run(
            h.schedules.resume(claims, created.id, { rowVersion: 3 })
        )
        expect(resumed.enabled).toBe(true)
        expect(resumed.pausedAt).toBeNull()
        expect(resumed.nextRunAt).not.toBeNull()

        const deleted = await h.run(h.schedules.delete(claims, created.id))
        expect(deleted.id).toBe(created.id)
        const gone = await h.runExit(h.schedules.get(claims, created.id))
        expect(gone.ok).toBe(false)
        expect(h.repo.state.audits.map((a) => a.action)).toEqual(
            expect.arrayContaining([
                'schedules.create',
                'schedules.list',
                'schedules.get',
                'schedules.update',
                'schedules.pause',
                'schedules.resume',
                'schedules.delete',
            ])
        )
    })

    it('run-now enqueues a job with provenance, refuses unsupported placement, lists runs', async () => {
        const h = makeHarness()
        const schedule = await h.run(
            h.schedules.create(claims, scheduleInput())
        )
        const run = await h.run(h.schedules.runNow(claims, schedule.id, {}))
        expect(run.trigger).toBe('manual')
        expect(run.actorType).toBe('workload')
        expect(run.actorId).toBe(claims.sub)
        expect(run.status).toBe('enqueued')
        expect(run.jobId).toBeTruthy()
        const job = h.repo.state.jobs.find((j) => j.id === run.jobId)
        expect(job?.name).toBe('nightly')
        expect(job?.payload).toMatchObject({
            scheduleId: schedule.id,
            runId: run.id,
            trigger: 'manual',
            image: 'registry.example/app',
            imageDigest: G04_TEST_IMAGE_DIGEST,
        })
        const afterRun = await h.run(h.schedules.get(claims, schedule.id))
        expect(afterRun.runCount).toBe(1)
        expect(afterRun.lastRunAt).toBe(NOW.toISOString())

        const runs = await h.run(
            h.schedules.runs(claims, schedule.id, { limit: 10 })
        )
        expect(runs.runs).toHaveLength(1)
        expect(runs.runs[0]?.id).toBe(run.id)
        const gotRun = await h.run(
            h.schedules.getRun(claims, schedule.id, run.id)
        )
        expect(gotRun.jobId).toBe(run.jobId)
        const other = testClaims({ sub: 'wl_other' })
        const foreignRun = await h.runExit(
            h.schedules.getRun(other, schedule.id, run.id)
        )
        expect(foreignRun.ok).toBe(false)

        const k8s = await h.run(
            h.schedules.create(
                claims,
                scheduleInput({
                    name: 'k8s',
                    placement: 'kubernetes',
                })
            )
        )
        const refused = await h.runExit(h.schedules.runNow(claims, k8s.id, {}))
        expect(refused.ok).toBe(false)
        if (!refused.ok) {
            const error = refused.error as RuntimeAppG03PreconditionError
            expect(error.reason).toBe('placement_unsupported')
            expect(error.details).toMatchObject({
                dependency: 'kubernetes schedule executor',
            })
        }
        expect(h.repo.state.events.map((e) => e.type)).toContain(
            'app.schedule.run.enqueued'
        )
    })

    it('dispatches due schedules through planScheduleTick into runtime_jobs', async () => {
        const h = makeHarness()
        const schedule = await h.run(
            h.schedules.create(
                claims,
                scheduleInput({
                    name: 'every-minute',
                    kind: 'interval',
                    expression: '60s',
                })
            )
        )
        const dueNow = new Date(NOW.getTime() + 61_000)
        h.setNow(dueNow)
        const results = await h.run(h.schedules.runDueSchedules(dueNow))
        expect(results).toHaveLength(1)
        expect(results[0]?.action).toBe('run')
        expect(results[0]?.jobId).toBeTruthy()
        const job = h.repo.state.jobs.find(
            (entry) => entry.id === results[0]?.jobId
        )
        expect(job?.name).toBe('every-minute')
        const run = results[0]?.run
        expect(run).toMatchObject({
            scheduleId: schedule.id,
            trigger: 'schedule',
            actorType: 'scheduler',
            actorId: null,
        })
        expect(run?.scheduledFor).toBe(
            new Date(NOW.getTime() + 60_000).toISOString()
        )
        const updated = await h.run(h.schedules.get(claims, schedule.id))
        expect(updated.runCount).toBe(1)
        expect(updated.nextRunAt).toBe(
            new Date(NOW.getTime() + 120_000).toISOString()
        )

        // Unsupported placement persists a failed run and no job.
        await h.run(
            h.schedules.create(
                claims,
                scheduleInput({
                    name: 'nomad-one',
                    kind: 'interval',
                    expression: '60s',
                    placement: 'nomad',
                })
            )
        )
        const dueAgain = new Date(NOW.getTime() + 121_000)
        h.setNow(dueAgain)
        const results2 = await h.run(h.schedules.runDueSchedules(dueAgain))
        const nomad = results2.find((entry) => entry.action === 'failed')
        expect(nomad?.reason).toBe('placement_unsupported')
        expect(
            h.repo.state.scheduleRuns.find(
                (entry) => entry.id === nomad?.run?.id
            )?.error
        ).toBe('placement_unsupported')

        const runsBeforeGate = h.repo.state.scheduleRuns.length
        const notLeader = await h.run(
            h.schedules.runDueSchedules(dueAgain, { leader: false })
        )
        expect(notLeader).toEqual([])
        const notConfigured = await h.run(
            h.schedules.runDueSchedules(dueAgain, { nodeConfigured: false })
        )
        expect(notConfigured).toEqual([])
        expect(h.repo.state.scheduleRuns.length).toBe(runsBeforeGate)
    })
})

describe('G04 events service', () => {
    it('publishes with dedupe/conflict/redaction and no rows on refused publish', async () => {
        const h = makeHarness()
        const published = await h.run(
            h.events.publish(claims, {
                eventId: 'evt-1',
                type: 'app.custom.hello',
                category: 'custom',
                payload: {
                    ok: 'yes',
                    token: 'ghp_0123456789abcdefghijklmnopqrstuvwxyz',
                    nested: { password: 'supersecret' },
                },
            })
        )
        expect(published).toMatchObject({
            eventId: 'evt-1',
            accepted: true,
            replayed: false,
        })
        const stored = h.repo.state.events[0]!
        expect(stored.payload).toEqual({ ok: 'yes', nested: {} })
        expect(JSON.stringify(h.repo.state.events)).not.toContain(
            'ghp_0123456789'
        )
        expect(JSON.stringify(h.repo.state.audits)).not.toContain('supersecret')

        const replay = await h.run(
            h.events.publish(claims, {
                eventId: 'evt-1',
                type: 'app.custom.hello',
                category: 'custom',
                payload: {
                    ok: 'yes',
                    token: 'ghp_0123456789abcdefghijklmnopqrstuvwxyz',
                    nested: { password: 'supersecret' },
                },
            })
        )
        expect(replay.replayed).toBe(true)
        expect(h.repo.state.events).toHaveLength(1)

        const conflict = await h.runExit(
            h.events.publish(claims, {
                eventId: 'evt-1',
                type: 'app.custom.hello',
                category: 'custom',
                payload: { ok: 'no' },
            })
        )
        expect(conflict.ok).toBe(false)
        if (!conflict.ok) {
            expect((conflict.error as RuntimeAppG03ConflictError).reason).toBe(
                'event_conflict'
            )
        }
        expect(h.repo.state.events).toHaveLength(1)

        const tooBig = await h.runExit(
            h.events.publish(claims, {
                eventId: 'evt-big',
                type: 'app.custom.hello',
                category: 'custom',
                payload: { big: 'x'.repeat(20 * 1024) },
            })
        )
        expect(tooBig.ok).toBe(false)
        if (!tooBig.ok) {
            expect(tooBig.error).toBeInstanceOf(
                RuntimeAppG04PayloadTooLargeError
            )
        }
        expect(h.repo.state.events).toHaveLength(1)

        const invalid = await h.runExit(
            h.events.publish(claims, {
                eventId: 'evt-bad',
                type: 'not-namespaced',
                category: 'custom',
                payload: {},
            })
        )
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) {
            expect(invalid.error).toBeInstanceOf(
                RuntimeAppG03InvalidArgumentError
            )
        }
        expect(h.repo.state.events).toHaveLength(1)
        expect(h.repo.state.audits.map((a) => a.action)).toContain(
            'events.publish'
        )
    })

    it('streams lifecycle events with cursor resume, retention refusal, tenant isolation, live notify and cleanup', async () => {
        const h = makeHarness()
        await h.run(
            h.events.publish(claims, {
                eventId: 'e1',
                type: 'app.lifecycle.started',
                category: 'lifecycle',
                payload: { n: 1 },
            })
        )
        await h.run(
            h.events.publish(claims, {
                eventId: 'e2',
                type: 'app.lifecycle.stopped',
                category: 'lifecycle',
                payload: { n: 2 },
            })
        )
        const stream = await h.run(h.events.lifecycle(claims, { tail: 10 }))
        const first = await stream.next()
        expect(first.done).toBe(false)
        if (!first.done) {
            expect(first.value.event.eventId).toBe('e1')
            expect(first.value.cursor.startsWith('evt_')).toBe(true)
        }
        const second = await stream.next()
        expect(second.done).toBe(false)
        if (!second.done) {
            expect(second.value.event.eventId).toBe('e2')
        }
        await stream.return?.()
        expect(h.repo.state.eventListenerCloseCount).toBeGreaterThanOrEqual(1)
        expect(h.repo.state.eventListeners.size).toBe(0)

        const afterFirst = (first as IteratorYieldResult<{ cursor: string }>)
            .value.cursor
        const resumed = await h.run(
            h.events.lifecycle(claims, { after: afterFirst, tail: 10 })
        )
        const resumedStep = await resumed.next()
        expect(resumedStep.done).toBe(false)
        if (!resumedStep.done) {
            expect(resumedStep.value.event.eventId).toBe('e2')
        }
        await resumed.return?.()

        const invalid = await h.runExit(
            h.events.lifecycle(claims, { after: 'bad', tail: 10 })
        )
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) {
            expect(
                (invalid.error as RuntimeAppG03InvalidArgumentError).reason
            ).toBe('invalid_cursor')
        }
        const oldCursor = encodeRuntimeEventCursor({
            sequence: '1',
            publishedAt: new Date(NOW.getTime() - 200 * 3_600_000),
        })
        const expired = await h.runExit(
            h.events.lifecycle(claims, { after: oldCursor, tail: 10 })
        )
        expect(expired.ok).toBe(false)
        if (!expired.ok) {
            expect(
                (expired.error as RuntimeAppG03PreconditionError).reason
            ).toBe('cursor_expired')
        }

        const other = testClaims({
            sub: 'wl_other',
            serviceId: '99999999-9999-4999-8999-999999999999',
            deploymentId: '88888888-8888-4888-8888-888888888888',
        })
        await h.run(
            h.events.publish(other, {
                eventId: 'e-other',
                type: 'app.lifecycle.started',
                category: 'lifecycle',
                payload: {},
            })
        )
        const otherStream = await h.run(h.events.lifecycle(other, { tail: 10 }))
        const otherFirst = await otherStream.next()
        expect(otherFirst.done).toBe(false)
        if (!otherFirst.done) {
            expect(otherFirst.value.event.eventId).toBe('e-other')
        }
        await otherStream.return?.()

        // Internal events from job transitions are visible in the lifecycle stream.
        await h.run(h.jobs.enqueue(claims, jobInput({ name: 'evented' })))
        const categoryStream = await h.run(
            h.events.lifecycle(claims, { tail: 10, category: 'job' })
        )
        const categoryStep = await categoryStream.next()
        expect(categoryStep.done).toBe(false)
        if (!categoryStep.done) {
            expect(categoryStep.value.event.type).toBe('app.job.queued')
            expect(categoryStep.value.event.category).toBe('job')
        }
        await categoryStream.return?.()

        // Live delivery wakes from NOTIFY, not polling.
        const live = await h.run(h.events.lifecycle(claims, { tail: 0 }))
        const livePromise = live.next()
        await new Promise((resolve) => setTimeout(resolve, 10))
        await h.run(
            h.events.publish(claims, {
                eventId: 'e3',
                type: 'app.custom.live',
                category: 'custom',
                payload: {},
            })
        )
        const liveStep = await livePromise
        expect(liveStep.done).toBe(false)
        if (!liveStep.done) {
            expect(liveStep.value.event.eventId).toBe('e3')
        }
        await live.return?.()
        expect(h.repo.state.eventListeners.size).toBe(0)
    })
})
