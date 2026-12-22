/**
 * DeploymentQueueWorker — the TYPED execution engine for the deployment queue (D-6).
 *
 * Replaces the Redis-backed Bull bridge. The queue is fully typed + in-process:
 *
 *   enqueueQueueJob() → DeploymentQueueLifecycle (Zod-typed store)
 *                     → jobQueued Stream
 *                     → THIS worker (claims → executes → completes)
 *
 * The worker reads the typed channels while it runs (`run`, forked by `serviceLifecycle`) and runs the full execution body:
 * claim by idempotency key, heartbeats, storage/execution-plan/runtime-runner hydration, container-image
 * build-with-retry-policy, then `completeQueueJob`/`failQueueJob` — all over the typed `DeploymentQueueJob`
 * Zod shape. No external queue IO.
 *
 * A job's failure is whatever its work refused with (the builder, the queue, a Promise collaborator), so
 * `processQueueJob` fails with `unknown`, as the original error.
 */

import { randomUUID } from 'crypto'

import { eq } from 'drizzle-orm'
import { Cause, Context, Effect, Semaphore, Stream } from 'effect'
import z from 'zod/v4'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    RUNTIME_RUNNER_KINDS,
    runtimeRunnerOptionsSchema,
    servicePatchesSchema,
    type RuntimeRunnerOptions,
    type ServicePatch,
} from '@deployer/contracts-entities'
import { deploymentSourceCheckoutContextSchema } from '@deployer/contracts-entities'
import type {
    DeploymentQueueJob,
    DeploymentRetryPolicy,
} from '@deployer/contracts-entities'
import type {
    EffectHostShape,
    ServiceLifecycleShape,
} from '@deployer/nest-effect'
import { serviceComposeReviews } from '@deployer/schema/global/project/service-compose-review'
import { GitHubService } from '@deployer/shared/core/modules/git/github/services/github.service'
import type { SecretFinding } from '@deployer/shared/core/modules/secrets/scan'
import { beginHeavyWork } from '@deployer/shared/core/utils/heavy-work/heavy-work.registry'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../core/runtime.errors'
import {
    isServiceDraft,
    serviceDraftRefusal,
} from '../../rules/service-draft.guard'
import { BuildServerSelector } from '../../../build-servers/build-server.selector'
import { BuildServerConfigStore } from '../../../build-servers/build-server.store'
import { BitbucketCredentials } from '../../../providers/code/bitbucket/services/bitbucket-credentials.service'
import { GiteaCredentials } from '../../../providers/code/gitea/services/gitea-credentials.service'
import { GithubCredentials } from '../../../providers/code/github/services/github-credentials.service'
import { GitlabCredentials } from '../../../providers/code/gitlab/services/gitlab-credentials.service'
import { RegistryCredentials } from '../../../runners/registry-credentials.service'
import { createBuildOutputLogSink } from '../../builders/build-output/build-output.log'
import { BuilderRegistry } from '../../builders/builder-registry/builder-registry.service'
import {
    BuilderGitPort,
    BuilderStateMachinePort,
    BuildCacheProbePort,
} from '../../builders/builders.ports'
import {
    DeploymentArtifactBuilder,
    type DeploymentArtifactBuilderRequirements,
    type DeploymentArtifactBuilderShape,
} from '../../builders/deployment-artifact-builder/deployment-artifact-builder.service'
import {
    DeploymentRepositoryPort,
    type QueueDeploymentsPort,
} from '../../ports/deployment.ports'
import {
    TERMINAL_DEPLOYMENT_STATUSES,
    type DeploymentRepository,
} from '../../repositories/deployment.repository'
import {
    isEnvironmentReference,
    legacyEnvironmentValues,
} from '../../services/environment-references/environment-references'
import {
    deploymentStorageBindingSchema,
    type DeploymentStorageBinding,
} from '../../storage/base/storage-provider.interface'

import {
    evaluateComposeReviewGate,
    type ComposeReviewGateRow,
} from '../compose-review/compose-review.gate'
import { DeploymentJobConflict } from '../deployment-job-ledger/deployment-job-ledger'
import {
    resolveGlobalConcurrency,
    resolveProjectConcurrencyLimit,
} from '../deployment-queue-concurrency/deployment-queue-concurrency'
import {
    classifyDeploymentFailure,
    deploymentRetryPolicyFor,
    resolveReleaseConcurrency,
    retryDelayMs,
} from '../deployment-queue-policy/deployment-queue-policy'
import { evaluateReleaseRollbackGate } from '../release-rollback/release-rollback.gate'
import { JobRunner } from '../worker/job-runner'

import type { DeploymentQueueLifecycleShape } from '../deployment-queue-lifecycle/deployment-queue-lifecycle.service'
import type { BuilderSelection } from '../../builders/detect/builder-detection'
import type { AppliedServicePatch } from '../../builders/service-patches/service-patches'
import type { DeploymentEventService } from '../../events/deployment-event.service'

type ClaimedJob = {
    readonly id: string
    readonly lockToken: string
    /** The delivered job this claim answers (ids can differ when the queue re-keys). */ readonly deliveredJobId: string
    /** Attempts already spent BEFORE this claim, so the backoff grows with every retry. */
    readonly attempts: number
    /** The job type the claim answers; it selects the retry policy. */
    readonly jobType: DeploymentQueueJob['type']
}

/** A claim lasts 60 s; a heartbeat every 15 s renews it, so a lost worker is reclaimed within a minute. */
const LEASE_SEC = 60
const HEARTBEAT_MS = 15_000

/** DEPLOY-022: the per-service permit key for a job that names no service and no deployment. */
const UNOWNED_SERVICE_KEY = 'unowned-service'

/** The per-project permit key for a job that names no project (one shared lane, like the service one). */
const UNOWNED_PROJECT_KEY = 'unowned-project'

