import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import type {
    DeploymentDeadLetterJob,
    DeploymentDeadLetterListInput,
    DeploymentQueueClaimInput,
    DeploymentQueueEnqueueInput,
    DeploymentQueueFailInput,
    DeploymentQueueHeartbeatInput,
    DeploymentQueueJob,
    DeploymentRetryPolicyUpdateInput,
} from '@deployer/contracts-entities'

import {
    defaultDeploymentRetryPolicyRecords,
    DeploymentRetryPolicyService,
    type DeploymentRetryPolicyRecord,
    type DeploymentRetryPolicyStoreShape,
    type DeploymentRetryPolicyUpdateOutcome,
} from '../deployment-queue-policy/deployment-retry-policy.service'

import {
    DEFAULT_RETRY_DELAY_MS,
    REAPED_AVAILABLE_DELAY_MS,
    type DeploymentQueueRepositoryShape,
    type QueueListFilters,
} from './deployment-queue.repository'

const held = (
    job: DeploymentQueueJob | undefined,
    workerId: string,
    lockToken: string
): job is DeploymentQueueJob =>
    job?.workerId === workerId &&
    job.lockToken === lockToken &&
    (job.status === 'claimed' || job.status === 'running')

const claimable = (
    job: DeploymentQueueJob,
    types: readonly string[] | undefined,
    now: number
) =>
    job.status === 'queued' &&
    new Date(job.availableAt).getTime() <= now &&
    (types === undefined || types.includes(job.type))

/**
 * The queue repository over plain maps, for unit specs that exercise the lifecycle and the services built on
 * it without a database. It follows the same rules as the Postgres one (idempotent enqueue, claim only what is
 * queued and due, every write guarded by worker id and lock token); the real thing is proven against Postgres in
 * `deployment-queue.e2e-spec.ts`.
 *
 * The two maps are the repository's state: a spec constructs `new InMemoryDeploymentQueueRepository()`.
 */
export class InMemoryDeploymentQueueRepository implements DeploymentQueueRepositoryShape {
    private readonly jobs = new Map<string, DeploymentQueueJob>()
    private readonly deadLetters = new Map<string, DeploymentDeadLetterJob>()
    private readonly retryPolicies = new Map<
        string,
        DeploymentRetryPolicyRecord
    >(
        defaultDeploymentRetryPolicyRecords().map((record) => [
            record.policy.id,
            record,
        ])
    )
    private readonly retryPolicyStore: DeploymentRetryPolicyStoreShape = {
        list: () =>
            Promise.resolve(
                [...this.retryPolicies.values()]
                    .map((record) => structuredClone(record))
                    .sort((a, b) => a.policy.id.localeCompare(b.policy.id))
            ),
        update: (
            id: string,
            policy: DeploymentRetryPolicyRecord['policy'],
            expectedRevision: number,
            updatedBy: string | null
        ): Promise<DeploymentRetryPolicyUpdateOutcome> => {
            const existing = this.retryPolicies.get(id)
            if (existing === undefined) {
                return Promise.resolve({
                    ok: false,
                    reason: 'not_found' as const,
                })
            }
            if (existing.revision !== expectedRevision) {
                return Promise.resolve({
                    ok: false,
                    reason: 'conflict' as const,
                    current: structuredClone(existing),
                })
            }
            const record: DeploymentRetryPolicyRecord = {
                policy: { ...policy, revision: expectedRevision + 1 },
                revision: expectedRevision + 1,
                updatedAt: new Date().toISOString(),
                updatedBy,
            }
            this.retryPolicies.set(id, record)
            return Promise.resolve({
                ok: true,
                record: structuredClone(record),
            })
        },
    }

