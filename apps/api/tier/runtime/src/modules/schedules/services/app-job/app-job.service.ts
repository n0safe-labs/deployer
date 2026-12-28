import { Context, Effect } from 'effect'

import type { RuntimeWorkloadAppJob } from '@deployer/runtime-contracts'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    AppJobRepository,
    type AppJob,
    type AppJobRepositoryRequirements,
} from '../../repositories/app-job.repository'

/** Serialized payload cap (JSON UTF-8 bytes). */
export const MAX_APP_JOB_PAYLOAD_BYTES = 16 * 1024
/** Active (queued + running) jobs allowed per service. */
export const MAX_ACTIVE_APP_JOBS_PER_SERVICE = 100
export const DEFAULT_APP_JOB_TIMEOUT_SECONDS = 60
/** Grace after the per-attempt timeout before an unfinished row expires. */
export const APP_JOB_TTL_GRACE_SECONDS = 60
export const MAX_APP_JOB_TIMEOUT_SECONDS = 3600
export const MAX_APP_JOB_COMMAND_CHARS = 1024
export const MAX_APP_JOB_IDEMPOTENCY_KEY_CHARS = 200

export type AppJobEnqueueInput = {
    readonly command: string
    readonly payload?: Record<string, unknown>
    readonly idempotencyKey?: string
    readonly timeoutSeconds?: number
}

/** Wire view: dates as ISO strings; never carries env/secrets or captured logs. */
export type AppJobView = RuntimeWorkloadAppJob

export function toAppJobView(job: AppJob): AppJobView {
    return {
        id: job.id,
        serviceId: job.serviceId,
        deploymentId: job.deploymentId,
        status: job.status,
        command: job.command,
        result: (job.result ?? null) as RuntimeWorkloadAppJob['result'],
        error: job.error,
        attempt: job.attempt,
        maxAttempts: job.maxAttempts,
        timeoutSeconds: job.timeoutSeconds,
        ttlSeconds: job.ttlSeconds,
        createdAt: job.createdAt.toISOString(),
        startedAt: job.startedAt?.toISOString() ?? null,
        finishedAt: job.finishedAt?.toISOString() ?? null,
        expiresAt: job.expiresAt.toISOString(),
    }
}

type NormalizedAppJobInput = {
    readonly command: string
    readonly payload: Record<string, unknown>
    readonly idempotencyKey: string | null
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
}

export type AppJobsServiceShape = {
    readonly enqueueForWorkload: (input: {
        readonly serviceId: string
        readonly projectId: string | null
        readonly deploymentId: string | null
        readonly body: AppJobEnqueueInput
    }) => Effect.Effect<
        AppJobView,
        unknown,
        AppJobRepository | AppJobRepositoryRequirements
    >
    readonly getForWorkload: (input: {
        readonly serviceId: string
        readonly id: string
    }) => Effect.Effect<
        AppJobView,
        unknown,
        AppJobRepository | AppJobRepositoryRequirements
    >
}

export class AppJobsService extends Context.Service<
    AppJobsService,
    AppJobsServiceShape