const executionPlanSchema = z.object({
    builder: z
        .enum([
            'dockerfile',
            'docker_compose',
            'nixpacks',
            'buildpack',
            'railpack',
            'static',
            'external',
        ])
        .nullable()
        .optional(),
    // DEPLOY-054: the ONE kind list (`RUNTIME_RUNNER_KINDS`). Spelling it again here silently
    // dropped the whole execution plan — release phase included — for a `swarm` deploy.
    runner: z.enum(RUNTIME_RUNNER_KINDS).nullable().optional(),
    /** The Dockerfile the service named, relative to the repository root. */
    dockerfilePath: z.string().nullable().optional(),
    runtimeRunnerOptions: runtimeRunnerOptionsSchema.nullable().optional(),
    customCommands: z
        .object({
            cli: z
                .object({
                    node: z.boolean().optional(),
                    bun: z.boolean().optional(),
                    npm: z.boolean().optional(),
                    pnpm: z.boolean().optional(),
                    yarn: z.boolean().optional(),
                })
                .optional(),
            buildCommand: z.string().min(1).optional(),
            runCommand: z.string().min(1).optional(),
        })
        .nullable()
        .optional(),
    /**
     * FEAT-046: service file overlays applied to the checkout before detection.
     * Carried with the job so a retry re-applies the sealed bytes; the release
     * manifest keeps only their paths and hashes.
     */
    patches: servicePatchesSchema.nullable().optional(),
    /** DEPLOY-048: build-time vars (`ARG`), never a secret. */
    buildArgs: z.record(z.string(), z.string()).nullable().optional(),
    /** DEPLOY-048: BuildKit secrets, name → value; mounted per RUN, never a build arg. */
    buildSecrets: z.record(z.string(), z.string()).nullable().optional(),
    /** Saved build timeout/CPU/memory metadata carried from the service config. */
    buildResources: z
        .object({
            timeoutSeconds: z
                .number()
                .int()
                .min(60)
                .max(7200)
                .nullable()
                .optional(),
            cpuCores: z.number().positive().nullable().optional(),
            memoryMiB: z.number().int().min(256).nullable().optional(),
        })
        .nullable()
        .optional(),
    /**
     * DEPLOY-054: the release phase resolved from the saved service. The executor runs these in
     * one-shot containers around the rollout; only the command text and a budget travel here.
     */
    lifecycleCommands: z
        .object({
            preDeployCommand: z.string().min(1).nullable().optional(),
            postDeployCommand: z.string().min(1).nullable().optional(),
            timeoutSeconds: z.number().int().positive().nullable().optional(),
            /** Data-safety policies resolved from the saved service. */
            preDeploySnapshot: z.boolean().optional(),
            requirePreDeployMigration: z.boolean().optional(),
        })
        .nullable()
        .optional(),
    healthChecks: z
        .object({
            build: z
                .object({
                    maxRetries: z.number().int().positive().optional(),
                    retryIntervalMs: z.number().int().positive().optional(),
                })
                .optional(),
            deploy: z
                .object({
                    maxRetries: z.number().int().positive().optional(),
                    retryIntervalMs: z.number().int().positive().optional(),
                })
                .optional(),
            runtime: z
                .object({
                    maxRetries: z.number().int().positive().optional(),
                    retryIntervalMs: z.number().int().positive().optional(),
                })
                .optional(),
        })
        .nullable()
        .optional(),
})

type DeploymentExecutionPlan = z.infer<typeof executionPlanSchema>

const runtimeConfigurationContextSchema = z.looseObject({
    environment: z.record(z.string(), z.string()).optional(),
    environmentDomains: z
        .object({
            network: z.record(z.string(), z.string()).optional(),
        })
        .optional(),
})

type PhaseRetryPolicy = {
    maxRetries: number
    retryIntervalMs: number
}

// Keep the queue result metadata honest: no Bull ids anymore — the worker
// tags its executions so the operator sees WHERE the job ran.
const QUEUE_SOURCE = 'typed-worker'

/** The actor every job runs as: an unattended worker, never a user. */
const WORKER_ACTOR = 'deployment-worker'

export type DeploymentQueueWorkerShape = ServiceLifecycleShape & {
    /**
     * Claim + execute ONE typed queue job. A deployment is the heaviest thing this service does (checkout, image
     * build, container rollout), so it is REPORTED while it runs: the image-scan concurrency planner collapses a
     * scan to serial when a deployment is in flight.
     */
    readonly processQueueJob: (
        job: DeploymentQueueJob
    ) => Effect.Effect<void, unknown, DeploymentArtifactBuilder>
    /** Cancels the job's fiber when this worker is executing it; false when it is not. */
    readonly cancelRunningJob: (jobId: string) => Effect.Effect<boolean>
}

/**
 * The worker over its queue, its lifecycle streams and the app-wide host.
 *
 * The collaborators are constructor arguments rather than yields: `run` and `cancelRunningJob` are
 * lifecycle members with an empty requirement channel, and the job runner they build is state that must exist
 * for the worker's lifetime. `processQueueJob` still yields the artifact builder it executes.
 */
export class DeploymentQueueWorkerImpl implements DeploymentQueueWorkerShape {
    private readonly workerId = `typed:${randomUUID()}`
    private readonly failures = new Map<string, unknown>()
    /**
     * How many jobs execute at once (`DEPLOYMENT_WORKER_CONCURRENCY`, default 2: a deployment is the
     * heaviest thing this service does, and more concurrent builds exhaust the host before the queue
     * depth justifies it).
     */
    private readonly slots = Semaphore.makeUnsafe(resolveGlobalConcurrency())
    /**
     * PER-PROJECT safety net. The enqueue gate is the primary enforcement; this semaphore makes sure
     * a process never runs more than the project's cap even when the queue already holds rows that
     * predate the gate (or another process raced it). One permit set per project, created lazily and
     * bounded like `keySlots`.
     */
    private readonly projectSlots = new Map<string, Semaphore.Semaphore>()
    /**
     * EFF-235: one permit per SERVICE. Two deployments of the same service must never run at once
     * (they race the same container name, route and image tag); different services are independent.
     * The map is bounded by the number of deployed services.
     */
    private readonly keySlots = new Map<string, Semaphore.Semaphore>()
    /**
     * Jobs this worker already owns a fiber for (announced, not yet terminal). The sweep re-announces
     * every claimable job every 15 s, so without this a job waiting behind a slow build of the same
     * service would stack one more fiber per sweep.
     */
    private readonly scheduled = new Set<string>()
    private readonly runner: JobRunner<
        DeploymentQueueJob,
        ClaimedJob,
        Record<string, unknown>,
        unknown
    >

