/**
 * FEAT-051 — the node-wide Docker cleanup sweeper.
 *
 * One run at a time, policy first, history always: the service reads the
 * node-local policy, samples disk usage, decides whether this trigger is
 * allowed to run, writes a `running` history row, plans against a fresh engine
 * snapshot plus the database's keep-set, executes only the plan, and finishes
 * the same row. A failed listing or database read is a recorded error, not a
 * reason to keep deleting with an incomplete keep-set.
 */

import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { DockerEngine, DockerHost } from '@deployer/docker'
import type { DbError } from '@deployer/effect-infra'
import type {
    DockerCleanupDiskUsage,
    DockerCleanupPolicy,
    DockerCleanupRun,
    DockerCleanupScopeCounts,
    DockerCleanupStatus,
    DockerCleanupTrigger,
    DockerCleanupTriggerResult,
} from '@deployer/runtime-contracts/modules/docker/cleanup'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../../core/database/runtime-db'

import { DockerCleanupDisk } from './docker-cleanup.disk'
import {
    DockerCleanupEngine,
    type DockerCleanupEngineShape,
} from './docker-cleanup.engine'
import { DockerCleanupRunsStore } from './docker-cleanup.history'
import {
    emptyCleanupCounts,
    evaluateCleanupTrigger,
    planDockerCleanup,
    plannedCleanupCounts,
    type DockerCleanupPlan,
} from './docker-cleanup.policy'
import { DockerCleanupPolicyStore } from './docker-cleanup.policy.store'
import { DockerCleanupProtectedResources } from './docker-cleanup.protected-resources'

export type DockerCleanupRequirements =
    | DockerCleanupEngine
    | DockerCleanupPolicyStore
    | DockerCleanupRunsStore
    | DockerCleanupProtectedResources
    | DockerCleanupDisk
    | DockerEngine
    | DockerHost
    | RuntimeDb
    | RuntimeDatabasePort

export type DockerCleanupRunOptions = {
    /** Can only force dry-run ON; a stored dry-run is never turned off by a trigger. */
    readonly dryRun?: boolean
    readonly actorId?: string | null
}

export type DockerCleanupShape = {
    readonly getPolicy: () => Effect.Effect<
        DockerCleanupPolicy,
        never,
        DockerCleanupPolicyStore | RuntimeDb | RuntimeDatabasePort
    >
    readonly updatePolicy: (
        policy: DockerCleanupPolicy,
        actorId: string | null
    ) => Effect.Effect<
        DockerCleanupPolicy,
        DbError,
        DockerCleanupPolicyStore | RuntimeDb | RuntimeDatabasePort
    >
    readonly status: () => Effect.Effect<
        DockerCleanupStatus,
        never,
        | DockerCleanupPolicyStore
        | DockerCleanupRunsStore
        | RuntimeDb
        | RuntimeDatabasePort
    >
    readonly run: (
        trigger: DockerCleanupTrigger,
        options?: DockerCleanupRunOptions
    ) => Effect.Effect<
        DockerCleanupTriggerResult,
        never,
        DockerCleanupRequirements
    >
    /** The scheduler's entry point: honours `intervalSeconds` across restarts. */
    readonly runIfDue: () => Effect.Effect<
        DockerCleanupTriggerResult | null,
        never,
        DockerCleanupRequirements
    >
    readonly listRuns: (
        limit: number
    ) => Effect.Effect<
        DockerCleanupRun[],
        never,
        DockerCleanupRunsStore | RuntimeDb | RuntimeDatabasePort
    >
    readonly getRun: (
        id: string
    ) => Effect.Effect<
        DockerCleanupRun | null,
        never,
        DockerCleanupRunsStore | RuntimeDb | RuntimeDatabasePort
    >
}

type ExecutionOutcome = {
    readonly counts: DockerCleanupScopeCounts
    readonly reclaimedBytes: number
    readonly error: string | null
}

const describe = (cause: unknown): string => {
    if (typeof cause === 'object' && cause !== null && 'reason' in cause) {
        const reason = (cause as { reason?: unknown }).reason
        if (typeof reason === 'string' && reason.length > 0) return reason
    }
    if (cause instanceof Error) {
        return cause.message.length > 0 ? cause.message : cause.name
    }
    return String(cause)
}

export class DockerCleanup extends Context.Service<
    DockerCleanup,
    DockerCleanupShape
