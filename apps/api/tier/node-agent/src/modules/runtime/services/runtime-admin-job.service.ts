import { randomUUID } from 'node:crypto'

import { Context, Duration, Effect } from 'effect'

import {
    runtimeAdminJobExecInputSchema,
    runtimeAdminJobHeartbeatInputSchema,
    type RuntimeAdminJobExecInput,
    type RuntimeAdminJobExecOutput,
    type RuntimeAdminJobExecRefusal,
    type RuntimeAdminJobHeartbeatInput,
    type RuntimeAdminJobHeartbeatOutput,
    type RuntimeAdminJobResult,
} from '@deployer/node-agent-contracts/node/runtime-job'

import { RuntimeAdminJobStore } from '../../../local/runtime-admin-job-store/runtime-admin-job-store'
import {
    DockerEngine,
    type DockerEngineError,
} from '../../../network/doors/docker-engine/docker-engine'
import { NodeIdentity } from '../../mesh/services/node-identity.service'

import {
    RUNTIME_ADMIN_JOB_DEPLOYMENT_IMAGE_MANUAL_PATH,
    RUNTIME_ADMIN_JOB_DOCKER_ENGINE_MANUAL_PATH,
    RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
    RUNTIME_ADMIN_JOB_NODE_TRANSPORT_MANUAL_PATH,
    RUNTIME_ADMIN_JOB_STORE_MANUAL_PATH,
    buildRuntimeAdminJobSpec,
    runtimeAdminJobRequestHash,
    sanitizeRuntimeAdminJobMessage,
} from './runtime-admin-job.rules'

import type { LogFrame } from '../../../network/doors/log-frames/log-frames'

export type RuntimeAdminJobServiceOptions = {
    /** Injectable wall clock (epoch ms) for lease and duration math. */
    readonly now?: () => number
}

export type RuntimeAdminJobServiceShape = {
    readonly exec: (
        input: RuntimeAdminJobExecInput
    ) => Effect.Effect<
        RuntimeAdminJobExecOutput,
        never,
        RuntimeAdminJobStore | DockerEngine | NodeIdentity
    >
    readonly heartbeat: (
        input: RuntimeAdminJobHeartbeatInput
    ) => Effect.Effect<
        RuntimeAdminJobHeartbeatOutput,
        never,
        RuntimeAdminJobStore | NodeIdentity
    >
}

type RuntimeAdminJobFailure = {
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
    readonly retryable: boolean
}

function refusal(
    nodeId: string,
    jobId: string,
    code: string,
    dependency: string,
    manualPath: string,
    message: string,
    retryable: boolean
): RuntimeAdminJobExecRefusal {
    const safeMessage =
        sanitizeRuntimeAdminJobMessage(message) ||
        'Runtime admin job refused by the node agent'
    return {
        ok: false,
        nodeId,
        jobId,
        code,
        dependency,
        manualPath,
        message: safeMessage,
        retryable,
    }
}

function rawJobId(input: unknown): string {
    if (typeof input === 'object' && input !== null) {
        const value = (input as { readonly jobId?: unknown }).jobId
        if (typeof value === 'string' && value.trim().length > 0) {
            return value.slice(0, 256)
        }
    }
    return 'unknown'
}

function engineFailure(cause: unknown): RuntimeAdminJobFailure {
    const status =
        typeof cause === 'object' &&
        cause !== null &&
        'status' in cause &&
        typeof (cause as { readonly status?: unknown }).status === 'number'
            ? (cause as { readonly status: number }).status
            : 0
    return {
        code: 'node_admin_job_engine_unavailable',
        dependency: 'docker-engine',
        manualPath: RUNTIME_ADMIN_JOB_DOCKER_ENGINE_MANUAL_PATH,
        // Never echo engine error text: it can include task command/env data.
        message:
            status > 0
                ? `Docker engine call failed (status ${String(status)})`
                : 'Docker engine call failed',
        retryable: true,
    }
}

function imageUnavailableFailure(): RuntimeAdminJobFailure {
    return {
        code: 'image_unavailable',
        dependency: 'deployment-image',
        manualPath: RUNTIME_ADMIN_JOB_DEPLOYMENT_IMAGE_MANUAL_PATH,
        message: 'The task image is not present on the target node',
        retryable: false,
    }
}