    private claimOne(
        job: DeploymentQueueJob,
        input: DeploymentQueueClaimInput,
        now: number
    ): DeploymentQueueJob {
        const iso = new Date(now).toISOString()
        const claimed: DeploymentQueueJob = {
            ...job,
            status: 'claimed',
            workerId: input.workerId,
            lockToken: randomUUID(),
            connectivityStatus:
                input.workerConnectivityStatus ?? job.connectivityStatus,
            startedAt: job.startedAt ?? iso,
            leaseExpiresAt: new Date(
                now + input.leaseDurationSec * 1000
            ).toISOString(),
            updatedAt: iso,
        }
        this.jobs.set(claimed.id, claimed)
        return claimed
    }

    enqueue(
        input: DeploymentQueueEnqueueInput
    ): ReturnType<DeploymentQueueRepositoryShape['enqueue']> {
        return Effect.sync(() => {
            const existing = [...this.jobs.values()].find(
                (job) => job.idempotencyKey === input.idempotencyKey
            )
            if (existing) return { job: existing, deduplicated: true }
            const now = new Date().toISOString()
            const job: DeploymentQueueJob = {
                id: randomUUID(),
                type: input.type,
                status: 'queued',
                idempotencyKey: input.idempotencyKey,
                workerId: null,
                lockToken: null,
                payload: input.payload,
                attempts: 0,
                maxAttempts: input.maxAttempts,
                availableAt: input.availableAt ?? now,
                lastHeartbeatAt: null,
                leaseExpiresAt: null,
                connectivityStatus: null,
                startedAt: null,
                completedAt: null,
                lastError: null,
                metadata: input.metadata ?? null,
                createdAt: now,
                updatedAt: now,
            }
            this.jobs.set(job.id, job)
            return { job, deduplicated: false }
        })
    }

    claim(
        input: DeploymentQueueClaimInput
    ): ReturnType<DeploymentQueueRepositoryShape['claim']> {
        return Effect.sync(() => {
            const now = Date.now()
            return [...this.jobs.values()]
                .filter((job) => claimable(job, input.types, now))
                .slice(0, input.limit)
                .map((job) => this.claimOne(job, input, now))
        })
    }

    claimByIdempotencyKey(
        key: string,
        input: DeploymentQueueClaimInput
    ): ReturnType<DeploymentQueueRepositoryShape['claimByIdempotencyKey']> {
        return Effect.sync(() => {
            const now = Date.now()
            const job = [...this.jobs.values()].find(
                (candidate) =>
                    candidate.idempotencyKey === key &&
                    claimable(candidate, input.types, now)
            )
            return job === undefined ? null : this.claimOne(job, input, now)
        })
    }

    heartbeat(
        jobId: string,
        input: DeploymentQueueHeartbeatInput
    ): ReturnType<DeploymentQueueRepositoryShape['heartbeat']> {
        return Effect.sync(() => {
            const job = this.jobs.get(jobId)
            if (!held(job, input.workerId, input.lockToken)) return null
            const now = new Date()
            const updated: DeploymentQueueJob = {
                ...job,
                status: 'running',
                lastHeartbeatAt: now.toISOString(),
                leaseExpiresAt: new Date(
                    now.getTime() + input.extendLeaseSec * 1000
                ).toISOString(),
                connectivityStatus:
                    input.connectivityStatus ?? job.connectivityStatus,
                updatedAt: now.toISOString(),
            }
            this.jobs.set(jobId, updated)
            return updated
        })
    }

    complete(
        jobId: string,
        workerId: string,
        lockToken: string,
        result: Record<string, unknown> | undefined
    ): ReturnType<DeploymentQueueRepositoryShape['complete']> {
        return Effect.sync(() => {
            const job = this.jobs.get(jobId)
            if (!held(job, workerId, lockToken)) return null
            const now = new Date().toISOString()
            const updated: DeploymentQueueJob = {
                ...job,
                status: 'succeeded',
                completedAt: now,
                lockToken: null,
                leaseExpiresAt: null,
                metadata: result
                    ? { ...(job.metadata ?? {}), result }
                    : job.metadata,
                updatedAt: now,
            }
            this.jobs.set(jobId, updated)
            return updated
        })
    }

