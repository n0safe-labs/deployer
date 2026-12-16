import { Context, Effect, Result } from 'effect'

import {
    runtimeProcessCreateInputSchema,
    runtimeProcessExecInputSchema,
    runtimeProcessLogsQuerySchema,
    runtimeProcessTaskInputSchema,
    RUNTIME_PROCESS_TTL_DEFAULT_SECONDS,
    type RuntimeProcess,
    type RuntimeProcessExec,
    type RuntimeProcessList,
    type RuntimeProcessLogLine,
    type RuntimeProcessTask,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03ForbiddenError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import {
    ProcessEnginePort,
    processEngineErrorKind,
    type ProcessEnginePortShape,
} from './runtime-app.g04.engine'
import { emitInternalEvent } from './runtime-app.g04.events'
import {
    recordG04Audit,
    RuntimeAppG04Repository,
    type RuntimeAppG04RepositoryShape,
} from './runtime-app.g04.repository'
import {
    RUNTIME_APP_PROCESS_DEFAULT_POLICY,
    RUNTIME_PROCESS_CREATE_RATE_WINDOW_MS,
    RUNTIME_PROCESS_DEFAULT_DISK_BYTES,
    RUNTIME_PROCESS_DEFAULT_LOG_CONFIG,
    RUNTIME_PROCESS_EXEC_USER,
    buildHardenedProcessSpec,
    canonicalCommandDigest,
    compareProcessLogPositions,
    decodeProcessLogCursor,
    processIdentityFromClaims,
    processLogLineFromEntry,
    randomId,
    redactProcessOutput,
    resolveDeploymentImage,
    selectOrphanProcessContainers,
    splitDigestImage,
    taskAllowlistFor,
    taskCommandAllowed,
    toRuntimeProcess,
    toRuntimeTask,
    truncateUtf8Bytes,
    type RuntimeAppProcessRecord,
    type RuntimeAppTaskRecord,
    type RuntimeAppTaskRecord as TaskRecord,
} from './runtime-app.g04.rules'

export type RuntimeAppProcessesServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeAppProcessesRequirements =
    RuntimeAppG04Config | RuntimeAppG04Repository | ProcessEnginePort

export type ProcessLogStreamItem = {
    readonly cursor: string
    readonly line: RuntimeProcessLogLine
}

export type RuntimeAppProcessesServiceShape = {
    readonly listProcesses: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeProcessList,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly getProcess: (
        claims: WorkloadAssertionClaims,
        processId: string
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly createProcess: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly stopProcess: (
        claims: WorkloadAssertionClaims,
        processId: string
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly restartProcess: (
        claims: WorkloadAssertionClaims,
        processId: string
    ) => Effect.Effect<
        RuntimeProcess,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly logsStream: (
        claims: WorkloadAssertionClaims,
        processId: string,
        query: unknown
    ) => Effect.Effect<
        AsyncIterableIterator<ProcessLogStreamItem>,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly execProcess: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeProcessExec,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly runTask: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeProcessTask,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly getTask: (
        claims: WorkloadAssertionClaims,
        taskId: string
    ) => Effect.Effect<
        RuntimeProcessTask,
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
    readonly reconcileOrphans: (
        now?: Date
    ) => Effect.Effect<
        { readonly removed: string[]; readonly expired: number },
        RuntimeAppG03ServiceError,
        RuntimeAppProcessesRequirements
    >
}

function storeCall<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppG03UnavailableError
                ? cause
                : new RuntimeAppG03UnavailableError(
                      'runtime_store_unavailable'
                  ),
    })
}

function mapEngineFailure(cause: unknown): RuntimeAppG03ServiceError {
    const kind = processEngineErrorKind(cause)
    if (kind === 'not_found') {
        return new RuntimeAppG03NotFoundError(
            'process_not_found',
            'Process not found'
        )
    }
    if (kind === 'ownership_mismatch') {
        return new RuntimeAppG03ForbiddenError(
            'ownership_mismatch',
            'Existing container has foreign or missing ownership labels'
        )
    }
    if (kind === 'conflict') {
        return new RuntimeAppG03ConflictError(
            'process_name_conflict',
            'A container with this name already exists'
        )
    }
    if (kind === 'invalid') {
        return new RuntimeAppG03UnavailableError(
            'engine_unavailable',
            'Process engine is unavailable'
        )
    }
    return new RuntimeAppG03UnavailableError(
        'engine_unavailable',
        'Process engine is unavailable'
    )
}

function engineCall<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03ServiceError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => mapEngineFailure(cause),
    })
}

function containerNameFor(row: {
    readonly id: string
    readonly name: string
}): string {
    return `deployer-app-${row.name}-${row.id.slice(0, 8)}`.slice(0, 63)
}

const KILL_SWITCH_DETAILS = {
    dependency: 'process-kill-switch',
    manualPath:
        'Operator → Runtime → workload process policy (disable kill switch)',
}
const COSIGN_DETAILS = {
    dependency: 'cosign-enforce',
    manualPath:
        'Operator → Images → policy (cosign enforcement is not wired in this runtime)',
}
const EGRESS_DETAILS = {
    dependency: 'egress-default-deny',
    manualPath:
        'Operator → Network → egress policy (default-deny lane is not wired in this runtime)',
}
const IMAGE_POLICY_DETAILS = {
    dependency: 'image-policy',
    manualPath:
        'Operator → Images → policy (registry allowlist policy is unavailable)',
}

