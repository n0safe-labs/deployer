import { Deferred, Effect, Fiber, Stream } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DeploymentQueueJobType } from '@deployer/contracts-entities'

import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

import { PROJECT_CONCURRENCY_ENV } from '../deployment-queue-concurrency/deployment-queue-concurrency'
import { DeploymentJobConflict } from '../deployment-job-ledger/deployment-job-ledger'
import {
    DeploymentQueueLifecycle,
    type DeploymentQueueLifecycleShape,
} from './deployment-queue-lifecycle.service'
import { InMemoryDeploymentJobLedger } from '../repositories/in-memory-deployment-job-ledger'
import { InMemoryDeploymentQueueRepository } from '../repositories/in-memory-deployment-queue.repository'

/**
 * What the lifecycle service itself owns: the typed events, the RxJS
 * `onJobQueued` channel and the sweep that re-announces claimable jobs. The storage rules (idempotency, guarded
 * claims, retry vs dead-letter, lease reaping) are the repository's, proven against Postgres in
 * `deployment-queue.e2e-spec.ts`; here they run on the in-memory repository.
 */
describe('DeploymentQueueLifecycleService', () => {
    const basePayload = {
        deploymentId: '11111111-1111-4111-8111-111111111111',
        serviceId: '22222222-2222-4222-8222-222222222222',
        projectId: '33333333-3333-4333-8333-333333333333',
        environment: 'production',
        context: {},
    } as const

    let eventService: { emit: ReturnType<typeof vi.fn> }
    let service: DeploymentQueueLifecycleShape
    let repository: InMemoryDeploymentQueueRepository
    let ledger: InMemoryDeploymentJobLedger
    const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

    /** Readers started by a test, interrupted when it ends. */
    const readers: Fiber.Fiber<unknown>[] = []

    /**
     * Reads a stream from NOW on and resolves once it is attached: a Stream subscribes on its first
     * pull, so a test must wait for that before publishing or it publishes into nothing.
     */
    const collect = <A>(stream: Stream.Stream<A>) => {
        const seen: A[] = []
        const attached = Effect.runSync(Deferred.make<undefined>())
        const nextValue = Effect.runSync(Deferred.make<A>())
        readers.push(
            Effect.runFork(
                stream.pipe(
                    Stream.onStart(Deferred.succeed(attached, undefined)),
                    Stream.tap((value) => Deferred.succeed(nextValue, value)),
                    Stream.runForEach((value) =>
                        Effect.sync(() => {
                            seen.push(value)
                        })
                    )
                )
            )
        )
        return {
            seen,
            ready: () => run(Deferred.await(attached)),
            next: () => run(Deferred.await(nextValue)),
        }
    }

    const claimInput = { workerId: 'w1', limit: 1, leaseDurationSec: 60 }
    const enqueue = (key: string, extra: { maxAttempts?: number } = {}) =>
        run(
            service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: key,
                payload: basePayload,
                maxAttempts: extra.maxAttempts ?? 3,
            })
        )
    const emitted = (event: string) =>
        eventService.emit.mock.calls.filter((call) => call[0] === event)

    beforeEach(() => {
        // The project gate reads the operator override; a value left by the shell must not change
        // the default the assertions below describe.
        Reflect.deleteProperty(process.env, PROJECT_CONCURRENCY_ENV)
        eventService = { emit: vi.fn() }
        repository = new InMemoryDeploymentQueueRepository()
        ledger = new InMemoryDeploymentJobLedger()
        service = new DeploymentQueueLifecycle.live(
            repository,
            eventService as never,
            { jobLedger: ledger }
        )
    })

    afterEach(async () => {
        for (const reader of readers.splice(0)) {
            await run(Fiber.interrupt(reader))
        }
        await run(service.onModuleDestroy?.() ?? Effect.void)
        vi.useRealTimers()
    })

    it('emits jobEnqueued once for a new job', async () => {
        const result = await enqueue('k-enqueue')

        expect(result).toMatchObject({ enqueued: true, deduplicated: false })
        expect(emitted('jobEnqueued')).toHaveLength(1)
    })

    it('announces a new job on onJobQueued, but not a deduplicated enqueue', async () => {
        const queue = collect(service.jobQueued)
        await queue.ready()
        const seen = queue.seen

        const first = await enqueue('k-dedupe')
        const second = await enqueue('k-dedupe')

        expect(second.deduplicated).toBe(true)
        expect(seen.map((item) => item.id)).toEqual([first.job.id])
        expect(emitted('jobEnqueued')).toHaveLength(1)
    })

    it('emits claim, heartbeat and completion events for the holder only', async () => {
        const { job } = await enqueue('k-flow')
        const claimed = await run(
            service.claimQueueJobByIdempotencyKey('k-flow', claimInput)
        )
        const lockToken = claimed?.lockToken ?? ''

        expect(
            await run(
                service.heartbeatQueueJob(job.id, {
                    workerId: 'intruder',
                    lockToken,
                    extendLeaseSec: 60,
                })
            )
        ).toBeNull()
        const beat = await run(
            service.heartbeatQueueJob(job.id, {
                workerId: 'w1',
                lockToken,
                extendLeaseSec: 60,
            })
        )
        expect(beat?.acknowledged).toBe(true)

        const done = await run(
            service.completeQueueJob(job.id, 'w1', lockToken, { image: 'x' })
        )
        expect(done?.job.status).toBe('succeeded')
        expect(emitted('jobClaimed')).toHaveLength(1)
        expect(emitted('jobHeartbeat')).toHaveLength(1)
        expect(emitted('jobCompleted')).toHaveLength(1)
    })

    it('re-announces a retry when it becomes claimable, and dead-letters once attempts are spent', async () => {
        vi.useFakeTimers()
        const queue = collect(service.jobQueued)
        await queue.ready()
        const seen = queue.seen
        const { job } = await enqueue('k-retry', { maxAttempts: 2 })
        const first = await run(
            service.claimQueueJobByIdempotencyKey('k-retry', claimInput)
        )

        const retried = await run(
            service.failQueueJob(job.id, {
                workerId: 'w1',
                lockToken: first?.lockToken ?? '',
                error: 'boom',
                retryable: true,
            })
        )
        expect(retried?.movedToDeadLetter).toBe(false)
        expect(seen.map((item) => item.id)).toEqual([job.id])

        await vi.advanceTimersByTimeAsync(5_001)
        expect(seen.map((item) => item.id)).toEqual([job.id, job.id])

        const second = await run(
            service.claimQueueJobByIdempotencyKey('k-retry', {
                ...claimInput,
                workerId: 'w2',
            })
        )
        const dead = await run(
            service.failQueueJob(job.id, {
                workerId: 'w2',
                lockToken: second?.lockToken ?? '',
                error: 'again',
                retryable: true,
            })
        )
        expect(dead?.movedToDeadLetter).toBe(true)
        expect(
            emitted('jobFailed').map((call) => call[2].movedToDeadLetter)
        ).toEqual([false, true])
        expect(
            (await run(service.listDeadLetterJobs({ limit: 10, offset: 0 })))
                .total
        ).toBe(1)
    })

    it('cancelling a queued retry stops its re-announcement', async () => {
        vi.useFakeTimers()
        const { job } = await enqueue('k-cancel')
        const claimed = await run(
            service.claimQueueJobByIdempotencyKey('k-cancel', claimInput)
        )
        await run(
            service.failQueueJob(job.id, {
                workerId: 'w1',
                lockToken: claimed?.lockToken ?? '',
                error: 'boom',
                retryable: true,
            })
        )
        const queue = collect(service.jobQueued)
        await queue.ready()
        const seen = queue.seen

        const cancelled = await run(service.cancelQueueJob(job.id, 'operator'))
        await vi.advanceTimersByTimeAsync(10_000)

        expect(cancelled?.status).toBe('cancelled')
        expect(seen.map((item) => item.id)).toEqual([])
    })

    it('reaps an expired lease back to the pool, reports it, and re-announces it for re-execution', async () => {
        vi.useFakeTimers()
        const queue = collect(service.jobQueued)
        await queue.ready()
        const seen = queue.seen
        const { job } = await enqueue('k-reap')
        await run(service.claimQueueJobByIdempotencyKey('k-reap', claimInput))

        expect(await run(service.reapExpiredLeases(new Date()))).toBe(0)
        expect(
            await run(service.reapExpiredLeases(new Date(Date.now() + 120_000)))
        ).toBe(1)

        expect((await run(service.findQueueJobById(job.id)))?.status).toBe(
            'queued'
        )
        expect(emitted('jobFailed')[0]?.[2]).toMatchObject({
            movedToDeadLetter: false,
            error: expect.stringContaining('lease expired'),
        })

        // DEPLOY-015: the reaped job must be announced again once it is claimable,
        // or no worker ever picks it up after its holder died.
        expect(seen.map((item) => item.id)).toEqual([job.id])
        await vi.advanceTimersByTimeAsync(121_000)
        expect(seen.map((item) => item.id)).toEqual([job.id, job.id])
        expect(
            await run(
                service.claimQueueJobByIdempotencyKey('k-reap', claimInput)
            )
        ).not.toBeNull()
    })

    it('the sweep re-announces jobs that were enqueued before a restart', async () => {
        const { job } = await enqueue('k-sweep')
        const restarted = new DeploymentQueueLifecycle.live(
            repository,
            eventService as never
        )
        const queue = collect(restarted.jobQueued)
        await queue.ready()
        const seen = queue.seen

        await run(restarted.sweep())

        expect(seen.map((item) => item.id)).toEqual([job.id])
    })

    it('replays a dead letter as a fresh job and refuses an unknown one', async () => {
        const { job } = await enqueue('k-replay', { maxAttempts: 1 })
        const claimed = await run(
            service.claimQueueJobByIdempotencyKey('k-replay', claimInput)
        )
        const dead = await run(
            service.failQueueJob(job.id, {
                workerId: 'w1',
                lockToken: claimed?.lockToken ?? '',
                error: 'bad',
                retryable: false,
            })
        )
        const deadId = dead?.movedToDeadLetter
            ? ((await run(service.listDeadLetterJobs({ limit: 1, offset: 0 })))
                  .items[0]?.id ?? '')
            : ''

        const replayed = await run(
            service.replayDeadLetterJob({
                deadLetterJobId: deadId,
                replayMode: 'same_payload',
                requestedBy: 'op',
                reason: 'retry',
            })
        )
        expect(replayed).toMatchObject({ replayed: true, replayCount: 1 })
        expect(emitted('deadLetterReplayed')).toHaveLength(1)

        const refused = await run(
            Effect.flip(
                service.replayDeadLetterJob({
                    deadLetterJobId: '00000000-0000-4000-8000-000000000000',
                    replayMode: 'same_payload',
                    requestedBy: 'op',
                    reason: 'x',
                })
            )
        )
        expect(refused).toBeInstanceOf(RuntimeNotFound)
    })

    describe('C02 attempt ledger', () => {
        it('records the claimed attempt, mirrors the heartbeat and finalizes it as succeeded', async () => {
            const { job } = await enqueue('k-ledger-flow')
            const claimed = await run(
                service.claimQueueJobByIdempotencyKey(
                    'k-ledger-flow',
                    claimInput
                )
            )
            const lockToken = claimed?.lockToken ?? ''

            let attempts = await run(
                ledger.listForDeployment(basePayload.deploymentId)
            )
            expect(attempts).toHaveLength(1)
            expect(attempts[0]).toMatchObject({
                queueJobId: job.id,
                idempotencyKey: 'k-ledger-flow',
                status: 'claimed',
                attempt: 1,
                leaseOwner: 'w1',
            })

            await run(
                service.heartbeatQueueJob(job.id, {
                    workerId: 'w1',
                    lockToken,
                    extendLeaseSec: 60,
                })
            )
            attempts = await run(
                ledger.listForDeployment(basePayload.deploymentId)
            )
            expect(attempts[0]).toMatchObject({ status: 'running' })
            expect(attempts[0]?.heartbeatAt).not.toBeNull()

            await run(
                service.completeQueueJob(job.id, 'w1', lockToken, {
                    image: 'registry/acme/api:sha',
                })
            )
            attempts = await run(
                ledger.listForDeployment(basePayload.deploymentId)
            )
            expect(attempts[0]).toMatchObject({
                status: 'succeeded',
                outcome: 'succeeded',
            })
            expect(attempts[0]?.metadata).toMatchObject({
                result: { image: 'registry/acme/api:sha' },
            })
        })

        it('finalizes a retryable failure as failed and opens attempt 2 on the next claim', async () => {
            const { job } = await enqueue('k-ledger-fail', {
                maxAttempts: 3,
            })
            const claimed = await run(
                service.claimQueueJobByIdempotencyKey(
                    'k-ledger-fail',
                    claimInput
                )
            )
            const lockToken = claimed?.lockToken ?? ''

            await run(
                service.failQueueJob(job.id, {
                    workerId: 'w1',
                    lockToken,
                    error: 'builder exploded',
                    retryable: true,
                    retryAt: new Date(0).toISOString(),
                })
            )
            let attempts = await run(
                ledger.listForDeployment(basePayload.deploymentId)
            )
            expect(attempts[0]).toMatchObject({
                status: 'failed',
                error: 'builder exploded',
                outcome: 'retry_scheduled',
            })

            expect(
                await run(
                    service.claimQueueJobByIdempotencyKey('k-ledger-fail', {
                        ...claimInput,
                        workerId: 'w2',
                    })
                )
            ).not.toBeNull()
            attempts = await run(
                ledger.listForDeployment(basePayload.deploymentId)
            )
            expect(attempts.map((attempt) => attempt.status)).toEqual([
                'failed',
                'claimed',
            ])
            expect(attempts[1]).toMatchObject({
                attempt: 2,
                leaseOwner: 'w2',
            })
        })

        it('marks the live attempt cancelled and refuses a late completion with a typed conflict', async () => {
            const { job } = await enqueue('k-ledger-cancel')
            const claimed = await run(
                service.claimQueueJobByIdempotencyKey(
                    'k-ledger-cancel',
                    claimInput
                )
            )
            const lockToken = claimed?.lockToken ?? ''

            await run(service.cancelQueueJob(job.id, 'operator cancel'))
            const attempts = await run(
                ledger.listForDeployment(basePayload.deploymentId)
            )
            expect(attempts[0]).toMatchObject({
                status: 'cancelled',
                outcome: 'cancelled',
                error: 'operator cancel',
            })

            const refused = await run(
                Effect.flip(
                    service.completeQueueJob(job.id, 'w1', lockToken, undefined)
                )
            )
            expect(refused).toBeInstanceOf(DeploymentJobConflict)
            expect(
                await run(ledger.listForDeployment(basePayload.deploymentId))
            ).toEqual(attempts)
        })

        it('expires the held attempt on reap and opens a distinct attempt on re-claim', async () => {
            vi.useFakeTimers()
            const { job } = await enqueue('k-ledger-reap')
            const first = await run(
                service.claimQueueJobByIdempotencyKey(
                    'k-ledger-reap',
                    claimInput
                )
            )
            const firstLock = first?.lockToken ?? ''

            expect(
                await run(
                    service.reapExpiredLeases(new Date(Date.now() + 120_000))
                )
            ).toBe(1)
            let attempts = await run(
                ledger.listForDeployment(basePayload.deploymentId)
            )
            expect(attempts).toHaveLength(1)
            expect(attempts[0]).toMatchObject({
                queueJobId: job.id,
                lockToken: firstLock,
                status: 'expired',
                outcome: 'expired',
            })

            await vi.advanceTimersByTimeAsync(121_000)
            const second = await run(
                service.claimQueueJobByIdempotencyKey('k-ledger-reap', {
                    ...claimInput,
                    workerId: 'w2',
                })
            )
            expect(second).not.toBeNull()
            attempts = await run(
                ledger.listForDeployment(basePayload.deploymentId)
            )
            expect(attempts.map((attempt) => attempt.status)).toEqual([
                'expired',
                'claimed',
            ])
            expect(attempts[0]?.attemptKey).not.toBe(attempts[1]?.attemptKey)
        })

        it('cancels every live attempt of a deployment', async () => {
            const { job } = await enqueue('k-ledger-cancel-all')
            await run(
                service.claimQueueJobByIdempotencyKey(
                    'k-ledger-cancel-all',
                    claimInput
                )
            )

            await run(
                service.cancelJobsForDeployment(
                    basePayload.deploymentId,
                    'deployment cancelled'
                )
            )

            expect(
                await run(ledger.listForDeployment(basePayload.deploymentId))
            ).toEqual([
                expect.objectContaining({
                    queueJobId: job.id,
                    status: 'cancelled',
                    error: 'deployment cancelled',
                }),
            ])
        })
    })

    it('cancelling a deployment cancels its live jobs and tells the worker', async () => {
        const { job } = await enqueue('k-cancel-deployment')
        await run(
            service.claimQueueJobByIdempotencyKey(
                'k-cancel-deployment',
                claimInput
            )
        )
        const queue = collect(service.jobCancelled)
        await queue.ready()
        const cancelled = queue.seen

        const result = await run(
            service.cancelJobsForDeployment(
                basePayload.deploymentId,
                'operator'
            )
        )

        expect(result.map((item) => item.id)).toEqual([job.id])
        expect(cancelled.map((item) => item.id)).toEqual([job.id])
        expect((await run(service.findQueueJobById(job.id)))?.status).toBe(
            'cancelled'
        )
        expect(
            await run(
                service.cancelJobsForDeployment(
                    basePayload.deploymentId,
                    'again'
                )
            )
        ).toEqual([])
    })

    describe('DEPLOY-022 pruning', () => {
        it('prunes finished jobs past retention and keeps live ones claimable', async () => {
            const { job: finished } = await enqueue('k-prune-finished')
            const claim = await run(
                service.claimQueueJobByIdempotencyKey(
                    'k-prune-finished',
                    claimInput
                )
            )
            await run(
                service.completeQueueJob(
                    finished.id,
                    'w1',
                    claim?.lockToken ?? '',
                    undefined
                )
            )
            const { job: live } = await enqueue('k-prune-live')

            // Everything "exists since now"; a cutoff just in the future puts the finished row past retention
            // without waiting for the 7-day window.
            const removed = await run(
                repository.pruneTerminal(new Date(Date.now() + 1), 100)
            )

            expect(removed).toBe(1)
            expect(await run(service.findQueueJobById(finished.id))).toBeNull()
            expect((await run(service.findQueueJobById(live.id)))?.status).toBe(
                'queued'
            )
        })

        it('removes at most the batch size per call', async () => {
            const first = await enqueue('k-prune-a')
            const second = await enqueue('k-prune-b')
            await run(service.cancelQueueJob(first.job.id, 'done'))
            await run(service.cancelQueueJob(second.job.id, 'done'))

            const removed = await run(
                repository.pruneTerminal(new Date(Date.now() + 1), 1)
            )

            expect(removed).toBe(1)
        })

        it('prunes on the sweep cadence with a cutoff in the past', async () => {
            const prune = vi.spyOn(repository, 'pruneTerminal')

            await run(service.sweep())

            expect(prune).toHaveBeenCalledTimes(1)
            const [cutoff, limit] = prune.mock.calls[0] ?? []
            expect(cutoff!.getTime()).toBeLessThan(Date.now())
            expect(limit).toBe(500)
        })
    })

    // ─── Per-project deployment concurrency ─────────────────────────────────
    describe('per-project concurrency', () => {
        const otherProjectId = '44444444-4444-4444-8444-444444444444'

        const enqueueFor = (
            key: string,
            projectId: string,
            type: DeploymentQueueJobType = 'deploy'
        ) =>
            run(
                service.enqueueQueueJob({
                    type,
                    idempotencyKey: key,
                    payload: { ...basePayload, projectId },
                    maxAttempts: 3,
                })
            )

        /** Three live deployments: exactly the default cap. */
        const fillProject = async (projectId: string) => {
            for (const key of ['pc-a', 'pc-b', 'pc-c'])
                await enqueueFor(`${key}:${projectId}`, projectId)
        }

        /** Runs one job to a dead letter so a replay can be attempted. */
        const makeDeadLetter = async (
            key: string,
            type: DeploymentQueueJobType = 'deploy'
        ) => {
            await run(
                service.enqueueQueueJob({
                    type,
                    idempotencyKey: key,
                    payload: { ...basePayload },
                    maxAttempts: 1,
                })
            )
            const claimed = await run(
                service.claimQueueJobByIdempotencyKey(key, claimInput)
            )
            const failed = await run(
                service.failQueueJob(claimed?.id ?? '', {
                    workerId: 'w1',
                    lockToken: claimed?.lockToken ?? '',
                    error: 'bad',
                    retryable: false,
                })
            )
            expect(failed?.movedToDeadLetter).toBe(true)
            const page = await run(
                service.listDeadLetterJobs({ limit: 10, offset: 0 })
            )
            return page.items.find((item) => item.idempotencyKey === key)!
        }

        it('assertProjectCapacity refuses at the limit and accepts another project', async () => {
            await fillProject(basePayload.projectId)

            const refused = await run(
                Effect.flip(
                    service.assertProjectCapacity({
                        projectId: basePayload.projectId,
                    })
                )
            )

            expect(refused).toBeInstanceOf(RuntimeConflict)
            expect(refused.message).toContain('concurrency limit of 3')
            await expect(
                run(
                    service.assertProjectCapacity({
                        projectId: otherProjectId,
                    })
                )
            ).resolves.toBeUndefined()
        })

        it('refuses the fourth live deployment in one project at the default limit', async () => {
            await fillProject(basePayload.projectId)

            const refused = await run(
                Effect.flip(
                    service.enqueueQueueJob({
                        type: 'deploy',
                        idempotencyKey: 'pc-d',
                        payload: { ...basePayload },
                        maxAttempts: 3,
                    })
                )
            )

            expect(refused).toBeInstanceOf(RuntimeConflict)
            expect(refused.message).toContain('concurrency limit of 3')
            expect(refused.message).toContain('0 running, 3 queued')
            expect(
                await run(service.listQueueJobs({ limit: 10, offset: 0 }))
            ).toMatchObject({ total: 3 })
        })

        it('scopes the limit to one project', async () => {
            await fillProject(basePayload.projectId)

            const other = await enqueueFor('pc-other-1', otherProjectId)

            expect(other).toMatchObject({
                enqueued: true,
                deduplicated: false,
            })
        })

        it('allows a deduplicated re-enqueue of a key that is already live', async () => {
            await fillProject(basePayload.projectId)

            const again = await enqueueFor(
                `pc-a:${basePayload.projectId}`,
                basePayload.projectId
            )

            expect(again).toMatchObject({ enqueued: true, deduplicated: true })
        })

        it('never gates cleanup or reconcile jobs', async () => {
            await fillProject(basePayload.projectId)

            for (const [key, type] of [
                ['pc-cleanup', 'cleanup'],
                ['pc-reconcile', 'reconcile'],
            ] as const) {
                const result = await enqueueFor(
                    key,
                    basePayload.projectId,
                    type
                )
                expect(result).toMatchObject({
                    enqueued: true,
                    deduplicated: false,
                })
            }
        })

        it('refuses replaying a dead-letter deployment at the limit and keeps it replayable', async () => {
            const dead = await makeDeadLetter('pc-dead-deploy')
            await fillProject(basePayload.projectId)

            const refused = await run(
                Effect.flip(
                    service.replayDeadLetterJob({
                        deadLetterJobId: dead.id,
                        replayMode: 'same_payload',
                        requestedBy: 'op',
                        reason: 'retry',
                    })
                )
            )
            expect(refused).toBeInstanceOf(RuntimeConflict)
            expect(refused.message).toContain('concurrency limit of 3')

            const untouched = await run(
                service.listDeadLetterJobs({ limit: 10, offset: 0 })
            )
            expect(untouched.total).toBe(1)
            expect(untouched.items[0]).toMatchObject({
                replayCount: 0,
                lastReplayAt: null,
            })

            // One deployment finishes/frees its slot: the same dead letter now replays.
            const live = await run(
                service.listQueueJobs({
                    status: 'queued',
                    limit: 10,
                    offset: 0,
                })
            )
            await run(service.cancelQueueJob(live.items[0]!.id, 'free a slot'))
            const replayed = await run(
                service.replayDeadLetterJob({
                    deadLetterJobId: dead.id,
                    replayMode: 'same_payload',
                    requestedBy: 'op',
                    reason: 'retry',
                })
            )

            expect(replayed).toMatchObject({ replayed: true, replayCount: 1 })
        })

        it('does not gate replaying a dead-letter cleanup job', async () => {
            const dead = await makeDeadLetter('pc-dead-cleanup', 'cleanup')
            await fillProject(basePayload.projectId)

            const replayed = await run(
                service.replayDeadLetterJob({
                    deadLetterJobId: dead.id,
                    replayMode: 'same_payload',
                    requestedBy: 'op',
                    reason: 'cleanup',
                })
            )

            expect(replayed).toMatchObject({ replayed: true, replayCount: 1 })
        })

        it('reports live counts and the resolved default limit', async () => {
            await enqueueFor('snap-1', basePayload.projectId)
            await enqueueFor('snap-2', basePayload.projectId)
            await run(
                service.claimQueueJobByIdempotencyKey('snap-1', claimInput)
            )
            await enqueueFor('snap-other', otherProjectId)

            const snapshot = await run(service.projectConcurrencySnapshot())

            expect(snapshot.perProject).toBe(3)
            expect(snapshot.globalMax).toBeGreaterThan(0)
            expect(snapshot.projects).toEqual(
                expect.arrayContaining([
                    {
                        projectId: basePayload.projectId,
                        limit: 3,
                        queued: 1,
                        running: 1,
                    },
                    {
                        projectId: otherProjectId,
                        limit: 3,
                        queued: 1,
                        running: 0,
                    },
                ])
            )
        })

        it('resolves the snapshot limit with the live row serviceId', async () => {
            const seen: { projectId: string; serviceId?: string }[] = []
            const limited = new DeploymentQueueLifecycle.live(
                repository,
                eventService as never,
                {
                    projectLimit: (input) => {
                        seen.push(input)
                        return Effect.succeed(5)
                    },
                }
            )
            await run(
                limited.enqueueQueueJob({
                    type: 'deploy',
                    idempotencyKey: 'snapshot-service',
                    payload: { ...basePayload },
                    maxAttempts: 3,
                })
            )

            const snapshot = await run(limited.projectConcurrencySnapshot())

            expect(seen).toContainEqual({
                projectId: basePayload.projectId,
                serviceId: basePayload.serviceId,
            })
            expect(snapshot.projects).toHaveLength(1)
            expect(snapshot.projects[0]).toMatchObject({
                limit: 5,
                queued: 1,
                running: 0,
            })
            expect(snapshot.projects[0]).not.toHaveProperty('serviceId')
        })

        it('uses the injected project limit for the gate and the snapshot', async () => {
            const limited = new DeploymentQueueLifecycle.live(
                repository,
                eventService as never,
                {
                    projectLimit: ({ projectId }) =>
                        Effect.succeed(projectId === otherProjectId ? 1 : 5),
                }
            )

            await run(
                limited.enqueueQueueJob({
                    type: 'deploy',
                    idempotencyKey: 'custom-1',
                    payload: { ...basePayload, projectId: otherProjectId },
                    maxAttempts: 3,
                })
            )
            const refused = await run(
                Effect.flip(
                    limited.enqueueQueueJob({
                        type: 'deploy',
                        idempotencyKey: 'custom-2',
                        payload: { ...basePayload, projectId: otherProjectId },
                        maxAttempts: 3,
                    })
                )
            )

            expect(refused).toBeInstanceOf(RuntimeConflict)
            expect(refused.message).toContain('concurrency limit of 1')
            expect(
                await run(limited.projectConcurrencySnapshot())
            ).toMatchObject({
                projects: [
                    {
                        projectId: otherProjectId,
                        limit: 1,
                        queued: 1,
                        running: 0,
                    },
                ],
            })
        })
    })

    // ─── PROJ-089: the production approval hold ─────────────────────────────
    describe('production approval hold', () => {
        it('does not claim a job parked for approval until it is released', async () => {
            await run(
                service.enqueueQueueJob({
                    type: 'deploy',
                    maxAttempts: 3,
                    idempotencyKey: 'hold:1',
                    payload: basePayload,
                    availableAt: '9999-12-31T23:59:59.000Z',
                })
            )

            const parked = await run(service.claimQueueJobs(claimInput))
            expect(parked.claimed).toHaveLength(0)

            const released = await run(
                service.releaseQueueJobHold(basePayload.deploymentId)
            )
            expect(released?.status).toBe('queued')

            const claimable = await run(service.claimQueueJobs(claimInput))
            expect(claimable.claimed).toHaveLength(1)
        })

        it('announces a released job to the worker at once', async () => {
            const queued = collect(service.jobQueued)
            await queued.ready()
            await run(
                service.enqueueQueueJob({
                    type: 'deploy',
                    maxAttempts: 3,
                    idempotencyKey: 'hold:2',
                    payload: basePayload,
                    availableAt: '9999-12-31T23:59:59.000Z',
                })
            )
            expect(queued.seen).toHaveLength(0)

            await run(service.releaseQueueJobHold(basePayload.deploymentId))
            await queued.next()
            expect(queued.seen).toHaveLength(1)
        })

        it('releases to a future notBefore, and to now for a past or absent one', async () => {
            const future = new Date(Date.now() + 60 * 60 * 1000).toISOString()
            const past = new Date(Date.now() - 60 * 60 * 1000).toISOString()
            const deploy = (deploymentId: string) =>
                run(
                    service.enqueueQueueJob({
                        type: 'deploy',
                        maxAttempts: 3,
                        idempotencyKey: `hold:not-before:${deploymentId}`,
                        payload: { ...basePayload, deploymentId },
                        availableAt: '9999-12-31T23:59:59.000Z',
                    })
                )

            const scheduledId = '44444444-4444-4444-8444-444444444441'
            const pastId = '44444444-4444-4444-8444-444444444442'
            const absentId = '44444444-4444-4444-8444-444444444443'
            await deploy(scheduledId)
            await deploy(pastId)
            await deploy(absentId)
            const before = Date.now()

            const scheduled = await run(
                service.releaseQueueJobHold(scheduledId, future)
            )
            const releasedPast = await run(
                service.releaseQueueJobHold(pastId, past)
            )
            const releasedNow = await run(service.releaseQueueJobHold(absentId))
            const after = Date.now()

            // A future freeze release keeps its scheduled moment; the hold is not
            // collapsed to "now" just because the job could run sooner.
            expect(scheduled?.availableAt).toBe(future)
            for (const released of [releasedPast, releasedNow]) {
                const at = Date.parse(released?.availableAt ?? '')
                expect(at).toBeGreaterThanOrEqual(before)
                expect(at).toBeLessThanOrEqual(after)
            }
        })
    })
})