>()('runtime/DockerCleanup') {
    static readonly live = class DockerCleanupImpl implements DockerCleanupShape {
        /** In-process guard: one sweep per runtime process, whether scheduled or manual. */
        private running = false

        getPolicy(): ReturnType<DockerCleanupShape['getPolicy']> {
            return Effect.gen(function* () {
                const policyStore = yield* DockerCleanupPolicyStore
                return yield* policyStore.get()
            })
        }

        updatePolicy(
            policy: DockerCleanupPolicy,
            actorId: string | null
        ): ReturnType<DockerCleanupShape['updatePolicy']> {
            return Effect.gen(function* () {
                const policyStore = yield* DockerCleanupPolicyStore
                return yield* policyStore.save(policy, actorId)
            })
        }

        status(): ReturnType<DockerCleanupShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const policyStore = yield* DockerCleanupPolicyStore
                const runsStore = yield* DockerCleanupRunsStore
                const [policy, recent] = yield* Effect.all([
                    policyStore.get(),
                    runsStore
                        .listRecent(1)
                        .pipe(Effect.catch(() => Effect.succeed([]))),
                ])
                return {
                    policy,
                    running: this.running,
                    lastRun: recent[0] ?? null,
                }
            })
        }

        listRuns(limit: number): ReturnType<DockerCleanupShape['listRuns']> {
            return Effect.gen(function* () {
                const runsStore = yield* DockerCleanupRunsStore
                return yield* runsStore
                    .listRecent(limit)
                    .pipe(Effect.catch(() => Effect.succeed([])))
            })
        }

        getRun(id: string): ReturnType<DockerCleanupShape['getRun']> {
            return Effect.gen(function* () {
                const runsStore = yield* DockerCleanupRunsStore
                return yield* runsStore
                    .findById(id)
                    .pipe(Effect.catch(() => Effect.succeed(null)))
            })
        }

        runIfDue(): ReturnType<DockerCleanupShape['runIfDue']> {
            return Effect.gen({ self: this }, function* () {
                const policyStore = yield* DockerCleanupPolicyStore
                const policy = yield* policyStore.get()
                if (!policy.enabled) return null

                const runsStore = yield* DockerCleanupRunsStore
                const last = yield* runsStore
                    .latestScheduledStartedAt()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (
                    last !== null &&
                    Date.now() - last.getTime() < policy.intervalSeconds * 1000
                ) {
                    return null
                }

                return yield* this.run('scheduled')
            })
        }

        run(
            trigger: DockerCleanupTrigger,
            options: DockerCleanupRunOptions = {}
        ): ReturnType<DockerCleanupShape['run']> {
            return Effect.gen({ self: this }, function* () {
                const policyStore = yield* DockerCleanupPolicyStore
                const stored = yield* policyStore.get()
                const policy: DockerCleanupPolicy =
                    options.dryRun === true
                        ? { ...stored, dryRun: true }
                        : stored

                if (!policy.enabled) {
                    return {
                        accepted: false,
                        reason: 'policy-disabled',
                        run: null,
                    }
                }

                const runId = randomUUID()
                const acquired = yield* Effect.sync(() => {
                    if (this.running) return false
                    this.running = true
                    return true
                })
                if (!acquired) {
                    return {
                        accepted: false,
                        reason: 'already-running',
                        run: null,
                    }
                }

                return yield* this.executeRun(
                    runId,
                    trigger,
                    policy,
                    options.actorId ?? null
                ).pipe(
                    Effect.ensuring(
                        Effect.sync(() => {
                            this.running = false
                        })
                    )
                )
            })
        }

        private executeRun(
            runId: string,
            trigger: DockerCleanupTrigger,
            policy: DockerCleanupPolicy,
            actorId: string | null
        ): Effect.Effect<
            DockerCleanupTriggerResult,
            never,
            DockerCleanupRequirements
        > {
            return Effect.gen(function* () {
                const diskReader = yield* DockerCleanupDisk
                const runsStore = yield* DockerCleanupRunsStore
                const diskBefore = yield* diskReader.read()
                const decision = evaluateCleanupTrigger({
                    policy,
                    disk: diskBefore,
                    trigger,
                })
                if (!decision.shouldRun) {
                    return {
                        accepted: false,
                        reason: decision.reason,
                        run: null,
                    }
                }

                const startedAt = new Date()
                const initialRun: DockerCleanupRun = {
                    id: runId,
                    trigger,
                    status: 'running',
                    dryRun: policy.dryRun,
                    startedAt: startedAt.toISOString(),
                    finishedAt: null,
                    diskBefore,
                    diskAfter: null,
                    reclaimedBytes: 0,
                    counts: emptyCleanupCounts(),
                    error: null,
                    reason: null,
                }
                const started = yield* runsStore
                    .start(initialRun, actorId)
                    .pipe(
                        Effect.match({
                            onFailure: () => false,
                            onSuccess: () => true,
                        })
                    )
                if (!started) {
                    yield* Effect.logWarning(
                        'Docker cleanup did not run: its history row could not be written'
                    )
                    return {
                        accepted: false,
                        reason: 'history-unavailable',
                        run: null,
                    }
                }

                const outcome = yield* executePlan(policy, startedAt).pipe(
                    Effect.catch((error: unknown) =>
                        Effect.logWarning(
                            `Docker cleanup plan failed: ${describe(error)}`
                        ).pipe(
                            Effect.as({
                                counts: emptyCleanupCounts(),
                                reclaimedBytes: 0,
                                error: describe(error),
                            } satisfies ExecutionOutcome)
                        )
                    )
                )

                const diskAfter = yield* diskReader.read()
                const finished: DockerCleanupRun = {
                    ...initialRun,
                    status: outcome.error === null ? 'completed' : 'error',
                    finishedAt: new Date().toISOString(),
                    diskAfter,
                    reclaimedBytes: Math.max(
                        0,
                        Math.floor(outcome.reclaimedBytes)
                    ),
                    counts: outcome.counts,
                    error: outcome.error,
                }

                yield* runsStore
                    .finish(finished)
                    .pipe(
                        Effect.catch((error: DbError) =>
                            Effect.logWarning(
                                `Docker cleanup finished but its history row could not be updated: ${describe(error)}`
                            )
                        )
                    )

                return { accepted: true, reason: null, run: finished }
            })
        }
    }
}