>()('runtime/AppJobsService') {
    static readonly live = class AppJobsServiceImpl implements AppJobsServiceShape {
        private normalize(input: AppJobEnqueueInput): NormalizedAppJobInput {
            const command = input.command.trim()
            if (
                command.length === 0 ||
                command.length > MAX_APP_JOB_COMMAND_CHARS
            ) {
                throw new RuntimeInvalid({
                    reason: `App job command must be between 1 and ${String(MAX_APP_JOB_COMMAND_CHARS)} characters`,
                })
            }
            const payload: unknown = input.payload ?? {}
            if (
                typeof payload !== 'object' ||
                payload === null ||
                Array.isArray(payload)
            ) {
                throw new RuntimeInvalid({
                    reason: 'App job payload must be a JSON object',
                })
            }
            const payloadBytes = Buffer.byteLength(
                JSON.stringify(payload),
                'utf8'
            )
            if (payloadBytes > MAX_APP_JOB_PAYLOAD_BYTES) {
                throw new RuntimeInvalid({
                    reason: `App job payload must be at most ${String(MAX_APP_JOB_PAYLOAD_BYTES)} bytes of JSON`,
                })
            }
            const key = input.idempotencyKey?.trim()
            if (
                key !== undefined &&
                (key.length === 0 ||
                    key.length > MAX_APP_JOB_IDEMPOTENCY_KEY_CHARS)
            ) {
                throw new RuntimeInvalid({
                    reason: `App job idempotencyKey must be between 1 and ${String(MAX_APP_JOB_IDEMPOTENCY_KEY_CHARS)} characters`,
                })
            }
            const timeoutSeconds =
                input.timeoutSeconds ?? DEFAULT_APP_JOB_TIMEOUT_SECONDS
            if (
                !Number.isInteger(timeoutSeconds) ||
                timeoutSeconds < 1 ||
                timeoutSeconds > MAX_APP_JOB_TIMEOUT_SECONDS
            ) {
                throw new RuntimeInvalid({
                    reason: `App job timeoutSeconds must be an integer between 1 and ${String(MAX_APP_JOB_TIMEOUT_SECONDS)}`,
                })
            }
            return {
                command,
                payload: input.payload ?? {},
                idempotencyKey: key ?? null,
                timeoutSeconds,
                ttlSeconds: timeoutSeconds + APP_JOB_TTL_GRACE_SECONDS,
            }
        }

        enqueueForWorkload(
            input: Parameters<AppJobsServiceShape['enqueueForWorkload']>[0]
        ): ReturnType<AppJobsServiceShape['enqueueForWorkload']> {
            return Effect.gen({ self: this }, function* () {
                const normalized = yield* Effect.try({
                    try: () => this.normalize(input.body),
                    catch: (error) => error,
                })
                const repository = yield* AppJobRepository
                const now = new Date()
                // TTL reaper runs on demand so an expired active row never counts
                // against the quota or blocks an idempotent retry.
                yield* repository.expireOverdue(now).pipe(Effect.ignore)

                if (normalized.idempotencyKey !== null) {
                    const existing = yield* repository
                        .findByIdempotencyKey(
                            input.serviceId,
                            normalized.idempotencyKey
                        )
                        .pipe(Effect.orDie)
                    if (existing !== null) {
                        return toAppJobView(existing)
                    }
                }

                const active = yield* repository
                    .countActive(input.serviceId)
                    .pipe(Effect.orDie)
                if (active >= MAX_ACTIVE_APP_JOBS_PER_SERVICE) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `App job quota exceeded: at most ${String(MAX_ACTIVE_APP_JOBS_PER_SERVICE)} active jobs per service`,
                        })
                    )
                }

                const enqueued = yield* repository
                    .enqueue({
                        serviceId: input.serviceId,
                        projectId: input.projectId,
                        deploymentId: input.deploymentId,
                        command: normalized.command,
                        payload: normalized.payload,
                        idempotencyKey: normalized.idempotencyKey,
                        timeoutSeconds: normalized.timeoutSeconds,
                        ttlSeconds: normalized.ttlSeconds,
                        expiresAt: new Date(
                            now.getTime() + normalized.ttlSeconds * 1000
                        ),
                    })
                    .pipe(Effect.orDie)
                return toAppJobView(enqueued.job)
            })
        }

        getForWorkload(
            input: Parameters<AppJobsServiceShape['getForWorkload']>[0]
        ): ReturnType<AppJobsServiceShape['getForWorkload']> {
            return Effect.gen(function* () {
                const repository = yield* AppJobRepository
                yield* repository.expireOverdue(new Date()).pipe(Effect.ignore)
                const job = yield* repository
                    .find(input.serviceId, input.id)
                    .pipe(Effect.orDie)
                if (job === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `App job '${input.id}' not found`,
                        })
                    )
                }
                return toAppJobView(job)
            })
        }
    }
}