    constructor(
        private readonly deployments: Context.Service.Shape<
            typeof QueueDeploymentsPort
        >,
        private readonly lifecycle: Pick<
            DeploymentQueueLifecycleShape,
            'jobQueued' | 'jobCancelled'
        > & {
            readonly resolveRetryPolicy?: (
                jobType: string | undefined
            ) => Effect.Effect<DeploymentRetryPolicy, unknown>
        },
        /** The app-wide Effect context the jobs run in (it holds the artifact builder and what it reads). */
        private readonly host: Pick<EffectHostShape, 'context'>,
        /**
         * The typed deployment event bus. Every build row this worker persists is also published here, so a
         * live viewer sees the builder output as it arrives (the same contract `DeploymentExecutionWorkflow` uses).
         */
        private readonly events: Pick<DeploymentEventService, 'emit'>,
        options: { readonly heartbeatEveryMs?: number } = {}
    ) {
        const workerId = this.workerId
        const failures = this.failures
        this.runner = new JobRunner<
            DeploymentQueueJob,
            ClaimedJob,
            Record<string, unknown>,
            unknown
        >(
            {
                claim: (job) =>
                    deployments
                        .claimQueueJobByIdempotencyKey(job.idempotencyKey, {
                            workerId,
                            limit: 1,
                            leaseDurationSec: LEASE_SEC,
                            types: [job.type],
                        })
                        .pipe(
                            Effect.flatMap((claimed) => {
                                if (!claimed) {
                                    return Effect.as(
                                        Effect.logWarning(
                                            `No queued lifecycle job matched '${job.id}' (${job.idempotencyKey}); skipping duplicate or stale delivery.`
                                        ),
                                        null
                                    )
                                }
                                if (!claimed.lockToken) {
                                    return Effect.fail(
                                        new RuntimeInvalid({
                                            reason: `Claimed queue job '${claimed.id}' is missing a lock token`,
                                        })
                                    )
                                }
                                return Effect.succeed({
                                    id: claimed.id,
                                    lockToken: claimed.lockToken,
                                    deliveredJobId: job.id,
                                    attempts:
                                        typeof claimed.attempts === 'number'
                                            ? claimed.attempts
                                            : 0,
                                    jobType: job.type,
                                })
                            })
                        ),
                heartbeat: (claimed) =>
                    deployments
                        .heartbeatQueueJob(claimed.id, {
                            workerId,
                            lockToken: claimed.lockToken,
                            extendLeaseSec: LEASE_SEC,
                        })
                        .pipe(
                            Effect.map((heartbeat) => heartbeat.acknowledged),
                            Effect.tap((acknowledged) =>
                                acknowledged
                                    ? Effect.void
                                    : Effect.logWarning(
                                          `Heartbeat was not acknowledged for lifecycle job '${claimed.id}'`
                                      )
                            )
                        ),
                complete: (claimed, result) =>
                    deployments
                        .completeQueueJob(claimed.id, {
                            workerId,
                            lockToken: claimed.lockToken,
                            result,
                        })
                        .pipe(
                            Effect.as(true),
                            Effect.catch((error) =>
                                isLostLease(error)
                                    ? Effect.logWarning(
                                          `Completion for queue job '${claimed.id}' was refused: the lease was lost, so no success was recorded`
                                      ).pipe(Effect.as(false))
                                    : Effect.fail(error)
                            )
                        ),
                fail: (claimed, error) =>
                    Effect.suspend(() => {
                        // Kept so `processQueueJob` can fail with the original error, as callers expect.
                        failures.set(claimed.deliveredJobId, error)
                        return Effect.gen({ self: this }, function* () {
                            // DEPLOY-020: the persisted policy decides whether this
                            // failure may ever succeed again, the cap, and the backoff.
                            const policy = yield* this.retryPolicyFor(
                                claimed.jobType
                            )
                            const { code, retryable } =
                                classifyDeploymentFailure(error, policy)
                            const attempt = claimed.attempts + 1
                            return yield* deployments
                                .failQueueJob(claimed.id, {
                                    workerId,
                                    lockToken: claimed.lockToken,
                                    error:
                                        error instanceof Error
                                            ? error.message
                                            : String(error),
                                    retryable,
                                    maxAttempts: policy.maxAttempts,
                                    ...(retryable
                                        ? {
                                              retryAt: new Date(
                                                  Date.now() +
                                                      retryDelayMs(
                                                          policy,
                                                          attempt
                                                      )
                                              ).toISOString(),
                                          }
                                        : {}),
                                })
                                .pipe(
                                    Effect.tap(() =>
                                        code === null || retryable
                                            ? Effect.void
                                            : Effect.logWarning(
                                                  `Queue job '${claimed.id}' failed permanently (${code}); not retrying`
                                              )
                                    )
                                )
                        })
                    }).pipe(
                        Effect.as(true),
                        Effect.catch((cause) =>
                            isLostLease(cause)
                                ? Effect.logWarning(
                                      `Failure write for queue job '${claimed.id}' was refused: the lease was lost, so no attempt was overwritten`
                                  ).pipe(Effect.as(false))
                                : Effect.fail(cause)
                        )
                    ),
            },
            {
                heartbeatEvery: options.heartbeatEveryMs ?? HEARTBEAT_MS,
                // Stop before the lease can lapse: the time of `maxMissedHeartbeats` failed beats stays
                // under `LEASE_SEC`, so no other worker can claim the job while this one is still running.
                maxMissedHeartbeats: Math.max(
                    1,
                    Math.floor(
                        (LEASE_SEC * 1_000) /
                            (options.heartbeatEveryMs ?? HEARTBEAT_MS)
                    ) - 1
                ),
                // The runner reports from inside its fibers; a log line is all a warning needs.
                warn: (message) => {
                    Effect.runFork(Effect.logWarning(message))
                },
            }
        )
    }

    /** The persisted retry policy for a job type, falling back to the built-in default only when unavailable. */
    private retryPolicyFor(
        jobType: string | undefined
    ): Effect.Effect<DeploymentRetryPolicy> {
        const resolve = this.lifecycle.resolveRetryPolicy
        if (typeof resolve !== 'function') {
            return Effect.succeed(deploymentRetryPolicyFor(jobType))
        }
        return resolve
            .call(this.lifecycle, jobType)
            .pipe(
                Effect.catchCause(() =>
                    Effect.succeed(deploymentRetryPolicyFor(jobType))
                )
            )
    }

    /**
     * The per-project permit: the safety net behind the enqueue gate, never the job id. The
     * saved project limit is read through the deployment port; an absent/failed read keeps the
     * env/default fallback. Jobs without a project share one lane.
     */
    private projectSlotFor(
        job: DeploymentQueueJob
    ): Effect.Effect<Semaphore.Semaphore> {
        const key = job.payload.projectId ?? UNOWNED_PROJECT_KEY
        const existing = this.projectSlots.get(key)
        if (existing !== undefined) return Effect.succeed(existing)
        const fallback = resolveProjectConcurrencyLimit(undefined)
        const serviceId = job.payload.serviceId
        const deployments = this.deployments as {
            getProjectConcurrencyLimit?: (
                id: string
            ) => Effect.Effect<number, unknown>
        }
        const limitEffect =
            serviceId === undefined ||
            typeof deployments.getProjectConcurrencyLimit !== 'function'
                ? Effect.succeed(fallback)
                : deployments.getProjectConcurrencyLimit(serviceId).pipe(
                      Effect.map((limit) =>
                          typeof limit === 'number' &&
                          Number.isInteger(limit) &&
                          limit > 0
                              ? limit
                              : fallback
                      ),
                      Effect.catchCause(() => Effect.succeed(fallback))
                  )
        return limitEffect.pipe(
            Effect.map((limit) => {
                const cached = this.projectSlots.get(key)
                if (cached !== undefined) return cached
                const created = Semaphore.makeUnsafe(limit)
                this.projectSlots.set(key, created)
                return created
            })
        )
    }

    /** Same-service permits follow the release policy's concurrency mode. */
    private serviceSlotEffect(
        job: DeploymentQueueJob,
        run: Effect.Effect<void, unknown, DeploymentArtifactBuilder>
    ): Effect.Effect<void, unknown, DeploymentArtifactBuilder> {
        const mode = resolveReleaseConcurrency({
            'releases.concurrency': job.payload.context.releaseConcurrency,
        })
        return mode === 'allow' ? run : this.keySlot(job).withPermits(1)(run)
    }

    /** The per-service permit: the resource a deployment mutates, never the job id. */
    private keySlot(job: DeploymentQueueJob): Semaphore.Semaphore {
        // DEPLOY-022: a job with neither id must not mint a new permit per delivery — that map would grow with
        // the queue. One shared lane for such jobs keeps the map bounded by the number of services.
        const key =
            job.payload.serviceId ??
            job.payload.deploymentId ??
            UNOWNED_SERVICE_KEY
        const existing = this.keySlots.get(key)
        if (existing !== undefined) return existing
        const created = Semaphore.makeUnsafe(1)
        this.keySlots.set(key, created)
        return created
    }