function redactRowForAudit(row: RuntimeAppProcessRecord) {
    return {
        processId: row.id,
        name: row.name,
        image: row.image,
        imageDigest: row.imageDigest,
        commandDigest: canonicalCommandDigest(row.command),
        pidsLimit: row.pidsLimit,
        memoryBytes: row.memoryBytes,
        nanoCpus: row.nanoCpus,
    }
}

/**
 * Runtime-app G04 processes service: persisted child records, hardened specs,
 * quota/rate/kill-switch gates, orphan GC, logs, exec and one-off tasks.
 */
export class RuntimeAppProcessesService extends Context.Service<
    RuntimeAppProcessesService,
    RuntimeAppProcessesServiceShape
>()('runtime/RuntimeAppProcessesService') {
    static readonly live = class RuntimeAppProcessesServiceImpl implements RuntimeAppProcessesServiceShape {
        private readonly nowOverride: (() => Date) | undefined

        constructor(options: RuntimeAppProcessesServiceOptions = {}) {
            this.nowOverride = options.now
        }

        private now(config: { readonly now?: () => Date }): Date {
            return (this.nowOverride ?? config.now ?? (() => new Date()))()
        }

        private expireRow(
            repository: Pick<RuntimeAppG04RepositoryShape, 'updateProcess'>,
            claims: WorkloadAssertionClaims,
            row: RuntimeAppProcessRecord,
            now: Date,
            engine: ProcessEnginePortShape
        ): Effect.Effect<RuntimeAppProcessRecord, RuntimeAppG03ServiceError> {
            const active = row.status === 'starting' || row.status === 'running'
            if (
                !active ||
                row.expiresAt === null ||
                row.expiresAt.getTime() > now.getTime()
            ) {
                return Effect.succeed(row)
            }
            return Effect.gen(function* () {
                const updated = yield* storeCall(() =>
                    repository.updateProcess(claims, row.id, {
                        status: 'stopped',
                        stoppedAt: now,
                        lastError: 'ttl_expired',
                        updatedAt: now,
                    })
                )
                if (row.containerId !== null) {
                    yield* Effect.promise(() =>
                        engine
                            .removeProcess(row.containerId!, { force: true })
                            .catch(() => undefined)
                    )
                }
                return (
                    updated ?? {
                        ...row,
                        status: 'stopped' as const,
                        stoppedAt: now,
                        lastError: 'ttl_expired',
                        updatedAt: now,
                    }
                )
            })
        }

        private refuse(
            repository: Pick<RuntimeAppG04RepositoryShape, 'recordAudit'>,
            claims: WorkloadAssertionClaims,
            action: string,
            error: RuntimeAppG03ServiceError,
            resourceId?: string | null,
            metadata?: Record<string, unknown>
        ): Effect.Effect<never, RuntimeAppG03ServiceError> {
            return Effect.gen(function* () {
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action,
                        resourceType: 'runtime_process',
                        resourceId: resourceId ?? null,
                        outcome: 'denied',
                        reason: error.reason,
                        metadata: metadata ?? null,
                    })
                )
                return yield* Effect.fail(error)
            })
        }

        private hardeningGate(config: {
            readonly cosignEnforceAvailable: boolean
            readonly egressDefaultDenyAvailable: boolean
            readonly imagePolicyAvailable: boolean
        }): RuntimeAppG03PreconditionError | null {
            if (!config.cosignEnforceAvailable) {
                return new RuntimeAppG03PreconditionError(
                    'cosign_enforce_unavailable',
                    'Process creation requires cosign enforcement, which is not available in this runtime',
                    COSIGN_DETAILS
                )
            }
            if (!config.egressDefaultDenyAvailable) {
                return new RuntimeAppG03PreconditionError(
                    'egress_default_deny_unavailable',
                    'Process creation requires default-deny egress, which is not available in this runtime',
                    EGRESS_DETAILS
                )
            }
            if (!config.imagePolicyAvailable) {
                return new RuntimeAppG03PreconditionError(
                    'image_policy_unavailable',
                    'Process creation requires the image registry policy, which is not available in this runtime',
                    IMAGE_POLICY_DETAILS
                )
            }
            return null
        }

        listProcesses(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            RuntimeProcessList,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const policy = yield* storeCall(() =>
                    repository.ensureProcessPolicy(claims)
                )
                const rows = yield* storeCall(() =>
                    repository.listProcesses(claims)
                )
                const processes: RuntimeProcess[] = []
                for (const row of rows) {
                    const current = yield* this.expireRow(
                        repository,
                        claims,
                        row,
                        now,
                        engine
                    )
                    processes.push(toRuntimeProcess(current))
                }
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.list',
                        resourceType: 'runtime_process',
                        outcome: 'allowed',
                        metadata: { count: processes.length },
                    })
                )
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    processes,
                    quota: {
                        maxChildren: policy.maxChildren,
                        createRateLimitPerMinute:
                            policy.createRateLimitPerMinute,
                        killSwitch: policy.killSwitch,
                        execEnabled: policy.execEnabled,
                        execRequiresApproval: policy.execRequiresApproval,
                    },
                    generatedAt: now.toISOString(),
                }
            })
        }

        getProcess(
            claims: WorkloadAssertionClaims,
            processId: string
        ): Effect.Effect<
            RuntimeProcess,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const row = yield* storeCall(() =>
                    repository.getProcess(claims, processId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.get',
                        new RuntimeAppG03NotFoundError(
                            'process_not_found',
                            'Process not found'
                        ),
                        processId
                    )
                }
                const current = yield* this.expireRow(
                    repository,
                    claims,
                    row,
                    now,
                    engine
                )
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.get',
                        resourceType: 'runtime_process',
                        resourceId: current.id,
                        outcome: 'allowed',
                    })
                )
                return toRuntimeProcess(current)
            })
        }

        createProcess(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): Effect.Effect<
            RuntimeProcess,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeProcessCreateInputSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.create',
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid process create input'
                        )
                    )
                }
                const body = parsed.data
                const policy = yield* storeCall(() =>
                    repository.ensureProcessPolicy(claims)
                )
                if (policy.killSwitch) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.create',
                        new RuntimeAppG03PreconditionError(
                            'kill_switch_enabled',
                            'Process creation is disabled by the workload kill switch',
                            KILL_SWITCH_DETAILS
                        )
                    )
                }
                const active = yield* storeCall(() =>
                    repository.countActiveProcesses(claims)
                )
                if (active >= policy.maxChildren) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.create',
                        new RuntimeAppG03QuotaExceededError(
                            'quota_exceeded',
                            'Process quota exceeded',
                            { limit: policy.maxChildren, active }
                        )
                    )
                }
                const since = new Date(
                    now.getTime() - RUNTIME_PROCESS_CREATE_RATE_WINDOW_MS
                )
                const recent = yield* storeCall(() =>
                    repository.countRecentProcessCreates(claims, since)
                )
                if (recent >= policy.createRateLimitPerMinute) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.create',
                        new RuntimeAppG03QuotaExceededError(
                            'rate_limit_exceeded',
                            'Process create rate limit exceeded',
                            {
                                limit: policy.createRateLimitPerMinute,
                                windowSeconds:
                                    RUNTIME_PROCESS_CREATE_RATE_WINDOW_MS /
                                    1000,
                            }
                        )
                    )
                }
                const gate = this.hardeningGate(config)
                if (gate !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.create',
                        gate
                    )
                }
                const digest = splitDigestImage(body.image)
                if (digest === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.create',
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_image_digest',
                            'Process image must be pinned by sha256 digest'
                        )
                    )
                }
                const name =
                    body.name ?? `proc-${randomId().slice(0, 8)}`.toLowerCase()
                const existing = yield* storeCall(() =>
                    repository.findProcessByName(claims, name)
                )
                if (existing !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.create',
                        new RuntimeAppG03ConflictError(
                            'name_conflict',
                            'A process with this name already exists'
                        ),
                        existing.id
                    )
                }
                const identity = processIdentityFromClaims(claims)
                const spec = buildHardenedProcessSpec({
                    claims,
                    name,
                    image: body.image,
                    command: body.command,
                    env: body.env,
                    policy,
                    workloadNetworkPrefix: config.workloadNetworkPrefix,
                })
                const processId = randomId()
                const expiresAt = new Date(
                    now.getTime() + body.ttlSeconds * 1000
                )
                const ownershipLabels = spec.Labels
                const row: RuntimeAppProcessRecord = {
                    id: processId,
                    organizationId: identity.organizationId,
                    projectId: identity.projectId,
                    environmentId: claims.environmentId,
                    environment: identity.environment,
                    serviceId: identity.serviceId,
                    deploymentId: identity.deploymentId,
                    workloadId: identity.workloadId,
                    nodeId: claims.node,
                    name,
                    image: digest.image,
                    imageDigest: digest.imageDigest,
                    command: body.command,
                    spec,
                    ownershipLabels,
                    status: 'starting',
                    containerId: null,
                    exitCode: null,
                    restartCount: 0,
                    pidsLimit: spec.HostConfig.PidsLimit,
                    memoryBytes: spec.HostConfig.Memory,
                    nanoCpus: spec.HostConfig.NanoCpus,
                    diskBytes: RUNTIME_PROCESS_DEFAULT_DISK_BYTES,
                    logConfig: RUNTIME_PROCESS_DEFAULT_LOG_CONFIG,
                    lastError: null,
                    stoppedAt: null,
                    expiresAt,
                    createdAt: now,
                    updatedAt: now,
                }
                yield* storeCall(() => repository.insertProcess(row))
                const containerName = containerNameFor(row)
                const createdResult = yield* Effect.result(
                    engineCall(() =>
                        engine.createProcess({ spec, name: containerName })
                    )
                )
                if (Result.isFailure(createdResult)) {
                    yield* Effect.promise(() =>
                        repository
                            .updateProcess(claims, processId, {
                                status: 'failed',
                                lastError: createdResult.failure.reason,
                                updatedAt: now,
                            })
                            .catch(() => undefined)
                    )
                    yield* Effect.promise(() =>
                        recordG04Audit(repository, {
                            claims,
                            action: 'processes.create',
                            resourceType: 'runtime_process',
                            resourceId: processId,
                            outcome: 'failed',
                            reason: createdResult.failure.reason,
                            metadata: redactRowForAudit(row),
                        })
                    )
                    return yield* Effect.fail(createdResult.failure)
                }
                const containerId = createdResult.success.containerId
                const started = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            await engine.startProcess(containerId)
                            signal.throwIfAborted()
                            return true
                        },
                        catch: (cause) => mapEngineFailure(cause),
                    })
                )
                if (Result.isFailure(started)) {
                    yield* Effect.promise(() =>
                        engine
                            .removeProcess(containerId, { force: true })
                            .catch(() => undefined)
                    )
                    yield* storeCall(() =>
                        repository.updateProcess(claims, processId, {
                            status: 'failed',
                            containerId,
                            lastError: started.failure.reason,
                            updatedAt: now,
                        })
                    )
                    yield* Effect.promise(() =>
                        recordG04Audit(repository, {
                            claims,
                            action: 'processes.create',
                            resourceType: 'runtime_process',
                            resourceId: processId,
                            outcome: 'failed',
                            reason: started.failure.reason,
                            metadata: redactRowForAudit(row),
                        })
                    )
                    return yield* Effect.fail(started.failure)
                }
                const updated = yield* storeCall(() =>
                    repository.updateProcess(claims, processId, {
                        status: 'running',
                        containerId,
                        lastError: null,
                        updatedAt: now,
                    })
                )
                const finalRow = updated ?? {
                    ...row,
                    status: 'running' as const,
                    containerId,
                    updatedAt: now,
                }
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.create',
                        resourceType: 'runtime_process',
                        resourceId: processId,
                        outcome: 'allowed',
                        metadata: redactRowForAudit(finalRow),
                    })
                )
                yield* Effect.promise(() =>
                    emitInternalEvent(
                        repository,
                        {
                            organizationId: finalRow.organizationId,
                            projectId: finalRow.projectId,
                            environmentId: finalRow.environmentId,
                            environment: finalRow.environment,
                            serviceId: finalRow.serviceId,
                            deploymentId: finalRow.deploymentId,
                            workloadId: finalRow.workloadId,
                            nodeId: finalRow.nodeId,
                        },
                        {
                            eventId: `process:${processId}:started`,
                            type: 'app.process.started',
                            category: 'child',
                            source: 'process',
                            payload: {
                                processId,
                                name: finalRow.name,
                                image: finalRow.image,
                                imageDigest: finalRow.imageDigest,
                            },
                            publishedAt: now,
                        }
                    )
                )
                return toRuntimeProcess(finalRow)
            })
        }

        stopProcess(
            claims: WorkloadAssertionClaims,
            processId: string
        ): Effect.Effect<
            RuntimeProcess,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const row = yield* storeCall(() =>
                    repository.getProcess(claims, processId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.stop',
                        new RuntimeAppG03NotFoundError(
                            'process_not_found',
                            'Process not found'
                        ),
                        processId
                    )
                }
                const containerId = row.containerId
                if (containerId !== null) {
                    const removed = yield* Effect.result(
                        Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                await engine.removeProcess(containerId, {
                                    force: true,
                                })
                                signal.throwIfAborted()
                            },
                            catch: (cause) => mapEngineFailure(cause),
                        })
                    )
                    if (
                        Result.isFailure(removed) &&
                        !(removed.failure instanceof RuntimeAppG03NotFoundError)
                    ) {
                        return yield* Effect.fail(removed.failure)
                    }
                }
                const updated = yield* storeCall(() =>
                    repository.updateProcess(claims, processId, {
                        status: 'stopped',
                        stoppedAt: now,
                        containerId: null,
                        updatedAt: now,
                    })
                )
                const finalRow = updated ?? {
                    ...row,
                    status: 'stopped' as const,
                    stoppedAt: now,
                    containerId: null,
                    updatedAt: now,
                }
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.stop',
                        resourceType: 'runtime_process',
                        resourceId: processId,
                        outcome: 'allowed',
                        metadata: redactRowForAudit(finalRow),
                    })
                )
                yield* Effect.promise(() =>
                    emitInternalEvent(
                        repository,
                        {
                            organizationId: finalRow.organizationId,
                            projectId: finalRow.projectId,
                            environmentId: finalRow.environmentId,
                            environment: finalRow.environment,
                            serviceId: finalRow.serviceId,
                            deploymentId: finalRow.deploymentId,
                            workloadId: finalRow.workloadId,
                            nodeId: finalRow.nodeId,
                        },
                        {
                            eventId: `process:${processId}:stopped:${String(now.getTime())}`,
                            type: 'app.process.stopped',
                            category: 'child',
                            source: 'process',
                            payload: { processId, name: finalRow.name },
                            publishedAt: now,
                        }
                    )
                )
                return toRuntimeProcess(finalRow)
            })
        }

        restartProcess(
            claims: WorkloadAssertionClaims,
            processId: string
        ): Effect.Effect<
            RuntimeProcess,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const row = yield* storeCall(() =>
                    repository.getProcess(claims, processId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.restart',
                        new RuntimeAppG03NotFoundError(
                            'process_not_found',
                            'Process not found'
                        ),
                        processId
                    )
                }
                const policy = yield* storeCall(() =>
                    repository.ensureProcessPolicy(claims)
                )
                if (policy.killSwitch) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.restart',
                        new RuntimeAppG03PreconditionError(
                            'kill_switch_enabled',
                            'Process restart is disabled by the workload kill switch',
                            KILL_SWITCH_DETAILS
                        ),
                        processId
                    )
                }
                const gate = this.hardeningGate(config)
                if (gate !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.restart',
                        gate,
                        processId
                    )
                }
                if (row.containerId !== null) {
                    const removed = yield* Effect.result(
                        Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                await engine.removeProcess(row.containerId!, {
                                    force: true,
                                })
                                signal.throwIfAborted()
                            },
                            catch: (cause) => mapEngineFailure(cause),
                        })
                    )
                    if (
                        Result.isFailure(removed) &&
                        !(removed.failure instanceof RuntimeAppG03NotFoundError)
                    ) {
                        return yield* Effect.fail(removed.failure)
                    }
                }
                const spec = { ...row.spec, Labels: { ...row.spec.Labels } }
                const containerName = containerNameFor(row)
                const createdResult = yield* Effect.result(
                    engineCall(() =>
                        engine.createProcess({ spec, name: containerName })
                    )
                )
                if (Result.isFailure(createdResult)) {
                    yield* Effect.promise(() =>
                        recordG04Audit(repository, {
                            claims,
                            action: 'processes.restart',
                            resourceType: 'runtime_process',
                            resourceId: processId,
                            outcome: 'failed',
                            reason: createdResult.failure.reason,
                            metadata: redactRowForAudit(row),
                        })
                    )
                    return yield* Effect.fail(createdResult.failure)
                }
                const containerId = createdResult.success.containerId
                const started = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            await engine.startProcess(containerId)
                            signal.throwIfAborted()
                            return true
                        },
                        catch: (cause) => mapEngineFailure(cause),
                    })
                )
                if (Result.isFailure(started)) {
                    yield* Effect.promise(() =>
                        engine
                            .removeProcess(containerId, { force: true })
                            .catch(() => undefined)
                    )
                    yield* storeCall(() =>
                        repository.updateProcess(claims, processId, {
                            status: 'failed',
                            containerId,
                            lastError: started.failure.reason,
                            updatedAt: now,
                        })
                    )
                    return yield* Effect.fail(started.failure)
                }
                const ttlMs =
                    row.expiresAt !== null
                        ? row.expiresAt.getTime() - row.createdAt.getTime()
                        : RUNTIME_PROCESS_TTL_DEFAULT_SECONDS * 1000
                const updated = yield* storeCall(() =>
                    repository.updateProcess(claims, processId, {
                        status: 'running',
                        containerId,
                        restartCount: row.restartCount + 1,
                        stoppedAt: null,
                        lastError: null,
                        expiresAt: new Date(now.getTime() + ttlMs),
                        updatedAt: now,
                    })
                )
                const finalRow = updated ?? {
                    ...row,
                    status: 'running' as const,
                    containerId,
                    restartCount: row.restartCount + 1,
                    stoppedAt: null,
                    lastError: null,
                    updatedAt: now,
                }
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.restart',
                        resourceType: 'runtime_process',
                        resourceId: processId,
                        outcome: 'allowed',
                        metadata: redactRowForAudit(finalRow),
                    })
                )
                yield* Effect.promise(() =>
                    emitInternalEvent(
                        repository,
                        {
                            organizationId: finalRow.organizationId,
                            projectId: finalRow.projectId,
                            environmentId: finalRow.environmentId,
                            environment: finalRow.environment,
                            serviceId: finalRow.serviceId,
                            deploymentId: finalRow.deploymentId,
                            workloadId: finalRow.workloadId,
                            nodeId: finalRow.nodeId,
                        },
                        {
                            eventId: `process:${processId}:restarted:${String(finalRow.restartCount)}`,
                            type: 'app.process.restarted',
                            category: 'child',
                            source: 'process',
                            payload: {
                                processId,
                                restartCount: finalRow.restartCount,
                            },
                            publishedAt: now,
                        }
                    )
                )
                return toRuntimeProcess(finalRow)
            })
        }

        logsStream(
            claims: WorkloadAssertionClaims,
            processId: string,
            query: unknown
        ): Effect.Effect<
            AsyncIterableIterator<ProcessLogStreamItem>,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const row = yield* storeCall(() =>
                    repository.getProcess(claims, processId)
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'process_not_found',
                            'Process not found'
                        )
                    )
                }
                const current = yield* this.expireRow(
                    repository,
                    claims,
                    row,
                    now,
                    engine
                )
                const parsed = runtimeProcessLogsQuerySchema.safeParse(
                    query ?? {}
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid process logs query'
                        )
                    )
                }
                const opts = parsed.data
                const afterCursor =
                    opts.after === undefined
                        ? null
                        : decodeProcessLogCursor(opts.after)
                if (opts.after !== undefined && afterCursor === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_cursor',
                            'Malformed process log cursor'
                        )
                    )
                }
                if (current.containerId === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'process_not_running',
                            'Process is not running'
                        )
                    )
                }
                const entries = yield* engineCall(() =>
                    engine.logsProcess(current.containerId!, {
                        tail: opts.tail,
                    })
                )
                const self = this
                void self
                const iterator = entries[Symbol.asyncIterator]
                    ? entries[Symbol.asyncIterator]()
                    : (
                          entries as unknown as AsyncIterable<{
                              readonly at: Date | string
                              readonly stream: 'stdout' | 'stderr'
                              readonly text: string
                          }>
                      )[Symbol.asyncIterator]()
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.logs',
                        resourceType: 'runtime_process',
                        resourceId: processId,
                        outcome: 'allowed',
                        metadata: { tail: opts.tail, limit: opts.limit },
                    })
                )
                let ordinal = 0
                let emitted = 0
                async function* generate(): AsyncGenerator<ProcessLogStreamItem> {
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            const entry = step.value
                            const built = processLogLineFromEntry(
                                processId,
                                entry,
                                ordinal
                            )
                            ordinal += 1
                            if (
                                afterCursor !== null &&
                                compareProcessLogPositions(
                                    built.cursor,
                                    afterCursor
                                ) <= 0
                            ) {
                                continue
                            }
                            if (emitted >= opts.limit) return
                            emitted += 1
                            yield {
                                cursor: built.line.id,
                                line: built.line,
                            }
                        }
                    } finally {
                        await iterator.return?.()
                    }
                }
                const generator = generate()
                const wrapped: AsyncIterableIterator<ProcessLogStreamItem> = {
                    next: () => generator.next(),
                    return: async (value) => {
                        try {
                            await iterator.return?.()
                        } catch {
                            // Best effort cleanup.
                        }
                        return generator.return(
                            value as ProcessLogStreamItem | undefined
                        )
                    },
                    throw: async (error) => generator.throw(error),
                    [Symbol.asyncIterator]() {
                        return this
                    },
                }
                return wrapped
            })
        }

        execProcess(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): Effect.Effect<
            RuntimeProcessExec,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeProcessExecInputSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.exec',
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid process exec input'
                        )
                    )
                }
                const body = parsed.data
                const policy = yield* storeCall(() =>
                    repository.ensureProcessPolicy(claims)
                )
                if (!policy.execEnabled) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.exec',
                        new RuntimeAppG03PreconditionError(
                            'exec_disabled',
                            'Process exec is disabled by workload policy',
                            {
                                dependency: 'process-policy',
                                manualPath:
                                    'Operator → Runtime → workload process policy (enable exec)',
                            }
                        ),
                        body.processId
                    )
                }
                if (policy.execRequiresApproval) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.exec',
                        new RuntimeAppG03PreconditionError(
                            'exec_approval_required',
                            'Process exec requires approval, which is not available in this runtime',
                            {
                                dependency: 'approval-workflow',
                                manualPath:
                                    'Operator → Approvals → process exec approval (approval workflow is not wired)',
                            }
                        ),
                        body.processId
                    )
                }
                const row = yield* storeCall(() =>
                    repository.getProcess(claims, body.processId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.exec',
                        new RuntimeAppG03NotFoundError(
                            'process_not_found',
                            'Process not found'
                        ),
                        body.processId
                    )
                }
                const current = yield* this.expireRow(
                    repository,
                    claims,
                    row,
                    now,
                    engine
                )
                if (
                    current.status !== 'running' ||
                    current.containerId === null
                ) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.exec',
                        new RuntimeAppG03PreconditionError(
                            'process_not_running',
                            'Process is not running'
                        ),
                        body.processId
                    )
                }
                const commandDigest = canonicalCommandDigest(body.command)
                const startedAt = Date.now()
                const result = yield* engineCall(() =>
                    engine.execProcess(current.containerId!, {
                        command: body.command,
                        timeoutMs: body.timeoutMs,
                        maxOutputBytes: body.maxOutputBytes,
                        user: RUNTIME_PROCESS_EXEC_USER,
                    })
                )
                const limited = truncateUtf8Bytes(
                    result.output,
                    body.maxOutputBytes
                )
                const output = redactProcessOutput(limited.text)
                const durationMs = Math.max(
                    0,
                    Math.floor(result.durationMs ?? Date.now() - startedAt)
                )
                const execId = randomId()
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.exec',
                        resourceType: 'runtime_process',
                        resourceId: body.processId,
                        outcome: 'allowed',
                        metadata: {
                            execId,
                            commandDigest,
                            exitCode: result.exitCode,
                            outputBytes: Buffer.byteLength(output, 'utf8'),
                            durationMs,
                            timedOut: result.timedOut,
                        },
                    })
                )
                yield* Effect.promise(() =>
                    emitInternalEvent(
                        repository,
                        {
                            organizationId: current.organizationId,
                            projectId: current.projectId,
                            environmentId: current.environmentId,
                            environment: current.environment,
                            serviceId: current.serviceId,
                            deploymentId: current.deploymentId,
                            workloadId: current.workloadId,
                            nodeId: current.nodeId,
                        },
                        {
                            eventId: `process:${body.processId}:executed:${execId}`,
                            type: 'app.process.executed',
                            category: 'child',
                            source: 'process',
                            payload: {
                                processId: body.processId,
                                commandDigest,
                                exitCode: result.exitCode,
                                outputBytes: Buffer.byteLength(output, 'utf8'),
                                timedOut: result.timedOut,
                            },
                            publishedAt: now,
                        }
                    )
                )
                return {
                    execId,
                    processId: body.processId,
                    exitCode: result.exitCode,
                    output,
                    outputTruncated: result.truncated || limited.truncated,
                    timedOut: result.timedOut,
                    durationMs,
                    commandDigest,
                    auditId: null,
                    executedAt: now.toISOString(),
                }
            })
        }

        runTask(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): Effect.Effect<
            RuntimeProcessTask,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeProcessTaskInputSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.task.run',
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid process task input'
                        )
                    )
                }
                const body = parsed.data
                const policy = yield* storeCall(() =>
                    repository.ensureProcessPolicy(claims)
                )
                if (policy.killSwitch) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.task.run',
                        new RuntimeAppG03PreconditionError(
                            'kill_switch_enabled',
                            'Task execution is disabled by the workload kill switch',
                            KILL_SWITCH_DETAILS
                        )
                    )
                }
                const gate = this.hardeningGate(config)
                if (gate !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.task.run',
                        gate
                    )
                }
                const allowlist = taskAllowlistFor(policy)
                if (!taskCommandAllowed(body.command, allowlist)) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.task.run',
                        new RuntimeAppG03PreconditionError(
                            'command_not_allowed',
                            'Task command is not allowed by workload policy',
                            { allowlist: [...allowlist] }
                        )
                    )
                }
                const deploymentImage = yield* storeCall(() =>
                    repository.workloadImage(claims)
                )
                const resolved =
                    deploymentImage === null
                        ? null
                        : resolveDeploymentImage(deploymentImage)
                if (resolved === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'processes.task.run',
                        new RuntimeAppG03PreconditionError(
                            'image_unavailable',
                            'The workload deployment image is unavailable',
                            {
                                dependency: 'deployment-image',
                                manualPath:
                                    'Operator → Deployments → deploy a digest-pinned image',
                            }
                        )
                    )
                }
                const taskId = randomId()
                const identity = processIdentityFromClaims(claims)
                const commandDigest = canonicalCommandDigest(body.command)
                const expiresAt = new Date(
                    now.getTime() + body.ttlSeconds * 1000
                )
                const row: TaskRecord = {
                    taskId,
                    organizationId: identity.organizationId,
                    projectId: identity.projectId,
                    environmentId: claims.environmentId,
                    environment: identity.environment,
                    serviceId: identity.serviceId,
                    deploymentId: identity.deploymentId,
                    workloadId: identity.workloadId,
                    nodeId: claims.node,
                    image: resolved.image,
                    imageDigest: resolved.imageDigest,
                    command: body.command,
                    commandDigest,
                    status: 'pending',
                    exitCode: null,
                    output: '',
                    outputTruncated: false,
                    timedOut: false,
                    timeoutMs: body.timeoutMs,
                    ttlSeconds: body.ttlSeconds,
                    maxOutputBytes: body.maxOutputBytes,
                    containerId: null,
                    error: null,
                    startedAt: null,
                    finishedAt: null,
                    expiresAt,
                    createdAt: now,
                    updatedAt: now,
                }
                yield* storeCall(() => repository.insertTask(row))
                const running = yield* storeCall(() =>
                    repository.updateTask(claims, taskId, {
                        status: 'running',
                        startedAt: now,
                        updatedAt: now,
                    })
                )
                const current = running ?? {
                    ...row,
                    status: 'running' as const,
                    startedAt: now,
                }
                const spec = buildHardenedProcessSpec({
                    claims,
                    name: `deployer-app-task-${taskId.slice(0, 8)}`,
                    image: `${resolved.image}@${resolved.imageDigest}`,
                    command: body.command,
                    policy,
                    workloadNetworkPrefix: config.workloadNetworkPrefix,
                })
                const result = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await engine.runTask({
                                spec,
                                timeoutMs: body.timeoutMs,
                                maxOutputBytes: body.maxOutputBytes,
                            })
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (cause) => mapEngineFailure(cause),
                    })
                )
                const finishedAt = this.now(config)
                if (Result.isFailure(result)) {
                    yield* storeCall(() =>
                        repository.updateTask(claims, taskId, {
                            status: 'failed',
                            error: result.failure.reason,
                            finishedAt,
                            updatedAt: finishedAt,
                        })
                    )
                    yield* Effect.promise(() =>
                        recordG04Audit(repository, {
                            claims,
                            action: 'processes.task.run',
                            resourceType: 'runtime_task',
                            resourceId: taskId,
                            outcome: 'failed',
                            reason: result.failure.reason,
                            metadata: { commandDigest },
                        })
                    )
                    return yield* Effect.fail(result.failure)
                }
                const runResult = result.success
                if (
                    expiresAt.getTime() <= finishedAt.getTime() &&
                    !runResult.timedOut
                ) {
                    const updated = yield* storeCall(() =>
                        repository.updateTask(claims, taskId, {
                            status: 'failed',
                            error: 'ttl_expired',
                            exitCode: runResult.exitCode,
                            output: redactProcessOutput(
                                truncateUtf8Bytes(
                                    runResult.output,
                                    body.maxOutputBytes
                                ).text
                            ),
                            outputTruncated: runResult.truncated,
                            timedOut: false,
                            containerId: runResult.containerId,
                            finishedAt,
                            updatedAt: finishedAt,
                        })
                    )
                    yield* Effect.promise(() =>
                        recordG04Audit(repository, {
                            claims,
                            action: 'processes.task.run',
                            resourceType: 'runtime_task',
                            resourceId: taskId,
                            outcome: 'failed',
                            reason: 'ttl_expired',
                            metadata: { commandDigest },
                        })
                    )
                    return toRuntimeTask(updated ?? current)
                }
                const limited = truncateUtf8Bytes(
                    runResult.output,
                    body.maxOutputBytes
                )
                const output = redactProcessOutput(limited.text)
                const status: RuntimeProcessTask['status'] = runResult.timedOut
                    ? 'timed_out'
                    : runResult.exitCode === 0
                      ? 'succeeded'
                      : 'failed'
                const updated = yield* storeCall(() =>
                    repository.updateTask(claims, taskId, {
                        status,
                        exitCode: runResult.exitCode,
                        output,
                        outputTruncated:
                            runResult.truncated || limited.truncated,
                        timedOut: runResult.timedOut,
                        containerId: runResult.containerId,
                        error:
                            status === 'timed_out'
                                ? 'timeout'
                                : status === 'failed'
                                  ? `exit_code_${String(runResult.exitCode)}`
                                  : null,
                        finishedAt,
                        updatedAt: finishedAt,
                    })
                )
                const finalRow = updated ?? current
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.task.run',
                        resourceType: 'runtime_task',
                        resourceId: taskId,
                        outcome: 'allowed',
                        metadata: {
                            commandDigest,
                            status,
                            exitCode: runResult.exitCode,
                            outputBytes: Buffer.byteLength(output, 'utf8'),
                            durationMs: runResult.durationMs,
                            timedOut: runResult.timedOut,
                        },
                    })
                )
                yield* Effect.promise(() =>
                    emitInternalEvent(
                        repository,
                        {
                            organizationId: finalRow.organizationId,
                            projectId: finalRow.projectId,
                            environmentId: finalRow.environmentId,
                            environment: finalRow.environment,
                            serviceId: finalRow.serviceId,
                            deploymentId: finalRow.deploymentId,
                            workloadId: finalRow.workloadId,
                            nodeId: finalRow.nodeId,
                        },
                        {
                            eventId: `task:${taskId}:finished`,
                            type: 'app.process.task.ran',
                            category: 'child',
                            source: 'process',
                            payload: {
                                taskId,
                                commandDigest,
                                status,
                                exitCode: runResult.exitCode,
                            },
                            publishedAt: finishedAt,
                        }
                    )
                )
                return toRuntimeTask(finalRow)
            })
        }

        getTask(
            claims: WorkloadAssertionClaims,
            taskId: string
        ): Effect.Effect<
            RuntimeProcessTask,
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const row = yield* storeCall(() =>
                    repository.getTask(claims, taskId)
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'task_not_found',
                            'Task not found'
                        )
                    )
                }
                let current = row
                const active =
                    row.status === 'pending' || row.status === 'running'
                if (
                    active &&
                    row.expiresAt !== null &&
                    row.expiresAt.getTime() <= now.getTime()
                ) {
                    const updated = yield* storeCall(() =>
                        repository.updateTask(claims, taskId, {
                            status: 'failed',
                            error: 'ttl_expired',
                            finishedAt: now,
                            updatedAt: now,
                        })
                    )
                    current = updated ?? {
                        ...row,
                        status: 'failed' as const,
                        error: 'ttl_expired',
                        finishedAt: now,
                        updatedAt: now,
                    }
                }
                yield* Effect.promise(() =>
                    recordG04Audit(repository, {
                        claims,
                        action: 'processes.task.get',
                        resourceType: 'runtime_task',
                        resourceId: taskId,
                        outcome: 'allowed',
                    })
                )
                return toRuntimeTask(current)
            })
        }

        reconcileOrphans(
            nowInput?: Date
        ): Effect.Effect<
            { readonly removed: string[]; readonly expired: number },
            RuntimeAppG03ServiceError,
            RuntimeAppProcessesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = nowInput ?? this.now(config)
                const rows = yield* storeCall(() =>
                    repository.listAllProcessRows()
                )
                const containers = yield* engineCall(() =>
                    engine.listChildProcesses()
                )
                const orphans = selectOrphanProcessContainers(
                    containers,
                    rows,
                    now
                )
                const removed: string[] = []
                for (const container of orphans) {
                    yield* Effect.promise(() =>
                        engine
                            .removeProcess(container.id, { force: true })
                            .catch(() => undefined)
                    )
                    removed.push(container.id)
                    const row = rows.find(
                        (candidate) => candidate.containerId === container.id
                    )
                    if (row !== undefined) {
                        yield* Effect.promise(() =>
                            repository
                                .updateProcess(
                                    {
                                        v: 1,
                                        kind: 'workload-delegation',
                                        aud: 'runtime',
                                        sub: row.workloadId,
                                        serviceId: row.serviceId,
                                        deploymentId: row.deploymentId,
                                        node: row.nodeId,
                                        projectId: row.projectId ?? '',
                                        organizationId: row.organizationId,
                                        environment: row.environment,
                                        environmentId: row.environmentId ?? '',
                                        scopes: [],
                                        act: 'node-agent',
                                        jti: 'gc',
                                        requestId: 'gc',
                                        traceparent: null,
                                        iat: 0,
                                        exp: 0,
                                    },
                                    row.id,
                                    {
                                        status: 'stopped',
                                        stoppedAt: now,
                                        containerId: null,
                                        lastError: 'orphan_reaped',
                                        updatedAt: now,
                                    }
                                )
                                .catch(() => undefined)
                        )
                    }
                }
                let expired = 0
                for (const row of rows) {
                    const active =
                        row.status === 'starting' || row.status === 'running'
                    if (
                        active &&
                        row.expiresAt !== null &&
                        row.expiresAt.getTime() <= now.getTime()
                    ) {
                        expired += 1
                        yield* Effect.promise(() =>
                            repository
                                .updateProcess(
                                    {
                                        v: 1,
                                        kind: 'workload-delegation',
                                        aud: 'runtime',
                                        sub: row.workloadId,
                                        serviceId: row.serviceId,
                                        deploymentId: row.deploymentId,
                                        node: row.nodeId,
                                        projectId: row.projectId ?? '',
                                        organizationId: row.organizationId,
                                        environment: row.environment,
                                        environmentId: row.environmentId ?? '',
                                        scopes: [],
                                        act: 'node-agent',
                                        jti: 'gc',
                                        requestId: 'gc',
                                        traceparent: null,
                                        iat: 0,
                                        exp: 0,
                                    },
                                    row.id,
                                    {
                                        status: 'stopped',
                                        stoppedAt: now,
                                        lastError: 'ttl_expired',
                                        updatedAt: now,
                                    }
                                )
                                .catch(() => undefined)
                        )
                    }
                }
                return { removed, expired }
            })
        }
    }
}
