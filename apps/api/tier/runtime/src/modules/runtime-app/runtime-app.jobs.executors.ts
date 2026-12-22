import { Effect, Option } from 'effect'

import { runtimeAdminJobPayloadSchema } from '@deployer/node-agent-contracts/node/runtime-job'
import type { RuntimeProcessPolicy } from '@deployer/runtime-app-contracts'

import {
    processEngineErrorKind,
    type ProcessEnginePortShape,
    type ProcessTaskRunResult,
} from './runtime-app.g04.engine'
import type { RuntimeAppG04RepositoryShape } from './runtime-app.g04.repository'
import {
    applyProcessHardeningToSpec,
    normalizeHardeningPolicy,
} from './runtime-app.process-hardening'
import {
    RuntimeAppProcessPolicyRepository,
    defaultProcessPolicyRecord,
} from './runtime-app.process-policy.repository'
import {
    buildHardenedProcessSpec,
    canonicalCommandDigest,
    randomId,
    redactProcessOutput,
    resolveDeploymentImage,
    truncateUtf8Bytes,
    type HardenedProcessSpec,
    type RuntimeAppG04ConfigShape,
    type RuntimeAppTaskRecord,
    type RuntimeJobRecord,
} from './runtime-app.g04.rules'
import type { JobNodeAdminTransportPortShape } from './runtime-app.jobs.node-transport'
import {
    ExecutorFailure,
    JOB_EXECUTOR_MANUAL_PATH,
    NODE_ADMIN_SOCKET_MANUAL_PATH,
    PROCESS_ENGINE_MANUAL_PATH,
    RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES,
    classifyJobPayload,
    syntheticJobClaims,
    taskJobPayloadSchema,
    type ScheduleJobPayload,
    type TaskJobPayload,
} from './runtime-app.jobs.rules'

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/

export type RuntimeAppJobExecutorContext = {
    readonly row: RuntimeJobRecord
    readonly repository: Pick<
        RuntimeAppG04RepositoryShape,
        'insertTask' | 'updateTask' | 'workloadImage'
    >
    readonly engine: ProcessEnginePortShape
    readonly config: RuntimeAppG04ConfigShape
    readonly nodeTransport: JobNodeAdminTransportPortShape
    readonly now: () => Date
}

export type RuntimeAppJobExecutionResult = {
    readonly taskId: string
    readonly exitCode: number
    readonly outputTruncated: boolean
    readonly timedOut: boolean
}

function storeFailure(cause: unknown): ExecutorFailure {
    return new ExecutorFailure({
        code: 'runtime_store_unavailable',
        dependency: 'runtime-store',
        manualPath:
            'Operator → Runtime → database (restore runtime store connectivity)',
        retryable: true,
        detailMessage:
            cause instanceof Error
                ? cause.message
                : 'Runtime store unavailable',
    })
}

function engineFailure(cause: unknown): ExecutorFailure {
    const kind = processEngineErrorKind(cause)
    const detail =
        cause instanceof Error ? cause.message : 'Process engine error'
    if (kind === 'unavailable') {
        return new ExecutorFailure({
            code: 'process_engine_unavailable',
            dependency: 'process-engine',
            manualPath: PROCESS_ENGINE_MANUAL_PATH,
            retryable: true,
            detailMessage: detail,
        })
    }
    return new ExecutorFailure({
        code: `process_engine_${kind}`,
        dependency: 'process-engine',
        manualPath: PROCESS_ENGINE_MANUAL_PATH,
        retryable: kind === 'conflict',
        detailMessage: detail,
    })
}

function invalidPayload(message: string): ExecutorFailure {
    return new ExecutorFailure({
        code: 'invalid_job_payload',
        dependency: 'job-executor',
        manualPath: JOB_EXECUTOR_MANUAL_PATH,
        retryable: false,
        detailMessage: message,
    })
}

function buildSpec(
    ctx: RuntimeAppJobExecutorContext,
    policy: RuntimeProcessPolicy,
    input: {
        readonly name: string
        readonly image: string
        readonly imageDigest: string
        readonly command: readonly string[]
        readonly env?: Record<string, string>
    }
): Effect.Effect<HardenedProcessSpec, ExecutorFailure> {
    return Effect.try({
        try: () => {
            const built = buildHardenedProcessSpec({
                claims: syntheticJobClaims(ctx.row),
                name: input.name,
                image: `${input.image}@${input.imageDigest}`,
                command: input.command,
                env: input.env,
                policy: {
                    maxCpuNano: policy.maxCpuNano,
                    maxMemoryBytes: policy.maxMemoryBytes,
                },
                workloadNetworkPrefix: ctx.config.workloadNetworkPrefix,
            })
            return applyProcessHardeningToSpec(
                built,
                normalizeHardeningPolicy(policy)
            )
        },
        catch: (cause) =>
            invalidPayload(
                cause instanceof Error
                    ? cause.message
                    : 'Invalid hardened process spec'
            ),
    })
}