async function collectBoundedLogOutput(
    frames: AsyncIterable<LogFrame>,
    maxBytes: number,
    signal: AbortSignal
): Promise<boolean> {
    signal.throwIfAborted()
    const limit = Math.max(1, maxBytes)
    let kept = ''
    let bytes = 0
    let truncated = false
    for await (const frame of frames) {
        signal.throwIfAborted()
        const chunk = kept.length > 0 ? `\n${frame.line}` : frame.line
        const chunkBytes = Buffer.byteLength(chunk, 'utf8')
        if (bytes + chunkBytes > limit) {
            truncated = true
            const room = limit - bytes
            if (room > 0) {
                kept += Buffer.from(chunk, 'utf8')
                    .subarray(0, room)
                    .toString('utf8')
            }
            break
        }
        kept += chunk
        bytes += chunkBytes
    }
    signal.throwIfAborted()
    // The output is never returned or persisted; redact before dropping it.
    if (kept.length > 0) sanitizeRuntimeAdminJobMessage(kept, limit + 1024)
    return truncated
}

class RuntimeAdminJobServiceImpl implements RuntimeAdminJobServiceShape {
    private readonly clock: () => number

    constructor(options: RuntimeAdminJobServiceOptions = {}) {
        this.clock = options.now ?? Date.now
    }

