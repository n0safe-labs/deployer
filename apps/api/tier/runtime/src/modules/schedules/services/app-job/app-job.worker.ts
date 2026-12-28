import { Cause, Context, Duration, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import { SwarmCluster } from '@deployer/swarm'

import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../../../runners/registry-credentials.service'
import { RunnerEnvPort } from '../../../runners/runners.ports'
import {
    AppJobRepository,
    type AppJob,
    type AppJobRepositoryRequirements,
    type AppJobRepositoryShape,
} from '../../repositories/app-job.repository'
import {
    ServiceScheduleRepository,
    type ServiceScheduleRepositoryRequirements,
} from '../../repositories/service-schedule.repository'
import { ScheduleDeploymentPort } from '../../schedule.ports'
import { ScheduleExecutor } from '../schedule-executor/schedule-executor.service'
import { ServiceScheduleRunner } from '../service-schedule-runner/service-schedule-runner.service'

/** How often the worker sweeps queued rows and expired TTLs. */
export const APP_JOB_SWEEP_INTERVAL_MS = 5_000
/** Most queued jobs one sweep forks; claimed atomically so duplicates are harmless. */
export const APP_JOB_SWEEP_BATCH = 10
const MAX_ERROR_CHARS = 500

type AppJobRunRequirements =
    | AppJobRepository
    | AppJobRepositoryRequirements
    | ServiceScheduleRunner
    | ServiceScheduleRepository
    | ServiceScheduleRepositoryRequirements
    | ScheduleDeploymentPort
    | RuntimeConfigurationAccessorService
    | RunnerEnvPort
    | DockerEngine
    | SwarmCluster
    | RegistryCredentials
    | RegistryCredentialsRequirements
    | ScheduleExecutor

export type AppJobsWorkerShape = {
    /**
     * Claim one queued job (atomic) and execute it in a fresh one-shot container.
     * Never fails: every outcome settles the row as succeeded/failed/expired.
     */
    readonly runJob: (
        id: string
    ) => Effect.Effect<void, never, AppJobRunRequirements>
    /** Expire overdue queued/running rows, then fork a bounded batch of queued jobs. */
    readonly sweep: () => Effect.Effect<
        void,
        never,
        AppJobRunRequirements | EffectHost
    >
    /**
     * Claim and await one bounded batch of due app jobs in this fiber (no host forks).
     * Used by the queue-scheduled `runtime.app-jobs.sweep` job and one-shot runner.
     */
    readonly drainDue: (
        limit?: number
    ) => Effect.Effect<number, never, AppJobRunRequirements>
    /** Periodic boot-recovery loop; runs one sweep immediately, then every 5s. */
    readonly run: () => Effect.Effect<
        never,
        never,
        AppJobRunRequirements | EffectHost
    >
}

/**
 * Redact credentials and bound a job error sentence before it reaches the durable
 * row/wire. Captured container output is never recorded, only this safe sentence.
 */
export function redactJobError(message: string): string {
    const masked = message
        .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
        .replace(
            // eslint-disable-next-line no-control-regex -- control characters end a credential value instead of being swallowed with the tail
            /((?:token|secret|password|authorization)["']?\s*[:=]\s*["']?)[^\s\u0000-\u001f\u007f]+/gi,
            '$1[REDACTED]'
        )
    let redacted = ''
    for (const char of masked) {
        const code = char.charCodeAt(0)
        if (
            code <= 8 ||
            code === 11 ||
            code === 12 ||
            (code >= 14 && code <= 31) ||
            code === 127
        ) {
            continue
        }
        redacted += char
    }
    return redacted.length <= MAX_ERROR_CHARS
        ? redacted
        : `${redacted.slice(0, MAX_ERROR_CHARS - 3)}...`
}

function messageOf(cause: Cause.Cause<unknown>): string {
    const squashed = Cause.squash(cause)
    return squashed instanceof Error ? squashed.message : String(squashed)
}

export class AppJobsWorker extends Context.Service<
    AppJobsWorker,
    AppJobsWorkerShape
>()('runtime/AppJobsWorker') {
    static readonly live = class AppJobsWorkerImpl implements AppJobsWorkerShape {
        private finishFailure(
            repository: AppJobRepositoryShape,
            row: AppJob,
            error: string
        ): Effect.Effect<void, never, AppJobRepositoryRequirements> {
            return repository
                .finish(row.id, {
                    status: 'failed',
                    result: {
                        exitCode: null,
                        containerId: null,
                        durationMs: 0,
                    },
                    error: redactJobError(error),
                    finishedAt: new Date(),
                })
                .pipe(Effect.asVoid, Effect.ignore)
        }

        private executeClaimed(
            row: AppJob
        ): Effect.Effect<void, never, AppJobRunRequirements> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AppJobRepository
                const runner = yield* ServiceScheduleRunner
                const plan = yield* runner.planOneShot(
                    {
                        jobId: row.id,
                        serviceId: row.serviceId,
                        name: `app-job-${row.id.slice(0, 8)}`,
                        command: row.command,
                        timeoutSeconds: row.timeoutSeconds,
                        ttlSeconds: row.ttlSeconds,
                        retries: 0,
                        retryBackoffSeconds: 0,
                    },
                    row.id
                )
                if (!plan.ok) {
                    yield* this.finishFailure(repository, row, plan.reason)
                    return
                }
                const executor = yield* ScheduleExecutor
                const result = yield* executor.execute(plan.plan)
                const succeeded = result.exitCode === 0
                const error = succeeded
                    ? null
                    : result.timedOut
                      ? `App job exceeded its timeout (${String(row.timeoutSeconds)}s) and was stopped`
                      : `App job exited with code ${String(result.exitCode ?? -1)}`
                yield* repository
                    .finish(row.id, {
                        status: succeeded ? 'succeeded' : 'failed',
                        result: {
                            exitCode: result.exitCode,
                            containerId: result.containerId,
                            durationMs: result.durationMs,
                        },
                        error,
                        finishedAt: new Date(),
                    })
                    .pipe(Effect.asVoid, Effect.ignore)
            })
        }

        runJob(id: string): ReturnType<AppJobsWorkerShape['runJob']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AppJobRepository
                const claimed = yield* repository
                    .claim(id, new Date())
                    .pipe(Effect.orElseSucceed(() => null))
                if (claimed === null) return
                yield* this.executeClaimed(claimed).pipe(
                    Effect.catchCause((cause) =>
                        Effect.gen({ self: this }, function* () {
                            const repo = yield* AppJobRepository
                            yield* this.finishFailure(
                                repo,
                                claimed,
                                messageOf(cause)
                            )
                        })
                    )
                )
            })
        }

        drainDue(
            limit: number = APP_JOB_SWEEP_BATCH
        ): ReturnType<AppJobsWorkerShape['drainDue']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AppJobRepository
                const now = new Date()
                yield* repository.expireOverdue(now).pipe(Effect.ignore)
                const queued = yield* repository
                    .listQueuedIds(now, Math.max(1, Math.trunc(limit)))
                    .pipe(Effect.orElseSucceed(() => []))
                let processed = 0
                for (const id of queued) {
                    yield* this.runJob(id)
                    processed += 1
                }
                return processed
            })
        }

        sweep(): ReturnType<AppJobsWorkerShape['sweep']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AppJobRepository
                const host = yield* EffectHost
                const now = new Date()
                yield* repository.expireOverdue(now).pipe(Effect.ignore)
                const queued = yield* repository
                    .listQueuedIds(now, APP_JOB_SWEEP_BATCH)
                    .pipe(Effect.orElseSucceed(() => []))
                for (const id of queued) {
                    host.fork(`runtime/app-job/${id}`, this.runJob(id))
                }
            })
        }

        run(): ReturnType<AppJobsWorkerShape['run']> {
            return Effect.gen({ self: this }, function* () {
                return yield* Effect.forever(
                    Effect.gen({ self: this }, function* () {
                        yield* this.sweep().pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `App job sweep failed: ${messageOf(cause)}`
                                )
                            )
                        )
                        yield* Effect.sleep(
                            Duration.millis(APP_JOB_SWEEP_INTERVAL_MS)
                        )
                    })
                )
            })
        }
    }
}

export const APP_JOBS_LOOP = Symbol('runtime:app-jobs-loop')

/** Forks the worker loop with the module and stops it with the application. */
export function startAppJobsWorker(host: EffectHostShape) {
    const stop = host.fork(
        'runtime/app-jobs-worker',
        Effect.gen(function* () {
            const worker = yield* AppJobsWorker
            yield* worker.run()
        })
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
