import { Cause, Context, Effect, Fiber, PubSub, Schedule, Stream } from 'effect'

import type {
    DeploymentDeadLetterJob,
    DeploymentDeadLetterListInput,
    DeploymentDeadLetterListResult,
    DeploymentDeadLetterReplayInput,
    DeploymentDeadLetterReplayResult,
    DeploymentQueueClaimInput,
    DeploymentQueueClaimResult,
    DeploymentQueueEnqueueInput,
    DeploymentQueueEnqueueResult,
    DeploymentQueueFailInput,
    DeploymentQueueHeartbeatInput,
    DeploymentQueueHeartbeatResult,
    DeploymentQueueJob,
    DeploymentQueueTransitionResult,
    DeploymentRetryPolicy,
    DeploymentRetryPolicyUpdateInput,
} from '@deployer/contracts-entities'
import type { DbError } from '@deployer/effect-infra'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    RuntimeConflict,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    maskDeadLetterForRead,
    maskQueueJobForRead,
    referencedQueueJobPayload,
} from '../../services/environment-references/environment-references'

import {
    DeploymentJobConflict,
    type DeploymentJobLedgerShape,
} from '../deployment-job-ledger/deployment-job-ledger'
import {
    LIVE_PROJECT_JOB_TYPES,
    projectConcurrencyConflict,
    resolveGlobalConcurrency,
    resolveProjectConcurrencyLimit,
    type ProjectConcurrencySnapshot,
} from '../deployment-queue-concurrency/deployment-queue-concurrency'
import type { DeploymentRetryPolicyRecord } from '../deployment-queue-policy/deployment-retry-policy.service'
import { resolveDeploymentRetryPolicyFrom } from '../deployment-queue-policy/deployment-queue-policy'
import { InMemoryDeploymentJobLedger } from '../repositories/in-memory-deployment-job-ledger'

import type { DeploymentQueueEventService } from '../deployment-queue-event.service'
import type {
    DeploymentQueueRepositoryShape,
    QueueListFilters,
} from '../repositories/deployment-queue.repository'

type QueueListOutput = {
    items: DeploymentQueueJob[]
    total: number
    hasMore: boolean
}

/** Resolves one project's deployment cap; the caller reads the saved project setting. */
export type DeploymentQueueProjectLimitResolver = (input: {
    readonly projectId: string
    readonly serviceId?: string
}) => Effect.Effect<number>

/**
 * Optional collaborators. The project limit is ABSENT by default: the gate then uses the env var and
 * `DEFAULT_PROJECT_CONCURRENCY`, and a two-argument construction keeps working unchanged.
 */
export type DeploymentQueueLifecycleOptions = {
    readonly projectLimit?: DeploymentQueueProjectLimitResolver
    /**
     * C02: the attempt ledger beside the durable queue. Absent means an in-memory
     * ledger, so a unit construction that does not care about history is
     * unchanged; the app binds the Postgres implementation.
     */
    readonly jobLedger?: DeploymentJobLedgerShape
}

/** Interval between lease reaps and claimable-job announcements. */
const SWEEP_INTERVAL = '15 seconds'
/** How many claimable jobs one sweep announces. */
const SWEEP_BATCH = 100
/**
 * DEPLOY-022: how long a finished job row is kept. The deployment row and its release manifest are the durable
 * history; the queue row is only needed while an operator might inspect/replay it.
 */
const DEFAULT_QUEUE_JOB_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
/** Finished rows removed per sweep, so the delete never holds a long lock. */
const PRUNE_BATCH = 500

function resolveQueueJobRetentionMs(): number {
    const parsed = Number(process.env.DEPLOYMENT_QUEUE_JOB_RETENTION_MS)
    return Number.isFinite(parsed) && parsed > 0
        ? parsed
        : DEFAULT_QUEUE_JOB_RETENTION_MS
}

/**
 * The deployment queue's lifecycle, over the durable `deployment_queue_jobs` table.
 *
 * Every transition is a guarded database write (`DeploymentQueueRepository`): claims use `FOR UPDATE SKIP
 * LOCKED`, and a worker that lost its lease can no longer heartbeat, complete or fail the job. What stays
 * here is what is not storage: the typed events, the best-effort mesh replication, and the
 * `jobQueued` Stream the worker reads. Jobs survive a restart: a sweep at boot and then on a
 * cadence (`run`) returns expired leases to the pool and re-announces every job that is claimable.
 *
 * A method fails with `DbError` when the table refuses, with `RuntimeNotFound` when a dead letter is
 * unknown, an enqueue with `RuntimeConflict` when its project is already at its deployment limit, and
 * a completion that arrives after the lease is gone with `DeploymentJobConflict` (`stale_job_result`).
 */