/** Build, then execute, the plan. Every removal is best-effort and recorded. */
function executePlan(
    policy: DockerCleanupPolicy,
    startedAt: Date
): Effect.Effect<ExecutionOutcome, unknown, DockerCleanupRequirements> {
    return Effect.gen(function* () {
        const engine = yield* DockerCleanupEngine
        const resources = yield* DockerCleanupProtectedResources

        const [containers, images, volumes, networks, protectedResources] =
            yield* Effect.all(
                [
                    engine.listContainers(),
                    engine.listImages(),
                    engine.listVolumes(),
                    engine.listNetworks(),
                    resources.collect(),
                ] as const,
                { concurrency: 1 }
            )

        const plan = planDockerCleanup({
            policy,
            now: startedAt,
            containers,
            images,
            volumes,
            networks,
            protectedResources,
        })

        if (policy.dryRun) {
            return {
                counts: plannedCleanupCounts(plan),
                reclaimedBytes: 0,
                error: null,
            } satisfies ExecutionOutcome
        }

        return yield* applyPlan(engine, plan)
    })
}

function applyPlan(
    engine: DockerCleanupEngineShape,
    plan: DockerCleanupPlan
): Effect.Effect<ExecutionOutcome, never, DockerEngine | DockerHost> {
    return Effect.gen(function* () {
        const counts = plannedCleanupCounts(plan)
        const errors: string[] = []
        let reclaimedBytes = 0

        for (const target of plan.containers) {
            const removed = yield* engine.removeContainer(target.id)
            if (removed) {
                counts.containers.removed += 1
            } else {
                errors.push(`container ${target.name}`)
            }
        }

        for (const target of plan.volumes) {
            const removed = yield* engine.removeVolume(target.name)
            if (removed) {
                counts.volumes.removed += 1
                reclaimedBytes += target.usageBytes ?? 0
            } else {
                errors.push(`volume ${target.name}`)
            }
        }

        for (const target of plan.networks) {
            const removed = yield* engine.removeNetwork(target.name)
            if (removed) {
                counts.networks.removed += 1
            } else {
                errors.push(`network ${target.name}`)
            }
        }

        for (const target of plan.images) {
            let removedAny = false
            let removedAll = true
            for (const reference of target.references) {
                const removed = yield* engine.removeImage(reference)
                if (removed) {
                    removedAny = true
                } else {
                    removedAll = false
                }
            }
            if (removedAny) {
                counts.images.removed += 1
                reclaimedBytes += target.sizeBytes
            }
            if (!removedAll) errors.push(`image ${target.id}`)
        }

        if (plan.builderCache) {
            const bytes = yield* engine.pruneBuilderCache()
            if (bytes === null) {
                errors.push('builder cache')
            } else {
                counts.builderCache.removed = 1
                reclaimedBytes += bytes
            }
        }

        return {
            counts,
            reclaimedBytes,
            error:
                errors.length === 0
                    ? null
                    : `Some cleanup targets were refused: ${errors.join('; ')}`,
        } satisfies ExecutionOutcome
    })
}

/** The disk reading exposed for the status surface and tests without importing the live service. */
export type DockerCleanupDiskReading = DockerCleanupDiskUsage | null