    fail(
        jobId: string,
        input: DeploymentQueueFailInput
    ): ReturnType<DeploymentQueueRepositoryShape['fail']> {
        return Effect.sync(() => {
            const job = this.jobs.get(jobId)
            if (!held(job, input.workerId, input.lockToken)) return null
            const now = new Date()
            const attempts = job.attempts + 1
            const maxAttempts = input.maxAttempts ?? job.maxAttempts
            if (input.retryable && attempts < maxAttempts) {
                const retry: DeploymentQueueJob = {
                    ...job,
                    status: 'queued',
                    attempts,
                    availableAt:
                        input.retryAt ??
                        new Date(
                            now.getTime() + DEFAULT_RETRY_DELAY_MS
                        ).toISOString(),
                    lastError: input.error,
                    workerId: null,
                    lockToken: null,
                    leaseExpiresAt: null,
                    lastHeartbeatAt: null,
                    updatedAt: now.toISOString(),
                }
                this.jobs.set(jobId, retry)
                return {
                    job: retry,
                    movedToDeadLetter: false,
                    deadLetterJob: null,
                }
            }
            const failed: DeploymentQueueJob = {
                ...job,
                status: 'failed',
                attempts,
                lastError: input.error,
                completedAt: now.toISOString(),
                lockToken: null,
                leaseExpiresAt: null,
                updatedAt: now.toISOString(),
            }
            this.jobs.set(jobId, failed)
            const dead: DeploymentDeadLetterJob = {
                id: randomUUID(),
                originalJobId: failed.id,
                idempotencyKey: failed.idempotencyKey,
                type: failed.type,
                payload: failed.payload,
                reason: input.retryable
                    ? 'max_attempts_exceeded'
                    : 'non_retryable_error',
                attempts: failed.attempts,
                maxAttempts,
                lastError: input.error,
                movedAt: now.toISOString(),
                movedBy: input.workerId,
                replayCount: 0,
                lastReplayAt: null,
                metadata: failed.metadata,
            }
            this.deadLetters.set(dead.id, dead)
            return { job: failed, movedToDeadLetter: true, deadLetterJob: dead }
        })
    }

    cancel(
        jobId: string,
        reason: string
    ): ReturnType<DeploymentQueueRepositoryShape['cancel']> {
        return Effect.sync(() => {
            const job = this.jobs.get(jobId)
            if (
                job === undefined ||
                !['queued', 'claimed', 'running'].includes(job.status)
            )
                return null
            const now = new Date().toISOString()
            const cancelled: DeploymentQueueJob = {
                ...job,
                status: 'cancelled',
                lastError: reason,
                completedAt: now,
                lockToken: null,
                leaseExpiresAt: null,
                updatedAt: now,
            }
            this.jobs.set(jobId, cancelled)
            return cancelled
        })
    }

    releaseApprovalHold(
        deploymentId: string,
        notBefore?: string | null
    ): ReturnType<DeploymentQueueRepositoryShape['releaseApprovalHold']> {
        return Effect.sync(() => {
            const job = [...this.jobs.values()].find(
                (candidate) =>
                    candidate.payload.deploymentId === deploymentId &&
                    candidate.status === 'queued'
            )
            if (job === undefined) return null
            const now = new Date()
            const parsed =
                notBefore === undefined || notBefore === null
                    ? Number.NaN
                    : Date.parse(notBefore)
            const availableAt = new Date(
                Number.isFinite(parsed)
                    ? Math.max(now.getTime(), parsed)
                    : now.getTime()
            )
            const released: DeploymentQueueJob = {
                ...job,
                availableAt: availableAt.toISOString(),
                updatedAt: now.toISOString(),
            }
            this.jobs.set(job.id, released)
            return released
        })
    }