export type DeploymentQueueLifecycleShape = ServiceLifecycleShape & {
    /**
     * Every newly claimable job, as the typed Zod shape: the single source the worker reads. A
     * deduplicated enqueue does NOT re-emit.
     */
    readonly jobQueued: Stream.Stream<DeploymentQueueJob>
    /** Jobs that were cancelled; the worker reads it to stop the one it is executing. */
    readonly jobCancelled: Stream.Stream<DeploymentQueueJob>
    /** One reap and announce pass. Never fails: a database blip is retried on the next tick. */
    readonly sweep: () => Effect.Effect<void>
    readonly hasLiveJobForDeployment: (
        deploymentId: string
    ) => Effect.Effect<boolean, DbError>
    /**
     * The reusable capacity gate, for a caller that is about to CREATE a deployment row and wants
     * the refusal before it writes anything (the deployment service calls this ahead of the row).
     * Fails with `RuntimeConflict` when the project already holds its limit; `enqueueQueueJob` and
     * the dead-letter replay call the same method, so the rule and its message live in one place.
     * `excludeIdempotencyKey` lets a duplicate of an already-live job pass its own count.
     */
    readonly assertProjectCapacity: (input: {
        projectId: string
        serviceId?: string
        excludeIdempotencyKey?: string
    }) => Effect.Effect<void, DbError | RuntimeConflict>
    /**
     * Announces a job the caller already stored. The rollback path writes the deployment row, its
     * ledger entry and the queue job in one transaction, then calls this instead of a second
     * `enqueueQueueJob`: the announcement is exactly what a successful enqueue does after the insert
     * (publish when due, emit `jobEnqueued`), so there is one announcement path.
     */
    readonly announceStoredJob: (job: DeploymentQueueJob) => Effect.Effect<void>
    /**
     * Stores and announces an enqueue. A user deployment (`deploy`/`rollback`/`retry`) that would
     * push its project past the cap fails with `RuntimeConflict`; a system job (`cleanup`,
     * `reconcile`) and a deduplicated re-enqueue of a live key are always accepted.
     */
    readonly enqueueQueueJob: (
        input: DeploymentQueueEnqueueInput
    ) => Effect.Effect<DeploymentQueueEnqueueResult, DbError | RuntimeConflict>
    /** The persisted retry-policy catalogue (revision tokens included). */
    readonly listRetryPolicies: () => Effect.Effect<
        DeploymentRetryPolicyRecord[],
        DbError
    >
    /** The persisted policy that applies to a job type (falls back to deploy-default). */
    readonly resolveRetryPolicy: (
        jobType: string | undefined
    ) => Effect.Effect<DeploymentRetryPolicy, DbError>
    /** Version-guarded retry-policy write; stale revisions are a typed conflict. */
    readonly updateRetryPolicy: (
        id: string,
        input: DeploymentRetryPolicyUpdateInput,
        updatedBy: string | null
    ) => Effect.Effect<
        DeploymentRetryPolicyRecord,
        DbError | RuntimeNotFound | RuntimeConflict
    >
    /** The live-count snapshot the read surface renders: the process cap and every live project. */
    readonly projectConcurrencySnapshot: () => Effect.Effect<
        ProjectConcurrencySnapshot,
        DbError
    >
    readonly claimQueueJobs: (
        input: DeploymentQueueClaimInput
    ) => Effect.Effect<DeploymentQueueClaimResult, DbError>
    readonly claimQueueJobByIdempotencyKey: (
        idempotencyKey: string,
        input: DeploymentQueueClaimInput
    ) => Effect.Effect<DeploymentQueueJob | null, DbError>
    readonly heartbeatQueueJob: (
        jobId: string,
        input: DeploymentQueueHeartbeatInput
    ) => Effect.Effect<DeploymentQueueHeartbeatResult | null, DbError>
    readonly completeQueueJob: (
        jobId: string,
        workerId: string,
        lockToken: string,
        result: Record<string, unknown> | undefined
    ) => Effect.Effect<
        DeploymentQueueTransitionResult | null,
        DbError | DeploymentJobConflict
    >
    readonly failQueueJob: (
        jobId: string,
        input: DeploymentQueueFailInput
    ) => Effect.Effect<
        {
            transition: DeploymentQueueTransitionResult
            failedJob: DeploymentQueueJob
            movedToDeadLetter: boolean
        } | null,
        DbError
    >
    /** Cancels a job that has not finished. Null when it is unknown or already terminal. */
    readonly cancelQueueJob: (
        jobId: string,
        reason: string
    ) => Effect.Effect<DeploymentQueueJob | null, DbError>
    /**
     * PROJ-089: release a job parked for a production approval and announce it, so the
     * worker claims it now (or at `notBefore` when a scheduled release names a future
     * time). Null when no queued job exists.
     */
    readonly releaseQueueJobHold: (
        deploymentId: string,
        notBefore?: string | null
    ) => Effect.Effect<DeploymentQueueJob | null, DbError>
    /** Cancels every live job of a deployment; the worker stops whichever one is executing. */
    readonly cancelJobsForDeployment: (
        deploymentId: string,
        reason: string
    ) => Effect.Effect<DeploymentQueueJob[], DbError>
    readonly findQueueJobById: (
        jobId: string
    ) => Effect.Effect<DeploymentQueueJob | null, DbError>
    readonly listQueueJobs: (
        input: QueueListFilters
    ) => Effect.Effect<QueueListOutput, DbError>
    readonly listDeadLetterJobs: (
        input: DeploymentDeadLetterListInput
    ) => Effect.Effect<DeploymentDeadLetterListResult, DbError>
    readonly findDeadLetterJobById: (
        deadLetterJobId: string
    ) => Effect.Effect<DeploymentDeadLetterJob | null, DbError>
    /**
     * Replays a dead letter as a fresh job. A `deploy`/`rollback`/`retry` replay is refused with
     * `RuntimeConflict` while its project is at the limit; the dead letter stays untouched.
     */
    readonly replayDeadLetterJob: (
        input: DeploymentDeadLetterReplayInput
    ) => Effect.Effect<
        DeploymentDeadLetterReplayResult,
        DbError | RuntimeNotFound | RuntimeConflict
    >
    /**
     * Returns claims whose lease expired (the worker died without heartbeating) to the claimable pool.
     * `attempts` are untouched: an interrupted execution is not a failure.
     */
    readonly reapExpiredLeases: (now?: Date) => Effect.Effect<number, DbError>
}