function runTaskWithLedger(
    ctx: RuntimeAppJobExecutorContext,
    policy: RuntimeProcessPolicy,
    input: {
        readonly image: string
        readonly imageDigest: string
        readonly command: readonly string[]
        readonly env?: Record<string, string>
        readonly timeoutMs: number
    }
): Effect.Effect<RuntimeAppJobExecutionResult, ExecutorFailure> {
    return Effect.gen(function* () {
        const claims = syntheticJobClaims(ctx.row)
        const taskId = randomId()
        const spec = yield* buildSpec(ctx, policy, {
            name: `deployer-app-job-${taskId.slice(0, 8)}`,
            image: input.image,
            imageDigest: input.imageDigest,
            command: input.command,
            env: input.env,
        })
        const startedAt = ctx.now()
        const row: RuntimeAppTaskRecord = {
            taskId,
            organizationId: ctx.row.organizationId,
            projectId: ctx.row.projectId,
            environmentId: ctx.row.environmentId,
            environment: ctx.row.environment,
            serviceId: ctx.row.serviceId,
            deploymentId: ctx.row.deploymentId,
            workloadId: ctx.row.workloadId,
            nodeId: ctx.row.nodeId,
            image: input.image,
            imageDigest: input.imageDigest,
            command: [...input.command],
            commandDigest: canonicalCommandDigest(input.command),
            status: 'running',
            exitCode: null,
            output: '',
            outputTruncated: false,
            timedOut: false,
            timeoutMs: input.timeoutMs,
            ttlSeconds: ctx.row.ttlSeconds,
            maxOutputBytes: RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES,
            containerId: null,
            error: null,
            startedAt,
            finishedAt: null,
            expiresAt: ctx.row.expiresAt,
            createdAt: startedAt,
            updatedAt: startedAt,
        }
        yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const result = await ctx.repository
                    .insertTask(row)
                    .then(() => undefined)
                signal.throwIfAborted()
                return result
            },
            catch: storeFailure,
        })
        const engineOutcome = yield* Effect.result(
            Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await ctx.engine.runTask({
                        spec,
                        timeoutMs: input.timeoutMs,
                        maxOutputBytes: RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES,
                    })
                    signal.throwIfAborted()
                    return result
                },
                catch: engineFailure,
            })
        )
        const finishedAt = ctx.now()
        if (engineOutcome._tag === 'Failure') {
            const failure = engineOutcome.failure
            yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await ctx.repository
                        .updateTask(claims, taskId, {
                            status: 'failed',
                            error: failure.message,
                            finishedAt,
                            updatedAt: finishedAt,
                        })
                        .then(() => undefined)
                    signal.throwIfAborted()
                    return result
                },
                catch: storeFailure,
            })
            return yield* Effect.fail(failure)
        }
        const result: ProcessTaskRunResult = engineOutcome.success
        const limited = truncateUtf8Bytes(
            redactProcessOutput(result.output),
            RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES
        )
        const outputTruncated = result.truncated || limited.truncated
        const status = result.timedOut
            ? ('timed_out' as const)
            : result.exitCode === 0
              ? ('succeeded' as const)
              : ('failed' as const)
        const error =
            status === 'timed_out'
                ? 'timeout'
                : status === 'failed'
                  ? `exit_code_${String(result.exitCode)}`
                  : null
        yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const updated = await ctx.repository
                    .updateTask(claims, taskId, {
                        status,
                        exitCode: result.exitCode,
                        output: limited.text,
                        outputTruncated,
                        timedOut: result.timedOut,
                        containerId: result.containerId,
                        error,
                        finishedAt,
                        updatedAt: finishedAt,
                    })
                    .then(() => undefined)
                signal.throwIfAborted()
                return updated
            },
            catch: storeFailure,
        })
        if (result.timedOut) {
            return yield* Effect.fail(
                new ExecutorFailure({
                    code: 'job_timed_out',
                    dependency: 'job-executor',
                    manualPath:
                        'Operator → Runtime → jobs (increase timeoutMs or inspect task output)',
                    retryable: true,
                    detailMessage: `Job timed out after ${String(input.timeoutMs)}ms`,
                })
            )
        }
        if (result.exitCode !== 0) {
            return yield* Effect.fail(
                new ExecutorFailure({
                    code: 'job_failed',
                    dependency: 'job-executor',
                    manualPath:
                        'Operator → Runtime → jobs (inspect task output and retry)',
                    retryable: true,
                    detailMessage: `Job exited with code ${String(result.exitCode)}`,
                })
            )
        }
        return {
            taskId,
            exitCode: result.exitCode,
            outputTruncated,
            timedOut: result.timedOut,
        }
    })
}