    exec(
        input: RuntimeAdminJobExecInput
    ): ReturnType<RuntimeAdminJobServiceShape['exec']> {
        return Effect.gen({ self: this }, function* () {
            const identity = yield* NodeIdentity
            const store = yield* RuntimeAdminJobStore
            const engine = yield* DockerEngine
            const clock = (): number => this.clock()
            const parsed = runtimeAdminJobExecInputSchema.safeParse(input)
            if (!parsed.success) {
                return refusal(
                    identity.nodeId,
                    rawJobId(input),
                    'invalid_job_payload',
                    'job-executor',
                    RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
                    'Invalid runtime admin job request',
                    false
                )
            }
            const request = parsed.data
            if (request.nodeId !== identity.nodeId) {
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    'node_id_mismatch',
                    'node-admin-transport',
                    RUNTIME_ADMIN_JOB_NODE_TRANSPORT_MANUAL_PATH,
                    `Request targets node '${request.nodeId}' but this agent serves '${identity.nodeId}'`,
                    false
                )
            }
            const taskId = randomUUID()
            const built = buildRuntimeAdminJobSpec(request.payload, taskId)
            if (!built.ok) {
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    built.code,
                    'job-executor',
                    RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
                    built.message,
                    false
                )
            }
            const requestHash = runtimeAdminJobRequestHash({
                nodeId: request.nodeId,
                payload: request.payload,
            })
            const begunOutcome = yield* Effect.result(
                store.beginExec({
                    jobId: request.jobId,
                    nodeId: request.nodeId,
                    idempotencyKey: request.idempotencyKey,
                    requestHash,
                    leaseOwner: request.leaseOwner,
                    attempt: request.attempt,
                    leaseMs: request.leaseMs,
                    now: clock(),
                })
            )
            if (begunOutcome._tag === 'Failure') {
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    'runtime_store_unavailable',
                    'runtime-store',
                    RUNTIME_ADMIN_JOB_STORE_MANUAL_PATH,
                    'Node admin job store is unavailable',
                    true
                )
            }
            const begun = begunOutcome.success
            if (begun.kind === 'conflict') {
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    'idempotency_conflict',
                    'job-executor',
                    RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
                    `Job id '${request.jobId}' was already used with a different request (${begun.reason})`,
                    false
                )
            }
            if (begun.kind === 'lease_held') {
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    'lease_held',
                    'job-executor',
                    RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
                    `Job lease is held by '${begun.leaseOwner}' (attempt ${String(begun.attempt)}) until ${new Date(begun.leaseExpiresAt).toISOString()}`,
                    true
                )
            }
            if (begun.kind === 'replayed') {
                return {
                    ok: true,
                    nodeId: identity.nodeId,
                    jobId: request.jobId,
                    replayed: true,
                    result: begun.result,
                }
            }

            const engineCall = <A>(
                effect: Effect.Effect<A, DockerEngineError>
            ): Effect.Effect<A, RuntimeAdminJobFailure> =>
                effect.pipe(Effect.mapError(engineFailure))

            const startedAt = clock()
            let containerId: string | null = null
            const work = Effect.gen({ self: this }, function* () {
                const hasImage = yield* engineCall(
                    engine.imageExists(request.payload.image)
                )
                if (!hasImage) {
                    return yield* Effect.fail(imageUnavailableFailure())
                }
                const id = yield* engineCall(
                    engine.createContainer(built.spec.name, built.dockerSpec)
                )
                containerId = id
                yield* engineCall(engine.startContainer(id))
                const wait = engine.waitContainer
                if (wait === undefined) {
                    return yield* Effect.fail(
                        engineFailure(
                            new Error(
                                'Docker engine does not support waiting for container exit'
                            )
                        )
                    )
                }
                const exit: {
                    readonly timedOut: boolean
                    readonly exitCode: number | null
                } = yield* Effect.raceFirst(
                    engineCall(wait(id)).pipe(
                        Effect.map((code) => ({
                            timedOut: false as const,
                            exitCode: code,
                        }))
                    ),
                    Effect.sleep(
                        Duration.millis(request.payload.timeoutMs)
                    ).pipe(
                        Effect.as({ timedOut: true as const, exitCode: 124 })
                    )
                )
                let timedOut = false
                let exitCode: number
                if (exit.timedOut) {
                    timedOut = true
                    exitCode = 124
                } else if (exit.exitCode === null) {
                    return yield* Effect.fail(
                        engineFailure(
                            new Error('Docker engine returned no exit code')
                        )
                    )
                } else if (
                    !Number.isInteger(exit.exitCode) ||
                    exit.exitCode < 0
                ) {
                    return yield* Effect.fail(
                        engineFailure(
                            new Error(
                                'Docker engine returned an invalid exit code'
                            )
                        )
                    )
                } else {
                    exitCode = exit.exitCode
                }
                let outputTruncated = false
                const logsOutcome = yield* Effect.result(
                    engineCall(
                        engine.containerLogs(id, {
                            follow: false,
                            tail: 1000,
                        })
                    )
                )
                if (logsOutcome._tag === 'Success') {
                    const collected = yield* Effect.result(
                        Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                const result = await collectBoundedLogOutput(
                                    logsOutcome.success,
                                    request.payload.maxOutputBytes,
                                    signal
                                )
                                signal.throwIfAborted()
                                return result
                            },
                            catch: () => new Error('log_read_failed'),
                        })
                    )
                    if (collected._tag === 'Success') {
                        outputTruncated = collected.success
                    }
                }
                const durationMs = Math.max(0, Math.trunc(clock() - startedAt))
                return {
                    timedOut,
                    exitCode,
                    outputTruncated,
                    durationMs,
                }
            }).pipe(
                Effect.ensuring(
                    Effect.suspend(() =>
                        containerId === null
                            ? Effect.void
                            : engine
                                  .removeContainer(containerId)
                                  .pipe(Effect.catch(() => Effect.void))
                    )
                )
            )

            const workOutcome = work.pipe(
                Effect.map((result) => ({ ok: true as const, result })),
                Effect.catch((failure) =>
                    Effect.succeed({ ok: false as const, failure })
                )
            )
            const leaseIntervalMs = Math.max(
                100,
                Math.floor(request.leaseMs / 3)
            )
            const heartbeatLoop: Effect.Effect<string> = Effect.gen(
                function* () {
                    for (;;) {
                        yield* Effect.sleep(Duration.millis(leaseIntervalMs))
                        const beat = yield* Effect.result(
                            store.heartbeat({
                                jobId: request.jobId,
                                leaseOwner: request.leaseOwner,
                                attempt: request.attempt,
                                leaseMs: request.leaseMs,
                                now: clock(),
                            })
                        )
                        if (beat._tag === 'Failure') return 'store_unavailable'
                        if (!beat.success.ok) return beat.success.reason
                    }
                }
            )
            const raced = yield* Effect.raceFirst(
                workOutcome.pipe(
                    Effect.map((outcome) => ({
                        tag: 'work' as const,
                        outcome,
                    }))
                ),
                heartbeatLoop.pipe(
                    Effect.map((reason) => ({
                        tag: 'lease_lost' as const,
                        reason,
                    }))
                )
            )
            if (raced.tag === 'lease_lost') {
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    'lease_lost',
                    'job-executor',
                    RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
                    `Job lease was lost while executing (${raced.reason})`,
                    true
                )
            }
            const outcome = raced.outcome
            if (!outcome.ok) {
                const marked = yield* Effect.result(
                    store.fail({
                        jobId: request.jobId,
                        leaseOwner: request.leaseOwner,
                        attempt: request.attempt,
                        now: clock(),
                        error: `${outcome.failure.code}: ${outcome.failure.message}`,
                    })
                )
                if (marked._tag === 'Failure') {
                    return refusal(
                        identity.nodeId,
                        request.jobId,
                        'runtime_store_unavailable',
                        'runtime-store',
                        RUNTIME_ADMIN_JOB_STORE_MANUAL_PATH,
                        'Node admin job store is unavailable',
                        true
                    )
                }
                if (!marked.success.ok) {
                    return refusal(
                        identity.nodeId,
                        request.jobId,
                        'lease_lost',
                        'job-executor',
                        RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
                        'Job lease was lost before the failure could be recorded',
                        true
                    )
                }
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    outcome.failure.code,
                    outcome.failure.dependency,
                    outcome.failure.manualPath,
                    outcome.failure.message,
                    outcome.failure.retryable
                )
            }

            const result: RuntimeAdminJobResult = {
                taskId,
                exitCode: outcome.result.exitCode,
                outputTruncated: outcome.result.outputTruncated,
                timedOut: outcome.result.timedOut,
                durationMs: outcome.result.durationMs,
            }
            if (result.timedOut || result.exitCode !== 0) {
                const error = result.timedOut
                    ? 'timeout'
                    : `exit_code_${String(result.exitCode)}`
                const marked = yield* Effect.result(
                    store.fail({
                        jobId: request.jobId,
                        leaseOwner: request.leaseOwner,
                        attempt: request.attempt,
                        now: clock(),
                        error,
                    })
                )
                if (marked._tag === 'Failure') {
                    return refusal(
                        identity.nodeId,
                        request.jobId,
                        'runtime_store_unavailable',
                        'runtime-store',
                        RUNTIME_ADMIN_JOB_STORE_MANUAL_PATH,
                        'Node admin job store is unavailable',
                        true
                    )
                }
                if (!marked.success.ok) {
                    return refusal(
                        identity.nodeId,
                        request.jobId,
                        'lease_lost',
                        'job-executor',
                        RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
                        'Job lease was lost before the result could be recorded',
                        true
                    )
                }
                return {
                    ok: true,
                    nodeId: identity.nodeId,
                    jobId: request.jobId,
                    replayed: false,
                    result,
                }
            }
            const completed = yield* Effect.result(
                store.complete({
                    jobId: request.jobId,
                    leaseOwner: request.leaseOwner,
                    attempt: request.attempt,
                    now: clock(),
                    result,
                })
            )
            if (completed._tag === 'Failure') {
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    'runtime_store_unavailable',
                    'runtime-store',
                    RUNTIME_ADMIN_JOB_STORE_MANUAL_PATH,
                    'Node admin job store is unavailable',
                    true
                )
            }
            if (!completed.success.ok) {
                return refusal(
                    identity.nodeId,
                    request.jobId,
                    'lease_lost',
                    'job-executor',
                    RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH,
                    'Job lease was lost before the result could be recorded',
                    true
                )
            }
            return {
                ok: true,
                nodeId: identity.nodeId,
                jobId: request.jobId,
                replayed: false,
                result,
            }
        })
    }

    heartbeat(
        input: RuntimeAdminJobHeartbeatInput
    ): ReturnType<RuntimeAdminJobServiceShape['heartbeat']> {
        return Effect.gen({ self: this }, function* () {
            const identity = yield* NodeIdentity
            const store = yield* RuntimeAdminJobStore
            const parsed = runtimeAdminJobHeartbeatInputSchema.safeParse(input)
            if (!parsed.success) {
                return {
                    ok: false,
                    nodeId: identity.nodeId,
                    jobId: rawJobId(input),
                    leaseExpiresAt: null,
                    heartbeatAt: null,
                    reason: 'invalid_request',
                }
            }
            const request = parsed.data
            const outcome = yield* Effect.result(
                store.heartbeat({
                    jobId: request.jobId,
                    leaseOwner: request.leaseOwner,
                    attempt: request.attempt,
                    leaseMs: request.leaseMs,
                    now: this.clock(),
                })
            )
            if (outcome._tag === 'Failure') {
                return {
                    ok: false,
                    nodeId: identity.nodeId,
                    jobId: request.jobId,
                    leaseExpiresAt: null,
                    heartbeatAt: null,
                    reason: 'store_unavailable',
                }
            }
            const beat = outcome.success
            if (beat.ok) {
                return {
                    ok: true,
                    nodeId: identity.nodeId,
                    jobId: request.jobId,
                    leaseExpiresAt: new Date(beat.leaseExpiresAt).toISOString(),
                    heartbeatAt: new Date(beat.heartbeatAt).toISOString(),
                    reason: null,
                }
            }
            return {
                ok: false,
                nodeId: identity.nodeId,
                jobId: request.jobId,
                leaseExpiresAt:
                    beat.leaseExpiresAt === null
                        ? null
                        : new Date(beat.leaseExpiresAt).toISOString(),
                heartbeatAt:
                    beat.heartbeatAt === null
                        ? null
                        : new Date(beat.heartbeatAt).toISOString(),
                reason: beat.reason,
            }
        })
    }
}

/** The node agent's admin job executor: hardened Docker runs with local lease/idempotency. */
export class RuntimeAdminJobService extends Context.Service<
    RuntimeAdminJobService,
    RuntimeAdminJobServiceShape
>()('node-agent/RuntimeAdminJobService') {
    static readonly live = RuntimeAdminJobServiceImpl
}