/**
 * The lifecycle over its store and event bus; the channels and the retry fibers live in this class.
 *
 * ── WHY A `PubSub` AND NOT A `Subject` ──────────────────────────────────────
 * The worker reads a `Stream` now, and `Stream.fromPubSub` is what a Stream can be built from; a
 * Subject would have to be converted back by the consumer that needs one. The constructor is
 * synchronous, so the two unbounded channels are allocated here — same shape the runtime's event
 * relay uses, and a `PubSub` is a plain value with no scope of its own.
 */
export class DeploymentQueueLifecycleImpl implements DeploymentQueueLifecycleShape {
    private readonly queuedChannel = Effect.runSync(
        PubSub.unbounded<DeploymentQueueJob>()
    )
    private readonly cancelledChannel = Effect.runSync(
        PubSub.unbounded<DeploymentQueueJob>()
    )
    /** One fiber per re-queued job, waiting for the moment it becomes claimable again. */
    private readonly retryFibers = new Map<string, Fiber.Fiber<void>>()
    /** Every claim is recorded here before its job is announced to the worker. */
    private readonly ledger: DeploymentJobLedgerShape

    constructor(
        private readonly queue: DeploymentQueueRepositoryShape,
        private readonly events: Pick<DeploymentQueueEventService, 'emit'>,
        private readonly options: DeploymentQueueLifecycleOptions = {}
    ) {
        this.ledger = options.jobLedger ?? new InMemoryDeploymentJobLedger()
    }

    readonly jobQueued = Stream.fromPubSub(this.queuedChannel)
    readonly jobCancelled = Stream.fromPubSub(this.cancelledChannel)

    private resolvedProjectLimit(
        projectId: string,
        serviceId?: string
    ): Effect.Effect<number> {
        return Effect.suspend(() => {
            const fallback = resolveProjectConcurrencyLimit(undefined)
            const resolveLimit = this.options.projectLimit
            if (resolveLimit === undefined) return Effect.succeed(fallback)
            return resolveLimit({
                projectId,
                ...(serviceId === undefined ? {} : { serviceId }),
            }).pipe(Effect.catchCause(() => Effect.succeed(fallback)))
        })
    }

    private eventFields(job: DeploymentQueueJob) {
        return {
            jobId: job.id,
            workerId: job.workerId,
            jobType: job.type,
            status: job.status,
            deploymentId: job.payload.deploymentId,
            serviceId: job.payload.serviceId,
            projectId: job.payload.projectId,
        }
    }