    reapExpiredLeases(
        now: Date = new Date()
    ): ReturnType<DeploymentQueueRepositoryShape['reapExpiredLeases']> {
        return Effect.sync(() => {
            const released: DeploymentQueueJob[] = []
            for (const job of this.jobs.values()) {
                if (
                    (job.status !== 'claimed' && job.status !== 'running') ||
                    job.leaseExpiresAt === null
                )
                    continue
                if (new Date(job.leaseExpiresAt).getTime() > now.getTime())
                    continue
                const requeued: DeploymentQueueJob = {
                    ...job,
                    status: 'queued',
                    workerId: null,
                    lockToken: null,
                    leaseExpiresAt: null,
                    lastHeartbeatAt: null,
                    availableAt: new Date(
                        now.getTime() + REAPED_AVAILABLE_DELAY_MS
                    ).toISOString(),
                    updatedAt: now.toISOString(),
                }
                this.jobs.set(job.id, requeued)
                released.push(requeued)
            }
            return released
        })
    }

    pruneTerminal(
        cutoff: Date,
        limit: number
    ): ReturnType<DeploymentQueueRepositoryShape['pruneTerminal']> {
        return Effect.sync(() => {
            const terminal = (job: DeploymentQueueJob) =>
                job.status === 'succeeded' ||
                job.status === 'failed' ||
                job.status === 'cancelled'
            let removed = 0
            for (const job of this.jobs.values()) {
                if (removed >= limit) break
                if (!terminal(job)) continue
                if (new Date(job.createdAt).getTime() >= cutoff.getTime())
                    continue
                this.jobs.delete(job.id)
                removed += 1
            }
            return removed
        })
    }

    findById(
        jobId: string
    ): ReturnType<DeploymentQueueRepositoryShape['findById']> {
        return Effect.sync(() => this.jobs.get(jobId) ?? null)
    }

    list(
        filters: QueueListFilters
    ): ReturnType<DeploymentQueueRepositoryShape['list']> {
        return Effect.sync(() => {
            const matching = [...this.jobs.values()]
                .filter(
                    (job) =>
                        (filters.type === undefined ||
                            job.type === filters.type) &&
                        (filters.status === undefined ||
                            job.status === filters.status) &&
                        (filters.workerId === undefined ||
                            job.workerId === filters.workerId) &&
                        (filters.deploymentId === undefined ||
                            job.payload.deploymentId ===
                                filters.deploymentId) &&
                        (filters.serviceId === undefined ||
                            job.payload.serviceId === filters.serviceId) &&
                        (filters.projectId === undefined ||
                            job.payload.projectId === filters.projectId)
                )
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            return {
                items: matching.slice(
                    filters.offset,
                    filters.offset + filters.limit
                ),
                total: matching.length,
            }
        })
    }

    hasLiveJobForDeployment(
        deploymentId: string
    ): ReturnType<DeploymentQueueRepositoryShape['hasLiveJobForDeployment']> {
        return Effect.sync(() =>
            [...this.jobs.values()].some(
                (job) =>
                    job.payload.deploymentId === deploymentId &&
                    ['queued', 'claimed', 'running'].includes(job.status)
            )
        )
    }

    liveJobsForDeployment(
        deploymentId: string
    ): ReturnType<DeploymentQueueRepositoryShape['liveJobsForDeployment']> {
        return Effect.sync(() =>
            [...this.jobs.values()].filter(
                (job) =>
                    job.payload.deploymentId === deploymentId &&
                    ['queued', 'claimed', 'running'].includes(job.status)
            )
        )
    }

    queuedJobsForService(
        serviceId: string,
        excludeIdempotencyKey?: string
    ): ReturnType<DeploymentQueueRepositoryShape['queuedJobsForService']> {
        return Effect.sync(() =>
            [...this.jobs.values()].filter(
                (job) =>
                    job.status === 'queued' &&
                    job.payload.serviceId === serviceId &&
                    (excludeIdempotencyKey === undefined ||
                        job.idempotencyKey !== excludeIdempotencyKey)
            )
        )
    }

    listRetryPolicies(): ReturnType<
        DeploymentQueueRepositoryShape['listRetryPolicies']
    > {
        return Effect.promise(() =>
            new DeploymentRetryPolicyService(this.retryPolicyStore).list()
        )
    }

