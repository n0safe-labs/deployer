import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { RuntimeAppG03UnavailableError } from './runtime-app.g03.errors'
import {
    RuntimeAppScheduleScheduler,
    resolveRuntimeAppScheduleSchedulerConfig,
} from './runtime-app.schedule-scheduler'
import {
    SCHEDULE_TEST_NOW,
    SCHEDULE_TEST_ORG,
    makeJobRecord,
    makeRunRecord,
    makeScheduleHarness,
    makeScheduleRecord,
} from './runtime-app.schedule.test-helpers'
import { testClaims } from './runtime-app.g04.test-helpers'

const claims = testClaims()

describe('runtime-app due schedule tick', () => {
    it('runs due schedules from the stored slot, excludes paused, and recomputes on resume', async () => {
        const h = makeScheduleHarness()
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        h.repo.state.schedules.push(makeScheduleRecord({ nextRunAt: dueSlot }))
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)
        const results = await h.run(h.schedules.runDueSchedules(now))
        expect(results).toHaveLength(1)
        expect(results[0]).toMatchObject({
            action: 'run',
            scheduleId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        })
        expect(results[0]?.jobId).toBeTruthy()
        expect(h.repo.state.jobs).toHaveLength(1)
        expect(h.repo.state.scheduleRuns).toHaveLength(1)
        expect(h.repo.state.scheduleRuns[0]?.scheduledFor?.toISOString()).toBe(
            dueSlot.toISOString()
        )
        expect(h.repo.state.events.map((event) => event.type)).toContain(
            'app.schedule.run.enqueued'
        )
        const schedule = h.repo.state.schedules[0]!
        expect(schedule.nextRunAt?.toISOString()).toBe(
            new Date(SCHEDULE_TEST_NOW.getTime() + 120_000).toISOString()
        )
        expect(schedule.runCount).toBe(1)
        expect(schedule.dispatchLeaseOwner).toBeNull()

        const paused = makeScheduleRecord({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
            name: 'paused',
            enabled: false,
            pausedAt: SCHEDULE_TEST_NOW,
            nextRunAt: null,
        })
        h.repo.state.schedules.push(paused)
        const pausedResults = await h.run(
            h.schedules.runDueSchedules(new Date(now.getTime() + 120_000))
        )
        expect(
            pausedResults.some((entry) => entry.scheduleId === paused.id)
        ).toBe(false)
        expect(
            h.repo.state.scheduleRuns.filter(
                (run) => run.scheduleId === paused.id
            )
        ).toHaveLength(0)

        // Resume at a later clock recomputes nextRunAt from "now", not the old slot.
        const resumeRow = makeScheduleRecord({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac',
            name: 'resume-me',
            nextRunAt: new Date(SCHEDULE_TEST_NOW.getTime() + 60_000),
        })
        h.repo.state.schedules.push(resumeRow)
        const later = new Date(SCHEDULE_TEST_NOW.getTime() + 600_000)
        h.setNow(later)
        const resumed = await h.run(
            h.schedules.resume(claims, resumeRow.id, {})
        )
        expect(resumed.enabled).toBe(true)
        expect(new Date(resumed.nextRunAt!).getTime()).toBeGreaterThan(
            later.getTime()
        )
        const resumedTick = await h.run(h.schedules.runDueSchedules(later))
        expect(
            resumedTick.some((entry) => entry.scheduleId === resumeRow.id)
        ).toBe(false)
    })

    it('skips missed windows honestly by default and catches up one slot at a time when enabled', async () => {
        const h = makeScheduleHarness()
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        const missedAt = new Date(SCHEDULE_TEST_NOW.getTime() + 180_000)
        h.repo.state.schedules.push(makeScheduleRecord({ nextRunAt: dueSlot }))
        const missed = await h.run(h.schedules.runDueSchedules(missedAt))
        expect(missed).toHaveLength(1)
        expect(missed[0]?.action).toBe('skip')
        expect(missed[0]?.reason).toBe('missed_window')
        const skippedRun = h.repo.state.scheduleRuns[0]!
        expect(skippedRun.status).toBe('skipped')
        expect(skippedRun.error).toBe('missed_window')
        expect(skippedRun.scheduledFor?.toISOString()).toBe(
            dueSlot.toISOString()
        )
        const schedule = h.repo.state.schedules[0]!
        expect(schedule.nextRunAt?.getTime()).toBeGreaterThan(
            missedAt.getTime()
        )
        expect(
            h.repo.state.audits.find(
                (audit) =>
                    audit.action === 'schedules.run_due' &&
                    audit.reason === 'missed_window'
            )?.outcome
        ).toBe('allowed')
        expect(h.repo.state.events.map((event) => event.type)).toContain(
            'app.schedule.run.skipped'
        )

        const catchUpHarness = makeScheduleHarness()
        catchUpHarness.repo.state.schedules.push(
            makeScheduleRecord({ overlap: 'allow', nextRunAt: dueSlot })
        )
        const caught = await catchUpHarness.run(
            catchUpHarness.schedules.runDueSchedules(missedAt, {
                catchUp: true,
            })
        )
        expect(caught[0]?.action).toBe('run')
        expect(caught[0]?.run?.scheduledFor).toBe(dueSlot.toISOString())
        const caughtSchedule = catchUpHarness.repo.state.schedules[0]!
        expect(caughtSchedule.nextRunAt?.toISOString()).toBe(
            new Date(dueSlot.getTime() + 60_000).toISOString()
        )
        // Catch-up leaves the next slot due for the next tick.
        const second = await catchUpHarness.run(
            catchUpHarness.schedules.runDueSchedules(missedAt, {
                catchUp: true,
            })
        )
        expect(second[0]?.action).toBe('run')
        expect(second[0]?.run?.scheduledFor).toBe(
            new Date(dueSlot.getTime() + 60_000).toISOString()
        )
    })

    it('handles overlap skip, allow and replace (cancelling the replaced job)', async () => {
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)

        const skipHarness = makeScheduleHarness()
        skipHarness.repo.state.schedules.push(
            makeScheduleRecord({ overlap: 'skip', nextRunAt: dueSlot })
        )
        skipHarness.repo.state.scheduleRuns.push(
            makeRunRecord({
                id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
                scheduledFor: new Date(SCHEDULE_TEST_NOW.getTime() - 30_000),
                jobId: null,
                startedAt: new Date(SCHEDULE_TEST_NOW.getTime() - 10_000),
                createdAt: new Date(SCHEDULE_TEST_NOW.getTime() - 10_000),
            })
        )
        const skipped = await skipHarness.run(
            skipHarness.schedules.runDueSchedules(now)
        )
        expect(skipped[0]?.action).toBe('skip')
        expect(skipped[0]?.reason).toContain('still running')
        expect(skipHarness.repo.state.jobs).toHaveLength(0)
        expect(
            skipHarness.repo.state.scheduleRuns.filter(
                (run) => run.status === 'skipped'
            )
        ).toHaveLength(1)
        expect(
            skipHarness.repo.state.schedules[0]?.nextRunAt?.toISOString()
        ).toBe(new Date(SCHEDULE_TEST_NOW.getTime() + 120_000).toISOString())
        expect(skipHarness.repo.state.events.map((e) => e.type)).toContain(
            'app.schedule.run.skipped'
        )

        const allowHarness = makeScheduleHarness()
        allowHarness.repo.state.schedules.push(
            makeScheduleRecord({ overlap: 'allow', nextRunAt: dueSlot })
        )
        allowHarness.repo.state.scheduleRuns.push(
            makeRunRecord({
                id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
                jobId: null,
                startedAt: new Date(SCHEDULE_TEST_NOW.getTime() - 10_000),
            })
        )
        const allowed = await allowHarness.run(
            allowHarness.schedules.runDueSchedules(now)
        )
        expect(allowed[0]?.action).toBe('run')
        expect(allowHarness.repo.state.jobs).toHaveLength(1)
        expect(allowHarness.repo.state.scheduleRuns).toHaveLength(2)

        const replaceHarness = makeScheduleHarness()
        const oldJob = makeJobRecord({
            id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
            status: 'queued',
        })
        replaceHarness.repo.state.jobs.push(oldJob)
        replaceHarness.repo.state.schedules.push(
            makeScheduleRecord({ overlap: 'replace', nextRunAt: dueSlot })
        )
        replaceHarness.repo.state.scheduleRuns.push(
            makeRunRecord({
                id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
                jobId: oldJob.id,
                startedAt: new Date(SCHEDULE_TEST_NOW.getTime() - 10_000),
            })
        )
        const replaced = await replaceHarness.run(
            replaceHarness.schedules.runDueSchedules(now)
        )
        expect(replaced[0]?.action).toBe('replace')
        expect(replaced[0]?.jobId).toBeTruthy()
        expect(replaced[0]?.jobId).not.toBe(oldJob.id)
        const oldRun = replaceHarness.repo.state.scheduleRuns.find(
            (run) => run.id === 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3'
        )!
        expect(oldRun.status).toBe('skipped')
        expect(oldRun.error).toBe('replaced_by_overlap')
        const cancelled = replaceHarness.repo.state.jobs.find(
            (job) => job.id === oldJob.id
        )!
        expect(cancelled.status).toBe('cancelled')
        expect(cancelled.cancelledAt?.getTime()).toBe(now.getTime())
        expect(replaceHarness.repo.state.jobs).toHaveLength(2)
    })

    it('respects leases: conflict, expiry takeover, and release on error', async () => {
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)

        const conflicted = makeScheduleHarness()
        conflicted.repo.state.schedules.push(
            makeScheduleRecord({
                nextRunAt: dueSlot,
                dispatchLeaseOwner: 'other-worker',
                dispatchLeaseExpiresAt: new Date(now.getTime() + 30_000),
            })
        )
        const conflictResults = await conflicted.run(
            conflicted.schedules.runDueSchedules(now, {
                workerId: 'worker-a',
            })
        )
        expect(conflictResults).toEqual([])
        expect(conflicted.repo.state.jobs).toHaveLength(0)
        expect(conflicted.repo.state.scheduleRuns).toHaveLength(0)
        expect(conflicted.repo.state.schedules[0]?.dispatchLeaseOwner).toBe(
            'other-worker'
        )

        const expired = makeScheduleHarness()
        expired.repo.state.schedules.push(
            makeScheduleRecord({
                nextRunAt: dueSlot,
                dispatchLeaseOwner: 'dead-worker',
                dispatchLeaseExpiresAt: new Date(now.getTime() - 1_000),
            })
        )
        const taken = await expired.run(
            expired.schedules.runDueSchedules(now, { workerId: 'worker-b' })
        )
        expect(taken).toHaveLength(1)
        expect(taken[0]?.action).toBe('run')
        expect(expired.repo.state.schedules[0]?.dispatchLeaseOwner).toBeNull()
        expect(
            expired.repo.state.schedules[0]?.dispatchLeaseExpiresAt
        ).toBeNull()

        const errored = makeScheduleHarness()
        errored.repo.state.schedules.push(
            makeScheduleRecord({ nextRunAt: dueSlot })
        )
        ;(
            errored.repo as unknown as {
                workloadImage: typeof errored.repo.workloadImage
            }
        ).workloadImage = async () => {
            throw new Error('store exploded')
        }
        const failure = await errored.run(
            errored.schedules.runDueSchedules(now, { workerId: 'worker-c' })
        )
        expect(failure[0]?.action).toBe('failed')
        expect(errored.repo.state.schedules[0]?.dispatchLeaseOwner).toBeNull()
        expect(
            errored.repo.state.schedules[0]?.dispatchLeaseExpiresAt
        ).toBeNull()
    })

    it('enforces idempotent slot replay, bounded batches, gates and row-derived tenancy', async () => {
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)

        // Same due slot replay: no duplicate run/job/event.
        const replay = makeScheduleHarness()
        replay.repo.state.schedules.push(
            makeScheduleRecord({ nextRunAt: dueSlot })
        )
        const first = await replay.run(replay.schedules.runDueSchedules(now))
        expect(first).toHaveLength(1)
        expect(replay.repo.state.jobs).toHaveLength(1)
        expect(replay.repo.state.scheduleRuns).toHaveLength(1)
        expect(replay.repo.state.events).toHaveLength(1)
        ;(
            replay.repo.state.schedules[0] as {
                nextRunAt: Date | null
            }
        ).nextRunAt = dueSlot
        const second = await replay.run(replay.schedules.runDueSchedules(now))
        expect(second).toHaveLength(1)
        expect(second[0]?.jobId).toBe(first[0]?.jobId)
        expect(replay.repo.state.jobs).toHaveLength(1)
        expect(replay.repo.state.scheduleRuns).toHaveLength(1)
        expect(replay.repo.state.events).toHaveLength(1)
        expect(replay.repo.state.schedules[0]?.runCount).toBe(1)

        // Gate before read: no mutation, no rows, no lease.
        const gated = makeScheduleHarness()
        gated.repo.state.schedules.push(
            makeScheduleRecord({ nextRunAt: dueSlot })
        )
        expect(
            await gated.run(
                gated.schedules.runDueSchedules(now, { leader: false })
            )
        ).toEqual([])
        expect(
            await gated.run(
                gated.schedules.runDueSchedules(now, {
                    nodeConfigured: false,
                })
            )
        ).toEqual([])
        expect(gated.repo.state.scheduleRuns).toHaveLength(0)
        expect(gated.repo.state.jobs).toHaveLength(0)
        expect(gated.repo.state.events).toHaveLength(0)
        expect(gated.repo.state.audits).toHaveLength(0)
        expect(gated.repo.state.schedules[0]?.nextRunAt?.toISOString()).toBe(
            dueSlot.toISOString()
        )

        // Bounded batch leaves remaining due rows for the next tick.
        const batch = makeScheduleHarness()
        for (let index = 0; index < 3; index += 1) {
            batch.repo.state.schedules.push(
                makeScheduleRecord({
                    id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${String(index)}`,
                    name: `due-${String(index)}`,
                    nextRunAt: dueSlot,
                })
            )
        }
        const batchFirst = await batch.run(
            batch.schedules.runDueSchedules(now, { batchLimit: 2 })
        )
        expect(batchFirst).toHaveLength(2)
        expect(batch.repo.state.scheduleRuns).toHaveLength(2)
        const batchSecond = await batch.run(
            batch.schedules.runDueSchedules(now, { batchLimit: 2 })
        )
        expect(batchSecond).toHaveLength(1)
        expect(batch.repo.state.scheduleRuns).toHaveLength(3)

        // Cross-tenant rows are processed with their own tenant, never a caller's.
        const tenants = makeScheduleHarness({ recordImageClaims: true })
        const orgB = '99999999-9999-4999-8999-999999999999'
        tenants.repo.state.schedules.push(
            makeScheduleRecord({ nextRunAt: dueSlot }),
            makeScheduleRecord({
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaad',
                name: 'other-org',
                organizationId: orgB,
                projectId: '88888888-8888-4888-8888-888888888888',
                serviceId: '77777777-7777-4777-8777-777777777777',
                deploymentId: '66666666-6666-4666-8666-666666666666',
                environmentId: '55555555-5555-4555-8555-555555555556',
                workloadId: 'wl_other',
                nextRunAt: dueSlot,
            })
        )
        const cross = await tenants.run(tenants.schedules.runDueSchedules(now))
        expect(cross).toHaveLength(2)
        expect(
            tenants.imageClaims.map((entry) => entry.organizationId).sort()
        ).toEqual([SCHEDULE_TEST_ORG, orgB].sort())
        expect(
            [
                ...new Set(
                    tenants.repo.state.jobs.map((job) => job.organizationId)
                ),
            ].sort()
        ).toEqual([SCHEDULE_TEST_ORG, orgB].sort())
        expect(
            [
                ...new Set(
                    tenants.repo.state.events.map((e) => e.organizationId)
                ),
            ].sort()
        ).toEqual([SCHEDULE_TEST_ORG, orgB].sort())
        const auditOrgs = tenants.repo.state.audits
            .filter((audit) => audit.action === 'schedules.run_due')
            .map((audit) => audit.claims.organizationId)
            .sort()
        expect(auditOrgs).toEqual([SCHEDULE_TEST_ORG, orgB].sort())
    })

    it('reconciles terminal linked jobs and treats external runs as running until ttl', async () => {
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)
        const h = makeScheduleHarness()
        const completed = makeJobRecord({
            id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
            status: 'completed',
            completedAt: new Date(now.getTime() - 5_000),
            heartbeatAt: new Date(now.getTime() - 6_000),
        })
        h.repo.state.jobs.push(completed)
        h.repo.state.schedules.push(
            makeScheduleRecord({
                kind: 'cron',
                expression: '*/5 * * * *',
                nextRunAt: dueSlot,
            })
        )
        h.repo.state.scheduleRuns.push(
            makeRunRecord({
                id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
                jobId: completed.id,
                scheduledFor: new Date(SCHEDULE_TEST_NOW.getTime() - 60_000),
                startedAt: new Date(SCHEDULE_TEST_NOW.getTime() - 50_000),
            })
        )
        const results = await h.run(h.schedules.runDueSchedules(now))
        expect(results[0]?.action).toBe('run')
        const oldRun = h.repo.state.scheduleRuns.find(
            (run) => run.id === 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4'
        )!
        expect(oldRun.status).toBe('succeeded')
        expect(oldRun.finishedAt?.getTime()).toBe(
            completed.completedAt!.getTime()
        )

        const external = makeScheduleHarness()
        external.repo.state.schedules.push(
            makeScheduleRecord({ nextRunAt: dueSlot })
        )
        external.repo.state.scheduleRuns.push(
            makeRunRecord({
                id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5',
                jobId: null,
                startedAt: new Date(now.getTime() - 10_000),
                externalProvider: 'kubernetes',
                externalClusterId: '',
                externalNamespace: 'jobs',
                externalName: 'rapp-existing',
                externalStatus: 'active',
            })
        )
        const blocked = await external.run(
            external.schedules.runDueSchedules(now)
        )
        expect(blocked[0]?.action).toBe('skip')
        expect(blocked[0]?.reason).toContain('still running')
    })

    it('bumps rowVersion on claim and advance and reports advance conflicts honestly', async () => {
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)
        const h = makeScheduleHarness()
        h.repo.state.schedules.push(makeScheduleRecord({ nextRunAt: dueSlot }))
        const results = await h.run(h.schedules.runDueSchedules(now))
        expect(results[0]?.action).toBe('run')
        const saved = h.repo.state.schedules[0]!
        expect(saved.rowVersion).toBe(3)
        expect(saved.dispatchLeaseOwner).toBeNull()

        const conflicted = makeScheduleHarness()
        conflicted.repo.state.schedules.push(
            makeScheduleRecord({ nextRunAt: dueSlot })
        )
        const original = conflicted.repo.updateSchedule.bind(conflicted.repo)
        let injected = false
        conflicted.repo.updateSchedule = async (
            scopedClaims,
            scheduleId,
            expected,
            patch
        ) => {
            if (
                !injected &&
                scopedClaims === null &&
                patch.lastRunAt !== undefined
            ) {
                injected = true
                const index = conflicted.repo.state.schedules.findIndex(
                    (row) => row.id === scheduleId
                )
                if (index >= 0) {
                    const row = conflicted.repo.state.schedules[index]!
                    conflicted.repo.state.schedules[index] = {
                        ...row,
                        rowVersion: row.rowVersion + 1,
                    }
                }
            }
            return original(scopedClaims, scheduleId, expected, patch)
        }
        const failed = await conflicted.run(
            conflicted.schedules.runDueSchedules(now)
        )
        expect(failed[0]).toMatchObject({
            action: 'failed',
            reason: 'schedule_advance_conflict',
        })
        expect(
            conflicted.repo.state.schedules[0]?.dispatchLeaseOwner
        ).toBeNull()
        expect(conflicted.repo.state.audits).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    action: 'schedules.advance',
                    outcome: 'failed',
                    reason: 'schedule_advance_conflict',
                }),
            ])
        )
        expect(conflicted.repo.state.jobs).toHaveLength(1)
        expect(conflicted.repo.state.scheduleRuns).toHaveLength(1)
        const replay = await conflicted.run(
            conflicted.schedules.runDueSchedules(now)
        )
        expect(replay[0]?.action).toBe('run')
        expect(conflicted.repo.state.jobs).toHaveLength(1)
        expect(conflicted.repo.state.scheduleRuns).toHaveLength(1)
    })

    it('reconciles terminal external schedule runs before overlap decisions', async () => {
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)
        const port = {
            dispatch: () =>
                Effect.fail(
                    new RuntimeAppG03UnavailableError(
                        'process_engine_unavailable',
                        'dispatch should not be called for docker schedule'
                    )
                ),
            reconcileRun: () =>
                Effect.succeed({
                    status: 'succeeded' as const,
                    externalStatus: 'provisioned' as const,
                    error: null,
                }),
        }
        const h = makeScheduleHarness({ executorPort: port })
        h.repo.state.schedules.push(
            makeScheduleRecord({ nextRunAt: dueSlot, overlap: 'skip' })
        )
        h.repo.state.scheduleRuns.push(
            makeRunRecord({
                id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6',
                status: 'enqueued',
                jobId: null,
                startedAt: new Date(now.getTime() - 10_000),
                externalProvider: 'kubernetes',
                externalClusterId: '',
                externalNamespace: 'jobs',
                externalName: 'rapp-old',
                externalStatus: 'active',
            })
        )
        const results = await h.run(h.schedules.runDueSchedules(now))
        expect(results[0]?.action).toBe('run')
        const reconciled = h.repo.state.scheduleRuns.find(
            (run) => run.id === 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6'
        )!
        expect(reconciled.status).toBe('succeeded')
        expect(reconciled.finishedAt?.getTime()).toBe(now.getTime())
        expect(reconciled.externalStatus).toBe('provisioned')
        expect(h.repo.state.audits.map((audit) => audit.action)).toContain(
            'schedules.run_sync'
        )
        expect(h.repo.state.events.map((event) => event.type)).toEqual(
            expect.arrayContaining([
                'app.schedule.run.succeeded',
                'app.schedule.run.enqueued',
            ])
        )
    })

    it('generates unique default scheduler worker ids per instance', () => {
        const first = new RuntimeAppScheduleScheduler.live({})
        const second = new RuntimeAppScheduleScheduler.live({})
        const firstId = (first as unknown as { workerId: string }).workerId
        const secondId = (second as unknown as { workerId: string }).workerId
        expect(firstId).toMatch(/^runtime-app-scheduler-/)
        expect(firstId).not.toBe(secondId)
        expect(firstId.length).toBeLessThanOrEqual(128)
    })

    it('scheduler resolves env config, gates on leader/node and returns a summary', async () => {
        const config = resolveRuntimeAppScheduleSchedulerConfig({})
        expect(config).toEqual({
            enabled: true,
            intervalMs: 30_000,
            batchLimit: 100,
            leaseMs: 30_000,
            catchUp: false,
            executorTimeoutMs: 10_000,
        })
        const configured = resolveRuntimeAppScheduleSchedulerConfig({
            RUNTIME_APP_SCHEDULE_TICK_ENABLED: 'false',
            RUNTIME_APP_SCHEDULE_INTERVAL_MS: '5000',
            RUNTIME_APP_SCHEDULE_BATCH_LIMIT: '5000',
            RUNTIME_APP_SCHEDULE_LEASE_MS: '1234',
            RUNTIME_APP_SCHEDULE_CATCH_UP: 'true',
            RUNTIME_APP_SCHEDULE_EXECUTOR_TIMEOUT_MS: '2500',
        })
        expect(configured).toEqual({
            enabled: false,
            intervalMs: 5000,
            batchLimit: 1000,
            leaseMs: 1234,
            catchUp: true,
            executorTimeoutMs: 2500,
        })

        const h = makeScheduleHarness()
        const dueSlot = new Date(SCHEDULE_TEST_NOW.getTime() + 60_000)
        const now = new Date(SCHEDULE_TEST_NOW.getTime() + 61_000)
        h.repo.state.schedules.push(makeScheduleRecord({ nextRunAt: dueSlot }))
        const scheduler = new RuntimeAppScheduleScheduler.live({
            env: { RUNTIME_APP_SCHEDULE_INTERVAL_MS: '1000' },
            now: () => now,
            workerId: 'scheduler-a',
            isLeader: () => true,
            isNodeConfigured: () => true,
            service: h.schedules,
        })
        expect(scheduler.config.intervalMs).toBe(1000)
        const tick = await h.run(scheduler.tick())
        expect(tick.leader).toBe(true)
        expect(tick.nodeConfigured).toBe(true)
        expect(tick.ran).toBe(1)
        expect(tick.results).toHaveLength(1)
        expect(tick.total).toBe(1)

        const second = new Date(SCHEDULE_TEST_NOW.getTime() + 120_000)
        h.repo.state.schedules.push(
            makeScheduleRecord({
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaae',
                name: 'second',
                nextRunAt: new Date(SCHEDULE_TEST_NOW.getTime() + 62_000),
            })
        )
        const notLeader = new RuntimeAppScheduleScheduler.live({
            now: () => second,
            isLeader: () => false,
            service: h.schedules,
        })
        const before = h.repo.state.scheduleRuns.length
        const gated = await h.run(notLeader.tick())
        expect(gated.leader).toBe(false)
        expect(gated.results).toEqual([])
        expect(h.repo.state.scheduleRuns.length).toBe(before)

        const noNode = new RuntimeAppScheduleScheduler.live({
            now: () => second,
            isNodeConfigured: () => false,
            service: h.schedules,
        })
        const nodeGated = await h.run(noNode.tick())
        expect(nodeGated.nodeConfigured).toBe(false)
        expect(nodeGated.results).toEqual([])
    })
})