function executeScheduleJob(
    ctx: RuntimeAppJobExecutorContext,
    policy: RuntimeProcessPolicy,
    payload: ScheduleJobPayload
): Effect.Effect<RuntimeAppJobExecutionResult, ExecutorFailure> {
    return runTaskWithLedger(ctx, policy, {
        image: payload.image,
        imageDigest: payload.imageDigest,
        command: payload.command,
        timeoutMs: ctx.row.timeoutMs,
    })
}

function resolveTaskImage(
    ctx: RuntimeAppJobExecutorContext,
    payload: TaskJobPayload
): Effect.Effect<
    { readonly image: string; readonly imageDigest: string },
    ExecutorFailure
> {
    return Effect.gen(function* () {
        if (payload.image !== undefined && payload.imageDigest !== undefined) {
            if (
                payload.image.includes('@') ||
                !DIGEST_PATTERN.test(payload.imageDigest)
            ) {
                return yield* Effect.fail(
                    invalidPayload('Invalid task image or digest')
                )
            }
            return {
                image: payload.image,
                imageDigest: payload.imageDigest,
            }
        }
        const claims = syntheticJobClaims(ctx.row)
        const deploymentImage = yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const result = await ctx.repository.workloadImage(claims)
                signal.throwIfAborted()
                return result
            },
            catch: storeFailure,
        })
        const resolved =
            deploymentImage === null
                ? null
                : resolveDeploymentImage(deploymentImage)
        if (resolved === null) {
            return yield* Effect.fail(
                new ExecutorFailure({
                    code: 'image_unavailable',
                    dependency: 'deployment-image',
                    manualPath:
                        'Operator → Deployments → deploy a digest-pinned image',
                    retryable: false,
                    detailMessage:
                        'The workload deployment image is unavailable',
                })
            )
        }
        return resolved
    })
}

function executeTaskJob(
    ctx: RuntimeAppJobExecutorContext,
    policy: RuntimeProcessPolicy,
    payload: TaskJobPayload
): Effect.Effect<RuntimeAppJobExecutionResult, ExecutorFailure> {
    return Effect.gen(function* () {
        const image = yield* resolveTaskImage(ctx, payload)
        const timeoutMs =
            payload.timeoutMs !== undefined
                ? Math.min(payload.timeoutMs, ctx.row.timeoutMs)
                : ctx.row.timeoutMs
        return yield* runTaskWithLedger(ctx, policy, {
            image: image.image,
            imageDigest: image.imageDigest,
            command: payload.command,
            env: payload.env,
            timeoutMs,
        })
    })
}