    /**
     * C02: record the claimed attempt BEFORE the worker is told about the job.
     * A ledger write failure fails the claim, so no unrecorded attempt ever runs;
     * the queue lease expires and the job becomes claimable again. A queue job
     * without a deployment (housekeeping) has no ledger row — the schema makes
     * `deployment_id` mandatory, so that is a named skip, never a silent one.
     */
    private recordClaim(job: DeploymentQueueJob): Effect.Effect<void, DbError> {
        return Effect.suspend(() => {
            const deploymentId = job.payload.deploymentId
            const lockToken = job.lockToken
            if (
                deploymentId === undefined ||
                deploymentId.length === 0 ||
                lockToken === null
            ) {
                return Effect.logWarning(
                    `Queue job '${job.id}' has no deployment id or lock token; its claim was not recorded in the attempt ledger`
                )
            }
            return this.ledger
                .claim({
                    deploymentId,
                    queueJobId: job.id,
                    idempotencyKey: job.idempotencyKey,
                    type: job.type,
                    attempt: job.attempts + 1,
                    maxAttempts: job.maxAttempts,
                    availableAt: job.availableAt,
                    leaseOwner: job.workerId ?? 'unknown-worker',
                    lockToken,
                    ...(job.leaseExpiresAt === null
                        ? {}
                        : { leaseExpiresAt: job.leaseExpiresAt }),
                })
                .pipe(Effect.asVoid)
        })
    }