    /**
     * The work behind one delivery, at most once per job id.
     *
     * The permits are taken in ONE order everywhere — project, then service, then the host-wide cap —
     * so two deliveries can never take the same pair in opposite order. Same-service jobs queue
     * behind each other; independent services in one project share that project's permits.
     */
    private scheduleJob(
        job: DeploymentQueueJob
    ): Effect.Effect<void, unknown, DeploymentArtifactBuilder> {
        return Effect.suspend(() => {
            if (this.scheduled.has(job.id)) return Effect.void
            this.scheduled.add(job.id)
            const runJob = this.slots.withPermits(1)(this.processQueueJob(job))
            return this.projectSlotFor(job).pipe(
                Effect.flatMap((projectSlot) =>
                    projectSlot.withPermits(1)(
                        this.serviceSlotEffect(job, runJob)
                    )
                ),
                Effect.ensuring(
                    Effect.sync(() => {
                        this.scheduled.delete(job.id)
                    })
                )
            )
        })
    }

    /**
     * DEPLOY-040: remove the deployment's checkout once the attempt is terminal.
     *
     * Runs as the job fiber ends, so it is after — not during — the container rollout (a compose runner reads
     * the checkout while deploying). It refuses to delete a workspace whose deployment is NOT terminal: a
     * retryable failure re-queues the job, and a lost lease hands it to another worker, so that attempt still
     * owns the directory (and a retry is a NEW deployment id with its own anyway). A cleanup that throws is
     * logged and never turns a deployed or failed attempt into an error.
     */
    private cleanupWorkspace(
        context: Context.Context<unknown>,
        deploymentId: string
    ): Effect.Effect<void> {
        return Effect.gen(function* () {
            const git = Context.getOrUndefined(context, BuilderGitPort)
            const deployments = Context.getOrUndefined(
                context,
                DeploymentRepositoryPort
            )
            if (git === undefined || deployments === undefined) return

            const deployment = yield* Effect.promise(() =>
                deployments.findById(deploymentId)
            ).pipe(Effect.catchCause(() => Effect.succeed(null)))
            if (
                deployment === null ||
                !(TERMINAL_DEPLOYMENT_STATUSES as readonly string[]).includes(
                    deployment.status
                )
            ) {
                return
            }

            yield* git
                .cleanupDeployment(deploymentId)
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Workspace cleanup failed for deployment '${deploymentId}': ${Cause.pretty(cause)}`
                        )
                    )
                )
        })
    }

    /**
     * Re-check the deploy gate at execution time: a service saved as a draft after
     * the job was queued must not build or deploy. Reads the current state through
     * the repository port; a legacy unit double without the method is allowed.
     */
    private assertServiceNotDraft(
        job: DeploymentQueueJob
    ): Effect.Effect<void, unknown, DeploymentRepositoryPort> {
        return Effect.gen(function* () {
            const serviceId = job.payload.serviceId
            if (serviceId === undefined) return
            const deployments = yield* DeploymentRepositoryPort
            const stateOf = (
                deployments as {
                    getServiceDeployState?: (
                        serviceId: string
                    ) => Promise<string | null>
                }
            ).getServiceDeployState
            if (typeof stateOf !== 'function') return
            const state = yield* Effect.promise(() =>
                stateOf.call(deployments, serviceId)
            )
            if (!isServiceDraft(state)) return
            return yield* Effect.fail(serviceDraftRefusal())
        })
    }

    /**
     * The compose review gate, before any checkout or build.
     *
     * The dashboard gate was localStorage-only, so API, CLI, MCP, webhook, retry
     * and cascade deploys bypassed it. This path is the one every queue job takes.
     * A rollback is exempt (it redeploys an image that was already approved); any
     * other compose job needs a reviewed baseline whose configuration hash still
     * matches the service.
     */
    private assertComposeReviewAllowed(
        job: DeploymentQueueJob
    ): Effect.Effect<
        void,
        unknown,
        DeploymentRepositoryPort | RuntimeDb | RuntimeDatabasePort
    > {
        return Effect.gen(function* () {
            const serviceId = job.payload.serviceId
            if (serviceId === undefined) return
            const deployments = yield* DeploymentRepositoryPort
            // `DeploymentRepositoryPort` is the full repository in the app; a unit
            // spec may bind a narrower double. Without the seed there is no
            // configuration to evaluate, so the gate cannot decide and the job
            // continues to its normal validation.
            const seedOf = (
                deployments as {
                    getRuntimeConfigurationSeed?: (
                        serviceId: string
                    ) => Promise<unknown>
                }
            ).getRuntimeConfigurationSeed
            if (typeof seedOf !== 'function') return
            const seed = yield* Effect.promise(
                () =>
                    seedOf.call(deployments, serviceId) as Promise<Awaited<
                        ReturnType<
                            DeploymentRepository['getRuntimeConfigurationSeed']
                        >
                    > | null>
            )
            if (seed === null) return
            // The saved release policy's rollback switch applies to rollback jobs
            // before the compose exemption below: a disabled rollback stays disabled.
            const rollback = evaluateReleaseRollbackGate({
                jobType: job.type,
                settings: seed.settings,
            })
            if (!rollback.allowed) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: rollback.reason })
                )
            }
            // A rollback redeploys an image that was already approved.
            if (job.type === 'rollback') return
            const database = yield* RuntimeDb
            const row = yield* database.use(async (db) => {
                const [found] = await db
                    .select({
                        fingerprint: serviceComposeReviews.fingerprint,
                        reviewedFingerprint:
                            serviceComposeReviews.reviewedFingerprint,
                        serviceConfigHash:
                            serviceComposeReviews.serviceConfigHash,
                        pendingFingerprint:
                            serviceComposeReviews.pendingFingerprint,
                    })
                    .from(serviceComposeReviews)
                    .where(eq(serviceComposeReviews.serviceId, serviceId))
                    .limit(1)
                return (found ?? null) satisfies ComposeReviewGateRow | null
            })
            const decision = evaluateComposeReviewGate({
                jobType: job.type,
                builderId: seed.service.builderId,
                builderConfig: seed.service.builderConfig,
                row,
            })
            if (!decision.allowed) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: decision.reason })
                )
            }
        })
    }

    /** The body of `processQueueJob`, without the heavy-work accounting. */
    private runQueueJob(
        job: DeploymentQueueJob
    ): Effect.Effect<void, unknown, DeploymentArtifactBuilder> {
        return Effect.gen({ self: this }, function* () {
            if (!job.payload.deploymentId) {
                yield* Effect.logWarning(
                    `Queue job '${job.id}' has no deploymentId — skipping`
                )
                return
            }

            const builder = yield* DeploymentArtifactBuilder
            // The builder reads the checkout, the state machine and the strategy registry. All three live in the
            // app-wide context the module provides, so a job reads them there instead of widening this worker's
            // own requirement channel to the builder's collaborators. The repository is here for the build-log
            // sink only (DEPLOY-044).
            const appContext = yield* Effect.promise(() => this.host.context())
            // A draft service must be refused before any build, checkout or compose gate runs.
            yield* this.assertServiceNotDraft(job).pipe(
                Effect.provideContext(appContext)
            )
            // The compose review gate runs before the builder and the checkout: a
            // deployment whose compose plan is not reviewed must fail without side effects.
            yield* this.assertComposeReviewAllowed(job).pipe(
                Effect.provideContext(appContext)
            )
            const buildContext = Context.pick(
                BuilderGitPort,
                BuilderStateMachinePort,
                BuilderRegistry,
                DeploymentRepositoryPort,
                // The artifact builder resolves registry credentials for the
                // build's `registryconfig`; without it in the picked context the
                // job runner's requirement-free signature cannot be satisfied.
                RegistryCredentials,
                // DEPLOY-050: the commit-skip probe is answered by the engine.
                BuildCacheProbePort,
                // FEAT-044: the artifact builder asks the selector where an image
                // build runs; the selector reads the stored config through its store.
                BuildServerSelector,
                BuildServerConfigStore,
                // DEPLOY-028/034: the clone credential is resolved per service, server-side.
                GithubCredentials,
                GitlabCredentials,
                GiteaCredentials,
                BitbucketCredentials,
                // …which reads the global database and the GitHub App registry when it runs.
                GitHubService,
                RuntimeDb,
                RuntimeDatabasePort
            )(appContext)
            const deploymentsRepository = Context.get(
                buildContext,
                DeploymentRepositoryPort
            )
            const deploymentId = job.payload.deploymentId ?? ''
            /**
             * Persists one build row AND publishes it on the typed bus — the row is the record, the event is
             * what a live viewer sees. `DeploymentExecutionWorkflow.appendLog` does the same; a build row
             * written here without the event only appeared in the log panel after a replay, and a quiet
             * build could even trip the client's inactivity watchdog.
             */
            const appendBuildLog = async (
                entry: Parameters<typeof deploymentsRepository.insertLog>[1]
            ) => {
                const log = await deploymentsRepository.insertLog(
                    deploymentId,
                    entry
                )
                this.events.emit('logAppended', { deploymentId }, log)
                return log
            }
            const insertBuildLog = (message: string, lineCount: number) =>
                appendBuildLog({
                    level: 'info',
                    message,
                    phase: 'building',
                    step: 'build_output',
                    stage: 'build',
                    correlationId:
                        job.payload.observability?.correlationId ??
                        deploymentId,
                    metadata: {
                        stream: 'build',
                        lineCount,
                        structured: true,
                    },
                })
            /**
             * Persist the EVIDENCE of a redaction, never the value. `preview` and
             * `fingerprint` are the only forms the scanner emits, so this row is safe to
             * read by anyone who can read the deployment's logs.
             */
            const recordSecretFindings = (
                findings: readonly SecretFinding[],
                source: 'build_output' | 'build_inputs'
            ): Promise<void> => {
                if (findings.length === 0) return Promise.resolve()
                const providers = [
                    ...new Set(findings.map((finding) => finding.provider)),
                ]
                return appendBuildLog({
                    level: 'warn',
                    message: `Secret guard: ${String(findings.length)} credential-shaped value(s) found in ${source === 'build_output' ? 'build output' : 'build inputs'} (${providers.join(', ')}); the values were redacted and never stored.`,
                    phase: 'building',
                    step: 'secret_scan',
                    stage: 'build',
                    correlationId:
                        job.payload.observability?.correlationId ??
                        deploymentId,
                    metadata: {
                        structured: true,
                        source,
                        findings: findings.map((finding) => ({
                            provider: finding.provider,
                            label: finding.label,
                            confidence: finding.confidence,
                            preview: finding.preview,
                            fingerprint: finding.fingerprint,
                        })),
                    },
                }).then(
                    () => undefined,
                    () => undefined
                )
            }
            // DEPLOY-010: the builder the checkout implied, and the evidence for it, land in the
            // deployment log and on the sealed manifest before the build output starts.
            const recordBuilderSelection = (selection: BuilderSelection) =>
                Effect.promise(async () => {
                    await appendBuildLog({
                        level: 'info',
                        message: `Builder '${selection.builder}' selected: ${selection.reason}`,
                        phase: 'building',
                        step: 'builder_selected',
                        stage: 'build',
                        correlationId:
                            job.payload.observability?.correlationId ??
                            deploymentId,
                        metadata: {
                            builder: selection.builder,
                            reason: selection.reason,
                            source: selection.source,
                            structured: true,
                        },
                    })
                    await deploymentsRepository.recordReleaseBuilderSelection(
                        deploymentId,
                        {
                            builder: selection.builder,
                            reason: selection.reason,
                            source: selection.source,
                            recordedAt: new Date().toISOString(),
                        }
                    )
                })
            // FEAT-046: the overlay is part of the release, so the log and the
            // sealed manifest name every applied path. Content is never logged:
            // the manifest stores the path, byte size and SHA-256 only.
            const recordPatchesApplied = (
                applied: readonly AppliedServicePatch[]
            ) =>
                Effect.promise(async () => {
                    if (applied.length === 0) return
                    const paths = applied.map((patch) => patch.path)
                    await appendBuildLog({
                        level: 'info',
                        message: `Applied ${String(applied.length)} service file patch(es): ${paths.join(', ')}`,
                        phase: 'building',
                        step: 'service_patches',
                        stage: 'build',
                        correlationId:
                            job.payload.observability?.correlationId ??
                            deploymentId,
                        metadata: {
                            patchCount: applied.length,
                            paths,
                            structured: true,
                        },
                    })
                    await deploymentsRepository.recordReleasePatches(
                        deploymentId,
                        {
                            applied: [...applied],
                            recordedAt: new Date().toISOString(),
                        }
                    )
                })
            let failure: unknown = undefined
            const outcome = yield* this.runner
                .run(job, () =>
                    executeJob(
                        builder,
                        job,
                        insertBuildLog,
                        recordBuilderSelection,
                        recordPatchesApplied,
                        recordSecretFindings
                    ).pipe(Effect.provideContext(buildContext))
                )
                .pipe(
                    // DEPLOY-040: the attempt is over — the queue holds the terminal write — so the checkout is no
                    // longer needed. Also on interruption: a cancel or a shutdown must not leave it behind.
                    Effect.ensuring(
                        this.cleanupWorkspace(appContext, deploymentId)
                    ),
                    // DEPLOY-022: the map is per-worker state. A cancelled or shut-down attempt never reaches the
                    // lines below, so the entry is dropped here (also on interruption) instead of leaking per job.
                    Effect.ensuring(
                        Effect.sync(() => {
                            failure = this.failures.get(job.id)
                            this.failures.delete(job.id)
                        })
                    )
                )

            if (outcome === 'failed' && failure !== undefined)
                return yield* Effect.fail(failure)
        }).pipe(
            // EFF-235: an unattended job acts as the system, never as whatever the last request left behind.
            Effect.provideService(CurrentActor, Actor.system(WORKER_ACTOR))
        )
    }

    processQueueJob(
        job: DeploymentQueueJob
    ): ReturnType<DeploymentQueueWorkerShape['processQueueJob']> {
        return Effect.acquireUseRelease(
            Effect.sync(() => beginHeavyWork('deploy')),
            () => this.runQueueJob(job),
            (releaseDeploySlot) => Effect.sync(releaseDeploySlot)
        )
    }

    /** Cancels the job's fiber when this worker is executing it; false when it is not. */
    cancelRunningJob(
        jobId: string
    ): ReturnType<DeploymentQueueWorkerShape['cancelRunningJob']> {
        return this.runner.cancel(jobId)
    }

    /**
     * The queue's two readers, forked by `serviceLifecycle` and interrupted on shutdown.
     *
     * ── WHY `flatMap`, NOT `runForEach` ─────────────────────────────────
     * Each delivery gets its own fiber while the semaphore bounds how many actually execute, which is what the
     * per-delivery `runFork` did. A `runForEach` body would read the next delivery only after this job finished,
     * collapsing the worker back to one.
     *
     * Interruption of this fiber reaches the job fibers it owns, so a shutdown interrupts builds and child
     * processes; the lease expiry returns whatever was executing to the pool. No `onModuleDestroy` is needed.
     */
    run(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const context = (yield* Effect.promise(() =>
                this.host.context()
            )) as Context.Context<DeploymentArtifactBuilder>

            yield* Effect.all(
                [
                    // A cancelled job stops the fiber executing it (its build and child processes with it).
                    this.lifecycle.jobCancelled.pipe(
                        Stream.runForEach((job) =>
                            Effect.asVoid(this.cancelRunningJob(job.id))
                        )
                    ),
                    this.lifecycle.jobQueued.pipe(
                        Stream.flatMap(
                            (job) =>
                                Stream.fromEffect(
                                    // `scheduleJob` owns the three permits AND the `scheduled` set: the sweep
                                    // re-announces every claimable job every 15 s, so without that set a job
                                    // waiting behind a slow build of its own service would stack one more
                                    // fiber per sweep, all blocked on the same permit.
                                    this.scheduleJob(job).pipe(
                                        Effect.provide(context),
                                        Effect.provideService(
                                            CurrentActor,
                                            Actor.system(WORKER_ACTOR)
                                        ),
                                        Effect.catchCause((cause) =>
                                            Effect.logError(
                                                `Queue job ${job.id} (${job.type}) processing failed: ${Cause.pretty(cause)}`
                                            )
                                        )
                                    )
                                ),
                            { concurrency: 'unbounded' }
                        ),
                        Stream.runDrain
                    ),
                ],
                { concurrency: 'unbounded', discard: true }
            )
        })
    }
}

export class DeploymentQueueWorker extends Context.Service<
    DeploymentQueueWorker,
    DeploymentQueueWorkerShape
>()('runtime/DeploymentQueueWorker') {
    static readonly live = DeploymentQueueWorkerImpl
}

/** Resolves the container image under the build retry policy, retrying with `retryIntervalMs` between attempts. */
function resolveContainerImageWithPolicy(
    builder: DeploymentArtifactBuilderShape,
    input: {
        deploymentId: string
        serviceId: string
        sourceCheckout: z.infer<
            typeof deploymentSourceCheckoutContextSchema
        > | null
        executionPlan: DeploymentExecutionPlan | null
        fallbackContainerImage: string | null
        /** FEAT-046: overlays carried by the sealed plan. */
        patches: readonly ServicePatch[] | null
        onProgressLine?: ((line: string) => void) | undefined
        /** Credential shapes found in the plan; the caller persists the evidence. */
        onSecretFindings?:
            ((findings: readonly SecretFinding[]) => void) | undefined
        /** DEPLOY-010: records which builder the checkout implied, and why. */
        onBuilderSelected?:
            ((selection: BuilderSelection) => Effect.Effect<void>) | undefined
        /** FEAT-046: records the applied overlays (paths + hashes only). */
        onPatchesApplied?:
            | ((patches: readonly AppliedServicePatch[]) => Effect.Effect<void>)
            | undefined
    },
    policy: PhaseRetryPolicy
): Effect.Effect<
    string | null,
    unknown,
    DeploymentArtifactBuilderRequirements
> {
    const build = Effect.suspend(() =>
        // The signal comes from the fiber: cancelling, the timeout, or losing the lease interrupts it
        // and aborts the build.
        builder.buildContainerizedArtifact({
            deploymentId: input.deploymentId,
            serviceId: input.serviceId,
            builder: input.executionPlan?.builder ?? null,
            dockerfilePath: input.executionPlan?.dockerfilePath ?? null,
            sourceCheckout: input.sourceCheckout,
            fallbackContainerImage: input.fallbackContainerImage,
            customCommands: input.executionPlan?.customCommands ?? null,
            patches: input.patches,
            staticSite:
                input.executionPlan?.runtimeRunnerOptions?.runner === 'static'
                    ? (input.executionPlan.runtimeRunnerOptions.staticSite ??
                      null)
                    : null,
            composeFile:
                input.executionPlan?.runtimeRunnerOptions?.runner ===
                'docker_compose'
                    ? (input.executionPlan.runtimeRunnerOptions.dockerCompose
                          ?.composeFile ?? null)
                    : null,
            composeProfiles:
                input.executionPlan?.runtimeRunnerOptions?.runner ===
                'docker_compose'
                    ? (input.executionPlan.runtimeRunnerOptions.dockerCompose
                          ?.profiles ?? null)
                    : null,
            buildArgs: input.executionPlan?.buildArgs ?? null,
            buildSecrets: input.executionPlan?.buildSecrets ?? null,
            buildResources: input.executionPlan?.buildResources ?? null,
            supplyChain:
                input.executionPlan?.runtimeRunnerOptions?.supplyChain ?? null,
            onProgressLine: input.onProgressLine,
            onSecretFindings: input.onSecretFindings,
            onBuilderSelected: input.onBuilderSelected,
            onPatchesApplied: input.onPatchesApplied,
        })
    )
    const attemptBuild = (
        n: number
    ): Effect.Effect<
        string | null,
        unknown,
        DeploymentArtifactBuilderRequirements
    > =>
        build.pipe(
            Effect.catch((error: unknown) =>
                n >= policy.maxRetries
                    ? Effect.fail(
                          error instanceof Error
                              ? error
                              : new Error(
                                    'Build phase failed after retry policy exhausted'
                                )
                      )
                    : Effect.logWarning(
                          `Build phase attempt ${String(n)}/${String(policy.maxRetries)} failed for deployment '${input.deploymentId}', retrying in ${String(policy.retryIntervalMs)}ms`
                      ).pipe(
                          Effect.andThen(Effect.sleep(policy.retryIntervalMs)),
                          Effect.andThen(attemptBuild(n + 1))
                      )
            )
        )
    return attemptBuild(1)
}

/** The job's work: resolve the container image under the build retry policy and describe what was built. */
function executeJob(
    builder: DeploymentArtifactBuilderShape,
    job: DeploymentQueueJob,
    insertBuildLog: (message: string, lineCount: number) => Promise<unknown>,
    recordBuilderSelection: (
        selection: BuilderSelection
    ) => Effect.Effect<void>,
    recordPatchesApplied: (
        patches: readonly AppliedServicePatch[]
    ) => Effect.Effect<void>,
    recordSecretFindings: (
        findings: readonly SecretFinding[],
        source: 'build_output' | 'build_inputs'
    ) => Promise<void>
): Effect.Effect<
    Record<string, unknown>,
    unknown,
    DeploymentArtifactBuilderRequirements
> {
    return Effect.gen(function* () {
        const deploymentId = job.payload.deploymentId ?? ''
        // C02: a replay restores the sealed release; it must run NO source,
        // checkout or build work. The executor in `completeQueueJob` reads this
        // flag and calls `deployFromManifest({ mode: 'replay' })`. A rollback is
        // the same shape for the same reason (DEPLOY-074).
        const replay = job.payload.context.replay === true
        if (job.type === 'rollback' || replay) {
            const replayOf =
                typeof job.payload.context.replayOf === 'string'
                    ? job.payload.context.replayOf
                    : (job.payload.deploymentId ?? null)
            return {
                queueSource: QUEUE_SOURCE,
                jobType: job.type,
                ...(job.type === 'rollback' ? { rollback: true } : {}),
                ...(replay ? { replay: true, replayOf } : {}),
            }
        }
        const storageBinding = extractStorageBindingFromPayload(job.payload)
        const executionPlan = extractExecutionPlanFromPayload(job.payload)
        const buildHealthPolicy = resolvePhaseRetryPolicy(
            executionPlan?.healthChecks?.build
        )
        const parsedSourceCheckout = extractSourceCheckoutFromPayload(
            job.payload
        )
        const runtimeRunner =
            (typeof executionPlan?.runner === 'string' &&
            executionPlan.runner.trim().length > 0
                ? executionPlan.runner
                : null) ?? extractRuntimeRunnerFromPayload(job.payload)
        const runtimeRunnerOptionsFromPayload =
            executionPlan?.runtimeRunnerOptions ??
            extractRuntimeRunnerOptionsFromPayload(job.payload)
        const runtimeRunnerOptionsFromRuntimeConfiguration =
            extractRuntimeRunnerOptionsFromRuntimeConfiguration(
                job.payload,
                runtimeRunner
            )
        const runtimeRunnerOptions = mergeRuntimeRunnerOptions(
            runtimeRunnerOptionsFromPayload,
            runtimeRunnerOptionsFromRuntimeConfiguration
        )
        // DEPLOY-023: the payload holds references, so a build log can only leak a value from a row
        // written before that change; `legacyEnvironmentValues` collects exactly those.
        const buildLogSecrets = legacyEnvironmentValues(job.payload)
        const buildStartedAt = new Date()
        // DEPLOY-044: the engine's progress lines land in the deployment's logs as
        // they arrive (batched, secrets redacted) instead of only "build failed".
        const buildLogs = createBuildOutputLogSink({
            write: insertBuildLog,
            secrets: buildLogSecrets,
            onSecretFindings: async (report) => {
                await recordSecretFindings(report.findings, 'build_output')
            },
        })
        const containerImage = yield* resolveContainerImageWithPolicy(
            builder,
            {
                deploymentId,
                serviceId: job.payload.serviceId ?? '',
                sourceCheckout: parsedSourceCheckout,
                executionPlan,
                fallbackContainerImage: extractContainerImageFromPayload(
                    job.payload
                ),
                patches: executionPlan?.patches ?? null,
                onProgressLine: buildLogs.push,
                onSecretFindings: (findings) => {
                    void recordSecretFindings(findings, 'build_inputs')
                },
                onBuilderSelected: recordBuilderSelection,
                onPatchesApplied: recordPatchesApplied,
            },
            buildHealthPolicy
        ).pipe(Effect.ensuring(Effect.promise(() => buildLogs.flush())))
        const containerName = extractContainerNameFromPayload(job.payload)
        const buildCompletedAt = new Date()

        return {
            queueSource: QUEUE_SOURCE,
            jobType: job.type,
            runtimeRunner: runtimeRunner ?? 'docker',
            ...(executionPlan?.builder
                ? { buildRunner: executionPlan.builder }
                : {}),
            ...(executionPlan?.customCommands?.runCommand
                ? {
                      customRunCommand: executionPlan.customCommands.runCommand,
                  }
                : {}),
            // DEPLOY-054: the release phase reaches the executor through the job result, exactly
            // like the runner options and the env snapshot it runs against.
            ...(executionPlan?.lifecycleCommands
                ? { lifecycleCommands: executionPlan.lifecycleCommands }
                : {}),
            buildStartedAt: buildStartedAt.toISOString(),
            buildCompletedAt: buildCompletedAt.toISOString(),
            ...(runtimeRunnerOptions ? { runtimeRunnerOptions } : {}),
            ...(executionPlan?.healthChecks?.runtime?.maxRetries
                ? {
                      healthCheckMaxRetries:
                          executionPlan.healthChecks.runtime.maxRetries,
                  }
                : {}),
            ...(executionPlan?.healthChecks?.runtime?.retryIntervalMs
                ? {
                      healthCheckRetryIntervalMs:
                          executionPlan.healthChecks.runtime.retryIntervalMs,
                  }
                : {}),
            ...(executionPlan?.healthChecks?.build?.maxRetries
                ? {
                      buildHealthCheckMaxRetries:
                          executionPlan.healthChecks.build.maxRetries,
                  }
                : {}),
            ...(executionPlan?.healthChecks?.build?.retryIntervalMs
                ? {
                      buildHealthCheckRetryIntervalMs:
                          executionPlan.healthChecks.build.retryIntervalMs,
                  }
                : {}),
            ...(executionPlan?.healthChecks?.deploy?.maxRetries
                ? {
                      deployHealthCheckMaxRetries:
                          executionPlan.healthChecks.deploy.maxRetries,
                  }
                : {}),
            ...(executionPlan?.healthChecks?.deploy?.retryIntervalMs
                ? {
                      deployHealthCheckRetryIntervalMs:
                          executionPlan.healthChecks.deploy.retryIntervalMs,
                  }
                : {}),
            ...(containerImage ? { containerImage } : {}),
            ...(containerName ? { containerName } : {}),
            ...(storageBinding ? { storageBinding } : {}),
        }
    })
}

/**
 * The queue/ledger refused a write because this worker no longer holds the job.
 * `DeploymentJobConflict` is the attempt ledger's typed `stale_job_result`; the
 * older `RuntimeInvalid` message is what the queue's own CAS refusal throws.
 */
export function isLostLease(error: unknown): boolean {
    return (
        error instanceof DeploymentJobConflict ||
        error instanceof RuntimeInvalid ||
        (error instanceof Error && /worker\/lock token/i.test(error.message))
    )
}

function extractSourceCheckoutFromPayload(
    payload: DeploymentQueueJob['payload'] | undefined
) {
    const parsedSourceCheckout =
        deploymentSourceCheckoutContextSchema.safeParse(
            payload?.context.sourceCheckout
        )

    return parsedSourceCheckout.success ? parsedSourceCheckout.data : null
}

/**
 * DEPLOY-020: queue-execution failures are classified by CODE in
 * `deployment-queue-policy` (domain `kind`, `AppError.code`, a system error's `code`), not by a
 * class list — a Nest `BadRequestException` or a node `EAI_AGAIN` is classified correctly, and the
 * policy's own `retryableErrorCodes`/`nonRetryableErrorCodes` win over the built-in table.
 */

function resolvePhaseRetryPolicy(
    phaseConfig:
        | {
              maxRetries?: number
              retryIntervalMs?: number
          }
        | null
        | undefined
): PhaseRetryPolicy {
    const maxRetries =
        typeof phaseConfig?.maxRetries === 'number' &&
        Number.isInteger(phaseConfig.maxRetries) &&
        phaseConfig.maxRetries > 0
            ? phaseConfig.maxRetries
            : 1

    const retryIntervalMs =
        typeof phaseConfig?.retryIntervalMs === 'number' &&
        Number.isInteger(phaseConfig.retryIntervalMs) &&
        phaseConfig.retryIntervalMs > 0
            ? phaseConfig.retryIntervalMs
            : 250

    return {
        maxRetries,
        retryIntervalMs,
    }
}

function extractStorageBindingFromPayload(
    payload: DeploymentQueueJob['payload'] | undefined
): DeploymentStorageBinding | null {
    const storageCandidate = payload?.context.storageBinding
    const parsedStorageBinding =
        deploymentStorageBindingSchema.safeParse(storageCandidate)
    return parsedStorageBinding.success ? parsedStorageBinding.data : null
}

function extractRuntimeRunnerFromPayload(
    payload: DeploymentQueueJob['payload'] | undefined
): string | null {
    const parsedSourceCheckout =
        deploymentSourceCheckoutContextSchema.safeParse(
            payload?.context.sourceCheckout
        )

    if (!parsedSourceCheckout.success) {
        return null
    }

    const runtimeRunner =
        'runtimeRunner' in parsedSourceCheckout.data
            ? parsedSourceCheckout.data.runtimeRunner
            : undefined

    return typeof runtimeRunner === 'string' && runtimeRunner.trim().length > 0
        ? runtimeRunner
        : null
}

function extractRuntimeRunnerOptionsFromPayload(
    payload: DeploymentQueueJob['payload'] | undefined
): RuntimeRunnerOptions | null {
    const parsedSourceCheckout =
        deploymentSourceCheckoutContextSchema.safeParse(
            payload?.context.sourceCheckout
        )

    if (
        !parsedSourceCheckout.success ||
        !('runtimeRunnerOptions' in parsedSourceCheckout.data)
    ) {
        return null
    }

    const parsedOptions = runtimeRunnerOptionsSchema.safeParse(
        parsedSourceCheckout.data.runtimeRunnerOptions
    )

    return parsedOptions.success ? parsedOptions.data : null
}

function mergeRuntimeRunnerOptions(
    primary: RuntimeRunnerOptions | null,
    fallback: RuntimeRunnerOptions | null
): RuntimeRunnerOptions | null {
    if (!primary) {
        return fallback
    }

    if (!fallback) {
        return primary
    }

    // Discriminated union: merging only makes sense when both sides target
    // the SAME runner kind — otherwise the explicit payload options win.
    if (primary.runner !== fallback.runner) {
        return primary
    }

    const runner = primary.runner
    const mergedBase: Record<string, unknown> = {
        ...fallback,
        ...primary,
        runner,
    }

    // Deep-merge the runner-specific nested options when both sides carry one.
    if (fallback.runner === 'dockerfile' && primary.runner === 'dockerfile') {
        const a = fallback.dockerfile
        const b = primary.dockerfile
        if (a || b) {
            mergedBase.dockerfile = { ...(a ?? {}), ...(b ?? {}) }
        }
    } else if (
        fallback.runner === 'docker_compose' &&
        primary.runner === 'docker_compose'
    ) {
        const a = fallback.dockerCompose
        const b = primary.dockerCompose
        if (a || b) {
            mergedBase.dockerCompose = { ...(a ?? {}), ...(b ?? {}) }
        }
    } else if (
        fallback.runner === 'nixpacks' &&
        primary.runner === 'nixpacks'
    ) {
        const a = fallback.nixpacks
        const b = primary.nixpacks
        if (a || b) {
            mergedBase.nixpacks = { ...(a ?? {}), ...(b ?? {}) }
        }
    } else if (
        fallback.runner === 'buildpack' &&
        primary.runner === 'buildpack'
    ) {
        const a = fallback.buildpack
        const b = primary.buildpack
        if (a || b) {
            mergedBase.buildpack = { ...(a ?? {}), ...(b ?? {}) }
        }
    } else if (
        fallback.runner === 'railpack' &&
        primary.runner === 'railpack'
    ) {
        const a = fallback.railpack
        const b = primary.railpack
        if (a || b) {
            mergedBase.railpack = { ...(a ?? {}), ...(b ?? {}) }
        }
    }

    const parsed = runtimeRunnerOptionsSchema.safeParse(mergedBase)
    return parsed.success ? parsed.data : primary
}

function extractRuntimeConfigurationFromPayload(
    payload: DeploymentQueueJob['payload'] | undefined
): z.infer<typeof runtimeConfigurationContextSchema> | null {
    const parsedRuntimeConfiguration =
        runtimeConfigurationContextSchema.safeParse(
            payload?.context.runtimeConfiguration
        )

    return parsedRuntimeConfiguration.success
        ? parsedRuntimeConfiguration.data
        : null
}

function extractRuntimeRunnerOptionsFromRuntimeConfiguration(
    payload: DeploymentQueueJob['payload'] | undefined,
    runtimeRunner: string | null
): RuntimeRunnerOptions | null {
    const runtimeConfiguration = extractRuntimeConfigurationFromPayload(payload)
    if (!runtimeConfiguration) {
        return null
    }

    const networkModeCandidates = [
        runtimeConfiguration.environmentDomains?.network?.DEPLOYER_NETWORK_MODE,
        runtimeConfiguration.environmentDomains?.network
            ?.DEPLOYMENT_NETWORK_MODE,
        runtimeConfiguration.environmentDomains?.network?.NETWORK_MODE,
        runtimeConfiguration.environment?.DEPLOYER_NETWORK_MODE,
        runtimeConfiguration.environment?.DEPLOYMENT_NETWORK_MODE,
        runtimeConfiguration.environment?.NETWORK_MODE,
    ]

    const networkMode = networkModeCandidates.find(
        (candidate): candidate is string =>
            typeof candidate === 'string' &&
            candidate.trim().length > 0 &&
            // A payload written by this version carries `env:<KEY>` references, not values; a
            // reference is not a network mode. The resolved option in the execution plan wins.
            !isEnvironmentReference(candidate)
    )

    if (!networkMode) {
        return null
    }

    // The options union is discriminated on `runner` — hydrate noise under
    // the resolved runner kind (falls back to the platform default).
    const parsedOptions = runtimeRunnerOptionsSchema.safeParse({
        runner: runtimeRunner ?? 'docker',
        networkMode,
    })
    return parsedOptions.success ? parsedOptions.data : null
}

function extractExecutionPlanFromPayload(
    payload: DeploymentQueueJob['payload'] | undefined
): DeploymentExecutionPlan | null {
    const parsedExecutionPlan = executionPlanSchema.safeParse(
        payload?.context.executionPlan
    )
    return parsedExecutionPlan.success ? parsedExecutionPlan.data : null
}

function extractContainerImageFromPayload(
    payload: DeploymentQueueJob['payload'] | undefined
): string | null {
    const parsedSourceCheckout =
        deploymentSourceCheckoutContextSchema.safeParse(
            payload?.context.sourceCheckout
        )

    if (
        !parsedSourceCheckout.success ||
        !('containerImage' in parsedSourceCheckout.data)
    ) {
        return null
    }

    const containerImage = parsedSourceCheckout.data.containerImage
    return typeof containerImage === 'string' &&
        containerImage.trim().length > 0
        ? containerImage
        : null
}

function extractContainerNameFromPayload(
    payload: DeploymentQueueJob['payload'] | undefined
): string | null {
    const parsedSourceCheckout =
        deploymentSourceCheckoutContextSchema.safeParse(
            payload?.context.sourceCheckout
        )

    if (
        !parsedSourceCheckout.success ||
        !('containerName' in parsedSourceCheckout.data)
    ) {
        return null
    }

    const containerName = parsedSourceCheckout.data.containerName
    return typeof containerName === 'string' && containerName.trim().length > 0
        ? containerName
        : null
}