function executeNodeTaskJob(
    ctx: RuntimeAppJobExecutorContext,
    policy: RuntimeProcessPolicy,
    payload: TaskJobPayload
): Effect.Effect<RuntimeAppJobExecutionResult, ExecutorFailure> {
    return Effect.gen(function* () {
        const image = yield* resolveTaskImage(ctx, payload)
        const timeoutMs = Math.max(
            100,
            Math.min(
                300_000,
                payload.timeoutMs !== undefined
                    ? Math.min(payload.timeoutMs, ctx.row.timeoutMs)
                    : ctx.row.timeoutMs
            )
        )
        const taskId = randomId()
        const spec = yield* buildSpec(ctx, policy, {
            name: `deployer-app-job-${taskId.slice(0, 8)}`,
            image: image.image,
            imageDigest: image.imageDigest,
            command: payload.command,
            env: payload.env,
        })
        const hardening = normalizeHardeningPolicy(policy)
        const remotePayloadParsed = runtimeAdminJobPayloadSchema.safeParse({
            kind: 'task',
            image: `${image.image}@${image.imageDigest}`,
            command: payload.command,
            ...(payload.env === undefined ? {} : { env: payload.env }),
            timeoutMs,
            maxOutputBytes: RUNTIME_APP_JOBS_TASK_MAX_OUTPUT_BYTES,
            networkMode: spec.HostConfig.NetworkMode,
            ownershipLabels: spec.Labels,
            hardening: {
                runAsUid: hardening.runAsUid,
                runAsGid: hardening.runAsGid,
                pidsLimit: spec.HostConfig.PidsLimit,
                memoryBytes: spec.HostConfig.Memory,
                nanoCpus: spec.HostConfig.NanoCpus,
            },
        })
        if (!remotePayloadParsed.success) {
            return yield* Effect.fail(
                invalidPayload('Invalid node-targeted job payload')
            )
        }
        // The persisted row's node id is the tenant-safe target; payload node
        // fields are never trusted over it.
        const nodeId = ctx.row.nodeId ?? 'local'
        const attempt = Math.max(1, ctx.row.attempts)
        const response = yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const result = await ctx.nodeTransport.executeNodeTask({
                    nodeId,
                    jobId: ctx.row.id,
                    payload: remotePayloadParsed.data,
                    leaseOwner: ctx.row.leaseOwner ?? 'unknown',
                    attempt,
                    leaseMs: 30_000,
                    idempotencyKey:
                        ctx.row.idempotencyKey ??
                        `runtime-job:${ctx.row.id}:${String(attempt)}`,
                })
                signal.throwIfAborted()
                return result
            },
            catch: (cause) =>
                new ExecutorFailure({
                    code: 'job_executor_unavailable',
                    dependency: 'node-admin-transport',
                    manualPath: NODE_ADMIN_SOCKET_MANUAL_PATH,
                    retryable: true,
                    detailMessage:
                        cause instanceof Error
                            ? cause.message
                            : 'Node admin transport is unavailable',
                }),
        })
        if (!response.ok) {
            return yield* Effect.fail(
                new ExecutorFailure({
                    code: response.code,
                    dependency: response.dependency,
                    manualPath: response.manualPath,
                    retryable: response.retryable,
                    detailMessage: response.message,
                })
            )
        }
        const result = response.result
        if (result.timedOut) {
            return yield* Effect.fail(
                new ExecutorFailure({
                    code: 'job_timed_out',
                    dependency: 'job-executor',
                    manualPath:
                        'Operator → Runtime → jobs (increase timeoutMs or inspect task output)',
                    retryable: true,
                    detailMessage: `Job timed out after ${String(timeoutMs)}ms`,
                })
            )
        }
        if (result.exitCode !== 0) {
            return yield* Effect.fail(
                new ExecutorFailure({
                    code: 'job_failed',
                    dependency: 'job-executor',
                    manualPath:
                        'Operator → Runtime → jobs (inspect task output and retry)',
                    retryable: true,
                    detailMessage: `Job exited with code ${String(result.exitCode)}`,
                })
            )
        }
        return {
            taskId: result.taskId,
            exitCode: result.exitCode,
            outputTruncated: result.outputTruncated,
            timedOut: result.timedOut,
        }
    })
}

function loadJobPolicy(
    claims: ReturnType<typeof syntheticJobClaims>
): Effect.Effect<RuntimeProcessPolicy, ExecutorFailure> {
    return Effect.gen(function* () {
        const policyRepository = yield* Effect.serviceOption(
            RuntimeAppProcessPolicyRepository
        )
        if (Option.isNone(policyRepository)) {
            return defaultProcessPolicyRecord()
        }
        return yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const result = await policyRepository.value.getPolicy(claims)
                signal.throwIfAborted()
                return result
            },
            catch: storeFailure,
        })
    })
}

function killSwitchFailure(): ExecutorFailure {
    return new ExecutorFailure({
        code: 'kill_switch_enabled',
        dependency: 'process-kill-switch',
        manualPath:
            'Operator → Runtime → workload process policy (disable kill switch)',
        retryable: false,
        detailMessage:
            'Job execution is disabled by the workload process kill switch',
    })
}

export function executeRuntimeAppJob(
    ctx: RuntimeAppJobExecutorContext
): Effect.Effect<unknown, ExecutorFailure> {
    return Effect.gen(function* () {
        const claims = syntheticJobClaims(ctx.row)
        const policy = yield* loadJobPolicy(claims)
        if (policy.killSwitch) {
            return yield* Effect.fail(killSwitchFailure())
        }
        const classified = classifyJobPayload(ctx.row.payload)
        if (classified.kind === 'node-task') {
            const parsedPayload = taskJobPayloadSchema.safeParse(
                ctx.row.payload
            )
            if (!parsedPayload.success) {
                return yield* Effect.fail(
                    invalidPayload('Invalid node-targeted job payload')
                )
            }
            return yield* executeNodeTaskJob(ctx, policy, parsedPayload.data)
        }
        if (classified.kind === 'unsupported') {
            return yield* Effect.fail(
                new ExecutorFailure({
                    code: classified.code,
                    dependency: 'job-executor',
                    manualPath: JOB_EXECUTOR_MANUAL_PATH,
                    retryable: false,
                    detailMessage: classified.message,
                })
            )
        }
        if (classified.kind === 'schedule') {
            return yield* executeScheduleJob(ctx, policy, classified.payload)
        }
        return yield* executeTaskJob(ctx, policy, classified.payload)
    })
}