    /**
     * C02: the queue heartbeat is authoritative; the ledger update only mirrors
     * it, so a ledger failure is logged and never turns a held lease into a
     * failed heartbeat.
     */
    private recordHeartbeat(
        job: DeploymentQueueJob,
        input: DeploymentQueueHeartbeatInput
    ): Effect.Effect<void> {
        return this.ledger
            .heartbeat({
                queueJobId: job.id,
                leaseOwner: input.workerId,
                lockToken: input.lockToken,
                ...(job.lastHeartbeatAt === null
                    ? {}
                    : { heartbeatAt: job.lastHeartbeatAt }),
                leaseExpiresAt: job.leaseExpiresAt,
            })
            .pipe(
                Effect.flatMap((attempt) =>
                    attempt === null
                        ? Effect.logWarning(
                              `Attempt ledger heartbeat found no live row for queue job '${job.id}'`
                          )
                        : Effect.void
                ),
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Attempt ledger heartbeat failed for queue job '${job.id}': ${Cause.pretty(cause)}`
                    )
                )
            )
    }

    private announceClaim(job: DeploymentQueueJob): Effect.Effect<void> {
        return Effect.sync(() => {
            this.events.emit(
                'jobClaimed',
                { queue: 'deployment' },
                {
                    ...this.eventFields(job),
                    claimedCount: 1,
                    job: maskQueueJobForRead(job),
                    timestamp: job.updatedAt,
                }
            )
        })
    }

    private clearRetry(jobId: string): Effect.Effect<void> {
        return Effect.suspend(() => {
            const existing = this.retryFibers.get(jobId)
            this.retryFibers.delete(jobId)
            return existing ? Fiber.interrupt(existing) : Effect.void
        })
    }

    /** Re-announces a re-queued job at the moment it becomes claimable (the sweep covers a restart). */
    private scheduleRetryReEmit(
        retryJob: DeploymentQueueJob
    ): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            yield* this.clearRetry(retryJob.id)
            const delayMs = Math.max(
                0,
                new Date(retryJob.availableAt).getTime() - Date.now()
            )
            const fiber = yield* Effect.sleep(delayMs).pipe(
                Effect.andThen(this.findQueueJobById(retryJob.id)),
                Effect.tap((current) =>
                    Effect.sync(() => {
                        if (
                            current?.status === 'queued' &&
                            current.attempts === retryJob.attempts
                        )
                            PubSub.publishUnsafe(current)(this.queuedChannel)
                    })
                ),
                Effect.ignore,
                Effect.forkDetach
            )
            this.retryFibers.set(retryJob.id, fiber)
            fiber.addObserver(() => {
                if (this.retryFibers.get(retryJob.id) === fiber)
                    this.retryFibers.delete(retryJob.id)
            })
        })
    }

    reapExpiredLeases(
        now: Date = new Date()
    ): ReturnType<DeploymentQueueLifecycleShape['reapExpiredLeases']> {
        return Effect.gen({ self: this }, function* () {
            const released = yield* this.queue.reapExpiredLeases(now)
            for (const job of released) {
                // C02: the queue released the job, so THIS attempt is over. The
                // ledger is scoped by queue job id; the reaped row has already had
                // its lock token cleared, which is why the guard is the lease time.
                yield* this.ledger
                    .expire({
                        queueJobId: job.id,
                        at: now.toISOString(),
                        reason: 'Execution lease expired — worker lost; the attempt is closed',
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Attempt ledger expire failed for queue job '${job.id}': ${Cause.pretty(cause)}`
                            )
                        )
                    )
                this.events.emit(
                    'jobFailed',
                    { queue: 'deployment' },
                    {
                        ...this.eventFields(job),
                        error: 'Execution lease expired — worker lost; job released for re-execution',
                        movedToDeadLetter: false,
                        job: maskQueueJobForRead(job),
                        deadLetterJob: null,
                        timestamp: job.updatedAt,
                    }
                )
                yield* this.scheduleRetryReEmit(job)
            }
            return released.length
        })
    }

    sweep(): ReturnType<DeploymentQueueLifecycleShape['sweep']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.reapExpiredLeases()
            const claimable = yield* this.queue.list({
                status: 'queued',
                limit: SWEEP_BATCH,
                offset: 0,
            })
            const now = Date.now()
            for (const job of claimable.items) {
                if (new Date(job.availableAt).getTime() <= now)
                    PubSub.publishUnsafe(job)(this.queuedChannel)
            }
            // DEPLOY-022: terminal rows are pruned on a cadence. After the announce pass, so a prune failure
            // can only lose its own tick, never a claimable job's announcement.
            yield* this.queue
                .pruneTerminal(
                    new Date(now - resolveQueueJobRetentionMs()),
                    PRUNE_BATCH
                )
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Queue prune failed: ${Cause.pretty(cause)}`
                        )
                    )
                )
        }).pipe(
            Effect.catchCause((cause) =>
                Effect.logWarning(`Queue sweep failed: ${Cause.pretty(cause)}`)
            )
        )
    }

    releaseQueueJobHold(
        deploymentId: string,
        notBefore?: string | null
    ): ReturnType<DeploymentQueueLifecycleShape['releaseQueueJobHold']> {
        return Effect.gen({ self: this }, function* () {
            const job = yield* this.queue.releaseApprovalHold(
                deploymentId,
                notBefore
            )
            if (job === null) return null
            PubSub.publishUnsafe(job)(this.queuedChannel)
            return job
        })
    }

    cancelQueueJob(
        jobId: string,
        reason: string
    ): ReturnType<DeploymentQueueLifecycleShape['cancelQueueJob']> {
        return Effect.gen({ self: this }, function* () {
            const job = yield* this.queue.cancel(jobId, reason)
            if (job === null) return null
            yield* this.clearRetry(job.id)
            // C02: the queue cancel is authoritative; closing the live attempt is
            // bookkeeping, so a ledger blip is logged and the cancellation stands.
            yield* this.ledger
                .cancel({
                    queueJobId: job.id,
                    reason,
                    cancelledAt: job.updatedAt,
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Attempt ledger cancel failed for queue job '${job.id}': ${Cause.pretty(cause)}`
                        )
                    )
                )
            PubSub.publishUnsafe(job)(this.cancelledChannel)
            return job
        })
    }

    // Boot reconcile and the steady-state sweep are the same pass: release abandoned leases, then announce
    // what is claimable (including jobs enqueued before a restart).
    run(): Effect.Effect<void, unknown> {
        return this.sweep().pipe(
            Effect.repeat(Schedule.spaced(SWEEP_INTERVAL)),
            Effect.asVoid
        )
    }

    onModuleDestroy(): Effect.Effect<void, unknown> {
        return Effect.suspend(() => {
            const pending = [...this.retryFibers.values()]
            this.retryFibers.clear()
            return Fiber.interruptAll(pending)
        })
    }

    hasLiveJobForDeployment(
        deploymentId: string
    ): ReturnType<DeploymentQueueLifecycleShape['hasLiveJobForDeployment']> {
        return this.queue.hasLiveJobForDeployment(deploymentId)
    }

    projectConcurrencySnapshot(): ReturnType<
        DeploymentQueueLifecycleShape['projectConcurrencySnapshot']
    > {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.queue.listLiveProjectCounts()
            const perProject = resolveProjectConcurrencyLimit(undefined)
            const projects: ProjectConcurrencySnapshot['projects'] = []
            for (const row of rows) {
                const limit = yield* this.resolvedProjectLimit(
                    row.projectId,
                    row.serviceId
                )
                // The public row is a contract: the service is only an input to the resolver.
                projects.push({
                    projectId: row.projectId,
                    limit,
                    queued: row.queued,
                    running: row.running,
                })
            }
            return {
                globalMax: resolveGlobalConcurrency(),
                perProject,
                projects,
            }
        })
    }

    assertProjectCapacity(input: {
        projectId: string
        serviceId?: string
        excludeIdempotencyKey?: string
    }): ReturnType<DeploymentQueueLifecycleShape['assertProjectCapacity']> {
        return Effect.gen({ self: this }, function* () {
            const limit = yield* this.resolvedProjectLimit(
                input.projectId,
                input.serviceId
            )
            const live = yield* this.queue.countLiveJobsForProject(
                input.projectId,
                input.excludeIdempotencyKey
            )
            if (live.total >= limit) {
                return yield* new RuntimeConflict({
                    reason: projectConcurrencyConflict(
                        input.projectId,
                        limit,
                        live
                    ),
                })
            }
        })
    }

    enqueueQueueJob(
        input: DeploymentQueueEnqueueInput
    ): ReturnType<DeploymentQueueLifecycleShape['enqueueQueueJob']> {
        return Effect.gen({ self: this }, function* () {
            // DEPLOY-023: the payload holds references, never values — this is the seam every
            // enqueue path (trigger, cascade wave, retry, rollback, operator) goes through.
            const stored: DeploymentQueueEnqueueInput = {
                ...input,
                payload: referencedQueueJobPayload(input.payload),
                ...(input.metadata === undefined
                    ? {}
                    : { metadata: referencedQueueJobPayload(input.metadata) }),
            }
            // Per-project cap: a user deployment is refused while its project already holds the
            // limit. The exclusion keeps a duplicate enqueue of the SAME key from counting itself;
            // cleanup/reconcile are housekeeping and never enter this gate.
            const projectId = stored.payload.projectId
            if (
                projectId !== undefined &&
                projectId.length > 0 &&
                LIVE_PROJECT_JOB_TYPES.includes(stored.type)
            ) {
                yield* this.assertProjectCapacity({
                    projectId,
                    ...(stored.payload.serviceId === undefined
                        ? {}
                        : { serviceId: stored.payload.serviceId }),
                    excludeIdempotencyKey: stored.idempotencyKey,
                })
            }
            const { job, deduplicated } = yield* this.queue.enqueue(stored)
            if (deduplicated) return { enqueued: true, deduplicated: true, job }

            // Release policy `concurrency: cancel`: the newest deployment of a
            // service supersedes the queued ones waiting behind it. The new job's
            // own key is excluded, and every cancellation is recorded on the queue
            // and attempt ledger through the one cancel path.
            if (
                stored.payload.context.releaseConcurrency === 'cancel' &&
                stored.payload.serviceId !== undefined
            ) {
                const superseded = yield* this.queue.queuedJobsForService(
                    stored.payload.serviceId,
                    stored.idempotencyKey
                )
                for (const queued of superseded) {
                    yield* this.cancelQueueJob(
                        queued.id,
                        'superseded_by_newer_release'
                    )
                }
            }

            yield* this.announceStoredJob(job)
            return { enqueued: true, deduplicated: false, job }
        })
    }

    listRetryPolicies(): ReturnType<
        DeploymentQueueLifecycleShape['listRetryPolicies']
    > {
        return this.queue.listRetryPolicies()
    }

    resolveRetryPolicy(
        jobType: string | undefined
    ): ReturnType<DeploymentQueueLifecycleShape['resolveRetryPolicy']> {
        return Effect.gen({ self: this }, function* () {
            const records = yield* this.queue.listRetryPolicies()
            return resolveDeploymentRetryPolicyFrom(
                records.map((record) => record.policy),
                jobType
            )
        })
    }

    updateRetryPolicy(
        id: string,
        input: DeploymentRetryPolicyUpdateInput,
        updatedBy: string | null
    ): ReturnType<DeploymentQueueLifecycleShape['updateRetryPolicy']> {
        return Effect.gen({ self: this }, function* () {
            const outcome = yield* this.queue.updateRetryPolicy(
                id,
                input,
                updatedBy
            )
            if (outcome.ok) return outcome.record
            if (outcome.reason === 'not_found') {
                return yield* new RuntimeNotFound({
                    reason: `Deployment retry policy '${id}' was not found`,
                })
            }
            return yield* new RuntimeConflict({
                reason: `The deployment retry policy '${id}' changed since it was read (expected revision ${String(input.expectedRevision)}, stored ${String(outcome.current.revision)}). Reload and edit again.`,
            })
        })
    }

    announceStoredJob(
        job: DeploymentQueueJob
    ): ReturnType<DeploymentQueueLifecycleShape['announceStoredJob']> {
        return Effect.sync(() => {
            // PROJ-089: a job that is not due yet (a parked production approval, or a
            // future `availableAt`) must not be announced as claimable. The sweep
            // announces it when it comes due; an approval publishes it directly.
            if (new Date(job.availableAt).getTime() <= Date.now()) {
                PubSub.publishUnsafe(job)(this.queuedChannel)
            }
            this.events.emit(
                'jobEnqueued',
                { queue: 'deployment' },
                {
                    ...this.eventFields(job),
                    deduplicated: false,
                    job: maskQueueJobForRead(job),
                    timestamp: job.updatedAt,
                }
            )
        })
    }

    claimQueueJobs(
        input: DeploymentQueueClaimInput
    ): ReturnType<DeploymentQueueLifecycleShape['claimQueueJobs']> {
        return Effect.gen({ self: this }, function* () {
            const claimed = yield* this.queue.claim(input)
            // Record the whole batch BEFORE announcing any of it: a ledger failure
            // then leaves every claimed row for the lease reaper, and no worker
            // hears about a job whose attempt was not recorded.
            for (const job of claimed) yield* this.recordClaim(job)
            for (const job of claimed) yield* this.announceClaim(job)
            return { claimed }
        })
    }

    claimQueueJobByIdempotencyKey(
        idempotencyKey: string,
        input: DeploymentQueueClaimInput
    ): ReturnType<
        DeploymentQueueLifecycleShape['claimQueueJobByIdempotencyKey']
    > {
        return Effect.gen({ self: this }, function* () {
            const job = yield* this.queue.claimByIdempotencyKey(
                idempotencyKey,
                input
            )
            if (job !== null) {
                yield* this.recordClaim(job)
                yield* this.announceClaim(job)
            }
            return job
        })
    }

    heartbeatQueueJob(
        jobId: string,
        input: DeploymentQueueHeartbeatInput
    ): ReturnType<DeploymentQueueLifecycleShape['heartbeatQueueJob']> {
        return Effect.gen({ self: this }, function* () {
            const job = yield* this.queue.heartbeat(jobId, input)
            if (job === null) return null

            yield* this.recordHeartbeat(job, input)

            this.events.emit(
                'jobHeartbeat',
                { queue: 'deployment' },
                {
                    ...this.eventFields(job),
                    leaseExpiresAt: job.leaseExpiresAt,
                    timestamp: job.updatedAt,
                }
            )

            return {
                acknowledged: true as const,
                leaseExpiresAt: job.leaseExpiresAt,
                lastHeartbeatAt: job.lastHeartbeatAt,
                observedConnectivityStatus: job.connectivityStatus,
                observedAt: new Date().toISOString(),
            }
        })
    }

    completeQueueJob(
        jobId: string,
        workerId: string,
        lockToken: string,
        result: Record<string, unknown> | undefined
    ): ReturnType<DeploymentQueueLifecycleShape['completeQueueJob']> {
        return Effect.gen({ self: this }, function* () {
            const job = yield* this.queue.complete(
                jobId,
                workerId,
                lockToken,
                result
            )
            // C02: a stale worker is visibly refused. The queue wrote nothing, so
            // the ledger must write nothing either; the attempt belongs to whoever
            // re-claimed the job (or to its terminal transition).
            if (job === null) {
                return yield* new DeploymentJobConflict(
                    `Queue job '${jobId}' is no longer held by worker '${workerId}' (lock token '${lockToken}'); the completion was refused and nothing was written (stale_job_result).`,
                    { queueJobId: jobId, lockToken }
                )
            }

            // The queue row now says succeeded. The attempt row is finalized with
            // the same lock token; if it is already terminal (a cancel or a reap
            // won the race), the ledger refuses with the typed conflict instead of
            // overwriting that terminal state.
            yield* this.ledger.complete({
                queueJobId: job.id,
                lockToken,
                outcome: 'succeeded',
                ...(result === undefined ? {} : { result }),
                completedAt: job.completedAt ?? job.updatedAt,
            })

            this.events.emit(
                'jobCompleted',
                { queue: 'deployment' },
                {
                    ...this.eventFields(job),
                    job: maskQueueJobForRead(job),
                    timestamp: job.updatedAt,
                }
            )
            return { updated: true as const, job }
        })
    }

    failQueueJob(
        jobId: string,
        input: DeploymentQueueFailInput
    ): ReturnType<DeploymentQueueLifecycleShape['failQueueJob']> {
        return Effect.gen({ self: this }, function* () {
            const outcome = yield* this.queue.fail(jobId, input)
            if (outcome === null) return null
            const { job, movedToDeadLetter, deadLetterJob } = outcome

            // C02: a retryable failure still ends THIS attempt. The next claim
            // opens a new ledger row; the queue row is the one that is re-queued.
            // The queue failure is authoritative, so a ledger refusal is logged
            // rather than turning a recorded failure into an error.
            yield* this.ledger
                .fail({
                    queueJobId: job.id,
                    lockToken: input.lockToken,
                    error: input.error,
                    outcome: movedToDeadLetter
                        ? 'dead_lettered'
                        : 'retry_scheduled',
                    completedAt: job.completedAt ?? job.updatedAt,
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Attempt ledger failure write refused for queue job '${job.id}': ${Cause.pretty(cause)}`
                        )
                    )
                )

            this.events.emit(
                'jobFailed',
                { queue: 'deployment' },
                {
                    ...this.eventFields(job),
                    error: input.error,
                    movedToDeadLetter,
                    job: maskQueueJobForRead(job),
                    deadLetterJob:
                        deadLetterJob === null
                            ? null
                            : maskDeadLetterForRead(deadLetterJob),
                    timestamp: job.updatedAt,
                }
            )
            if (!movedToDeadLetter) yield* this.scheduleRetryReEmit(job)

            return {
                transition: { updated: true as const, job },
                failedJob: job,
                movedToDeadLetter,
            }
        })
    }

    cancelJobsForDeployment(
        deploymentId: string,
        reason: string
    ): ReturnType<DeploymentQueueLifecycleShape['cancelJobsForDeployment']> {
        return Effect.gen({ self: this }, function* () {
            const live = yield* this.queue.liveJobsForDeployment(deploymentId)
            const cancelled: DeploymentQueueJob[] = []
            for (const job of live) {
                const result = yield* this.cancelQueueJob(job.id, reason)
                if (result !== null) cancelled.push(result)
            }
            // C02: cover an attempt whose queue row was already terminal/pruned;
            // the per-job cancels above already closed the normal case.
            yield* this.ledger
                .cancel({ deploymentId, reason })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Attempt ledger deployment cancel failed for '${deploymentId}': ${Cause.pretty(cause)}`
                        )
                    )
                )
            return cancelled
        })
    }

    findQueueJobById(
        jobId: string
    ): ReturnType<DeploymentQueueLifecycleShape['findQueueJobById']> {
        return this.queue.findById(jobId)
    }

    listQueueJobs(
        input: QueueListFilters
    ): ReturnType<DeploymentQueueLifecycleShape['listQueueJobs']> {
        return Effect.map(this.queue.list(input), (page) => ({
            items: page.items,
            total: page.total,
            hasMore: input.offset + page.items.length < page.total,
        }))
    }

    listDeadLetterJobs(
        input: DeploymentDeadLetterListInput
    ): ReturnType<DeploymentQueueLifecycleShape['listDeadLetterJobs']> {
        return Effect.map(this.queue.listDeadLetters(input), (page) => ({
            items: page.items,
            total: page.total,
            hasMore: input.offset + page.items.length < page.total,
        }))
    }

    findDeadLetterJobById(
        deadLetterJobId: string
    ): ReturnType<DeploymentQueueLifecycleShape['findDeadLetterJobById']> {
        return this.queue.findDeadLetter(deadLetterJobId)
    }

    replayDeadLetterJob(
        input: DeploymentDeadLetterReplayInput
    ): ReturnType<DeploymentQueueLifecycleShape['replayDeadLetterJob']> {
        return Effect.gen({ self: this }, function* () {
            const item = yield* this.queue.findDeadLetter(input.deadLetterJobId)
            if (item === null) {
                return yield* new RuntimeNotFound({
                    reason: `Dead-letter job '${input.deadLetterJobId}' not found`,
                })
            }

            // The replay is a NEW live deployment job. Gate it on the dead letter's own project and
            // type BEFORE the repository writes: a refusal must leave the dead letter untouched.
            const projectId = item.payload.projectId
            if (
                projectId !== undefined &&
                projectId.length > 0 &&
                LIVE_PROJECT_JOB_TYPES.includes(item.type)
            ) {
                yield* this.assertProjectCapacity({
                    projectId,
                    ...(item.payload.serviceId === undefined
                        ? {}
                        : { serviceId: item.payload.serviceId }),
                })
            }

            const payload = referencedQueueJobPayload(
                input.replayMode === 'patched_payload'
                    ? { ...item.payload, ...(input.payloadPatch ?? {}) }
                    : item.payload
            )
            const replayed = yield* this.queue.replayDeadLetter(item.id, {
                payload,
                availableAt: input.scheduledAt,
                metadata: {
                    deadLetterJobId: item.id,
                    replayMode: input.replayMode,
                    reason: input.reason,
                    requestedBy: input.requestedBy,
                },
            })
            if (replayed === null) {
                return yield* new RuntimeNotFound({
                    reason: `Dead-letter job '${input.deadLetterJobId}' not found`,
                })
            }

            PubSub.publishUnsafe(replayed.job)(this.queuedChannel)
            this.events.emit(
                'deadLetterReplayed',
                { queue: 'deployment' },
                {
                    queue: 'deployment',
                    deadLetterJobId: item.id,
                    replayJobId: replayed.job.id,
                    replayCount: replayed.deadLetter.replayCount,
                    timestamp:
                        replayed.deadLetter.lastReplayAt ??
                        new Date().toISOString(),
                }
            )

            return {
                replayed: true as const,
                deadLetterJobId: item.id,
                replayJobId: replayed.job.id,
                replayCount: replayed.deadLetter.replayCount,
                message: 'Dead-letter job replayed successfully',
            }
        })
    }
}

export class DeploymentQueueLifecycle extends Context.Service<
    DeploymentQueueLifecycle,
    DeploymentQueueLifecycleShape
>()('runtime/DeploymentQueueLifecycle') {
    static readonly live = DeploymentQueueLifecycleImpl
}