    updateRetryPolicy(
        id: string,
        input: DeploymentRetryPolicyUpdateInput,
        updatedBy: string | null
    ): ReturnType<DeploymentQueueRepositoryShape['updateRetryPolicy']> {
        return Effect.promise(() =>
            new DeploymentRetryPolicyService(this.retryPolicyStore).update(
                id,
                input,
                updatedBy
            )
        )
    }

    countLiveJobsForProject(
        projectId: string,
        excludeIdempotencyKey?: string
    ): ReturnType<DeploymentQueueRepositoryShape['countLiveJobsForProject']> {
        return Effect.sync(() => {
            let queued = 0
            let running = 0
            for (const job of this.jobs.values()) {
                if (job.payload.projectId !== projectId) continue
                if (!['queued', 'claimed', 'running'].includes(job.status))
                    continue
                if (
                    excludeIdempotencyKey !== undefined &&
                    job.idempotencyKey === excludeIdempotencyKey
                )
                    continue
                if (job.status === 'queued') queued += 1
                else running += 1
            }
            return { queued, running, total: queued + running }
        })
    }

    listLiveProjectCounts(): ReturnType<
        DeploymentQueueRepositoryShape['listLiveProjectCounts']
    > {
        return Effect.sync(() => {
            const counts = new Map<
                string,
                {
                    projectId: string
                    serviceId?: string
                    queued: number
                    running: number
                }
            >()
            for (const job of this.jobs.values()) {
                const projectId = job.payload.projectId
                if (projectId === undefined || projectId.length === 0) continue
                if (!['queued', 'claimed', 'running'].includes(job.status))
                    continue
                const entry = counts.get(projectId) ?? {
                    projectId,
                    queued: 0,
                    running: 0,
                }
                const serviceId = job.payload.serviceId
                if (
                    entry.serviceId === undefined &&
                    serviceId !== undefined &&
                    serviceId.length > 0
                )
                    entry.serviceId = serviceId
                if (job.status === 'queued') entry.queued += 1
                else entry.running += 1
                counts.set(projectId, entry)
            }
            return [...counts.values()]
        })
    }

    listDeadLetters(
        input: DeploymentDeadLetterListInput
    ): ReturnType<DeploymentQueueRepositoryShape['listDeadLetters']> {
        return Effect.sync(() => {
            const matching = [...this.deadLetters.values()].filter(
                (item) =>
                    (input.type === undefined || item.type === input.type) &&
                    (input.reason === undefined ||
                        item.reason === input.reason) &&
                    (input.from === undefined || item.movedAt >= input.from) &&
                    (input.to === undefined || item.movedAt <= input.to)
            )
            return {
                items: matching.slice(input.offset, input.offset + input.limit),
                total: matching.length,
            }
        })
    }

    findDeadLetter(
        id: string
    ): ReturnType<DeploymentQueueRepositoryShape['findDeadLetter']> {
        return Effect.sync(() => this.deadLetters.get(id) ?? null)
    }

    replayDeadLetter(
        id: string,
        replay: {
            payload: DeploymentQueueJob['payload']
            availableAt?: string | undefined
            metadata: Record<string, unknown>
        }
    ): ReturnType<DeploymentQueueRepositoryShape['replayDeadLetter']> {
        return Effect.gen({ self: this }, function* () {
            const dead = this.deadLetters.get(id)
            if (dead === undefined) return null
            const { job } = yield* this.enqueue({
                type: dead.type,
                idempotencyKey: `${dead.idempotencyKey}:replay:${String(dead.replayCount + 1)}`,
                payload: replay.payload,
                maxAttempts: dead.maxAttempts,
                ...(replay.availableAt === undefined
                    ? {}
                    : { availableAt: replay.availableAt }),
                metadata: replay.metadata,
            })
            const updated: DeploymentDeadLetterJob = {
                ...dead,
                replayCount: dead.replayCount + 1,
                lastReplayAt: new Date().toISOString(),
            }
            this.deadLetters.set(id, updated)
            return { job, deadLetter: updated }
        })
    }
}
