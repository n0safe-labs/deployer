import { Context, Duration, Effect, Option } from 'effect'

import { decideOverlap, type RunningRun } from '@deployer/capabilities'
import {
    runtimeScheduleActionInputSchema,
    runtimeScheduleCreateInputSchema,
    runtimeScheduleRunsListQuerySchema,
    runtimeScheduleUpdateInputSchema,
    type RuntimeSchedule,
    type RuntimeScheduleRun,
    type RuntimeScheduleRunsList,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    KUBERNETES_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
} from '../schedule-executors/schedule-executor.errors'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03Error,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { emitInternalEvent } from './runtime-app.g04.events'
import {
    recordG04Audit,
    RuntimeAppG04Repository,
    type RuntimeAppG04RepositoryShape,
} from './runtime-app.g04.repository'
import {
    RUNTIME_SCHEDULE_DEFAULT_WORKLOAD_TTL_SECONDS,
    RUNTIME_SCHEDULE_JOB_TIMEOUT_MS,
    RUNTIME_SCHEDULE_MISSED_WINDOW_REASON,
    RUNTIME_SCHEDULE_OVERLAP_SKIP_REASON,
    clampScheduleBatchLimit,
    clampScheduleLeaseMs,
    computeScheduleNextRunAt,
    decodeScheduleRunsCursor,
    encodeScheduleRunsCursor,
    eventScopeFromSchedule,
    jobNameForSchedule,
    randomId,
    resolveDeploymentImage,
    scheduleClaims,
    scheduleJobIdempotencyKey,
    schedulePlacementRefusal,
    scheduleSpecOf,
    toRuntimeSchedule,
    toRuntimeScheduleRun,
    validateScheduleSpec,
    type RuntimeJobRecord,
    type RuntimeScheduleRecord,
    type RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'
import {
    RuntimeAppScheduleExecutorPort,
    type RuntimeAppScheduleDispatchInput,
    type RuntimeAppScheduleDispatchResult,
} from './runtime-app.schedule-executors'

const RUNTIME_SCHEDULE_EXTERNAL_RECONCILE_LIMIT_DEFAULT = 50
const RUNTIME_SCHEDULE_EXTERNAL_RECONCILE_LIMIT_MAX = 500

export type RuntimeAppSchedulesServiceOptions = {
    readonly now?: () => Date
    readonly executorTimeoutMs?: number
    readonly externalReconcileLimit?: number
}

export type RunDueSchedulesOptions = {
    readonly nodeConfigured?: boolean
    readonly leader?: boolean
    readonly workerId?: string
    readonly leaseMs?: number
    readonly batchLimit?: number
    readonly catchUp?: boolean
    readonly executorTimeoutMs?: number
    readonly externalReconcileLimit?: number
}

export type ReconcileExternalRunsResult = {
    readonly checked: number
    readonly enqueued: number
    readonly succeeded: number
    readonly failed: number
    readonly unknown: number
}

export type RuntimeAppSchedulesRequirements =
    RuntimeAppG04Config | RuntimeAppG04Repository

export type RunDueScheduleResult = {
    readonly scheduleId: string
    readonly action: 'run' | 'replace' | 'skip' | 'failed'
    readonly run?: RuntimeScheduleRun
    readonly jobId?: string | null
    readonly reason?: string
}

export type RuntimeAppSchedulesServiceShape = {
    readonly list: (claims: WorkloadAssertionClaims) => Effect.Effect<
        {
            serviceId: string
            deploymentId: string
            environment: string
            schedules: RuntimeSchedule[]
            generatedAt: string
        },
        never,
        RuntimeAppSchedulesRequirements
    >
    readonly get: (
        claims: WorkloadAssertionClaims,
        scheduleId: string
    ) => Effect.Effect<
        RuntimeSchedule,
        RuntimeAppG03NotFoundError | RuntimeAppG03UnavailableError,
        RuntimeAppSchedulesRequirements
    >
    readonly create: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        | RuntimeAppG03ConflictError
        | RuntimeAppG03InvalidArgumentError
        | RuntimeAppG03UnavailableError,
        RuntimeAppSchedulesRequirements
    >
    readonly update: (
        claims: WorkloadAssertionClaims,
        scheduleId: string,
        input: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        | RuntimeAppG03ConflictError
        | RuntimeAppG03InvalidArgumentError
        | RuntimeAppG03NotFoundError
        | RuntimeAppG03UnavailableError,
        RuntimeAppSchedulesRequirements
    >
    readonly delete: (
        claims: WorkloadAssertionClaims,
        scheduleId: string
    ) => Effect.Effect<
        RuntimeSchedule,
        RuntimeAppG03NotFoundError | RuntimeAppG03UnavailableError,
        RuntimeAppSchedulesRequirements
    >
    readonly pause: (
        claims: WorkloadAssertionClaims,
        scheduleId: string,
        input: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        | RuntimeAppG03ConflictError
        | RuntimeAppG03NotFoundError
        | RuntimeAppG03InvalidArgumentError
        | RuntimeAppG03UnavailableError,
        RuntimeAppSchedulesRequirements
    >
    readonly resume: (
        claims: WorkloadAssertionClaims,
        scheduleId: string,
        input: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        | RuntimeAppG03ConflictError
        | RuntimeAppG03NotFoundError
        | RuntimeAppG03InvalidArgumentError
        | RuntimeAppG03UnavailableError,
        RuntimeAppSchedulesRequirements
    >
    readonly runNow: (
        claims: WorkloadAssertionClaims,
        scheduleId: string,
        input: unknown
    ) => Effect.Effect<
        RuntimeScheduleRun,
        RuntimeAppG03ServiceError,
        RuntimeAppSchedulesRequirements
    >
    readonly runs: (
        claims: WorkloadAssertionClaims,
        scheduleId: string,
        query: unknown
    ) => Effect.Effect<
        RuntimeScheduleRunsList,
        RuntimeAppG03ServiceError,
        RuntimeAppSchedulesRequirements
    >
    readonly getRun: (
        claims: WorkloadAssertionClaims,
        scheduleId: string,
        runId: string
    ) => Effect.Effect<
        RuntimeScheduleRun,
        RuntimeAppG03ServiceError,
        RuntimeAppSchedulesRequirements
    >
    readonly runDueSchedules: (
        now?: Date,
        options?: RunDueSchedulesOptions
    ) => Effect.Effect<
        RunDueScheduleResult[],
        RuntimeAppG03ServiceError,
        RuntimeAppSchedulesRequirements
    >
    readonly reconcileExternalRuns: (
        now?: Date,
        options?: { readonly limit?: number }
    ) => Effect.Effect<
        ReconcileExternalRunsResult,
        never,
        RuntimeAppSchedulesRequirements
    >
}

type ScheduleServiceError =
    | RuntimeAppG03ConflictError
    | RuntimeAppG03InvalidArgumentError
    | RuntimeAppG03NotFoundError
    | RuntimeAppG03PreconditionError
    | RuntimeAppG03UnavailableError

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
        catch: () =>
            new RuntimeAppG03UnavailableError('runtime_store_unavailable'),
    })
}

/**
 * In-process claim guard for repositories without `claimDueSchedules`
 * (the in-memory test double). Production uses the transactional FOR UPDATE
 * SKIP LOCKED claim; this keeps concurrent fallback ticks from claiming the
 * same row twice.
 */
const fallbackClaimGuards = new WeakMap<object, Set<string>>()

function fallbackClaimGuard(repository: object): Set<string> {
    const existing = fallbackClaimGuards.get(repository)
    if (existing !== undefined) return existing
    const created = new Set<string>()
    fallbackClaimGuards.set(repository, created)
    return created
}

function clampExternalReconcileLimit(value: number | undefined): number {
    if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value <= 0
    ) {
        return RUNTIME_SCHEDULE_EXTERNAL_RECONCILE_LIMIT_DEFAULT
    }
    return Math.min(
        RUNTIME_SCHEDULE_EXTERNAL_RECONCILE_LIMIT_MAX,
        Math.max(1, value)
    )
}

function placementRefusal(placement: RuntimeScheduleRecord['placement']) {
    const refusal = schedulePlacementRefusal(placement)
    if (refusal === null) return null
    return new RuntimeAppG03PreconditionError(
        'placement_unsupported',
        `Schedule placement '${placement}' is not supported by this runtime`,
        { placement, ...refusal }
    )
}

/** Runtime-app G04 schedules service: persisted schedules, runs, optimistic rowVersion, manual run-now and due-schedule dispatch into runtime_jobs. */
export class RuntimeAppSchedulesService extends Context.Service<
    RuntimeAppSchedulesService,
    RuntimeAppSchedulesServiceShape
>()('runtime/RuntimeAppSchedulesService') {
    static readonly live = class RuntimeAppSchedulesServiceImpl implements RuntimeAppSchedulesServiceShape {
        private readonly nowOverride: (() => Date) | undefined
        private readonly executorTimeoutMs: number
        private readonly externalReconcileLimit: number

        constructor(options: RuntimeAppSchedulesServiceOptions = {}) {
            this.nowOverride = options.now
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime service env fallback for scheduler timeout
            const envRaw = process.env.RUNTIME_APP_SCHEDULE_EXECUTOR_TIMEOUT_MS
            const envParsed = Number(envRaw)
            this.executorTimeoutMs =
                typeof options.executorTimeoutMs === 'number' &&
                Number.isFinite(options.executorTimeoutMs) &&
                options.executorTimeoutMs > 0
                    ? Math.trunc(options.executorTimeoutMs)
                    : Number.isSafeInteger(envParsed) && envParsed > 0
                      ? envParsed
                      : 10_000
             
            const reconcileEnvRaw =
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime service env fallback for reconcile batch size
                process.env.RUNTIME_APP_SCHEDULE_RECONCILE_LIMIT
            const reconcileEnvParsed = Number(reconcileEnvRaw)
            const requested =
                typeof options.externalReconcileLimit === 'number' &&
                Number.isSafeInteger(options.externalReconcileLimit) &&
                options.externalReconcileLimit > 0
                    ? options.externalReconcileLimit
                    : Number.isSafeInteger(reconcileEnvParsed) &&
                        reconcileEnvParsed > 0
                      ? reconcileEnvParsed
                      : RUNTIME_SCHEDULE_EXTERNAL_RECONCILE_LIMIT_DEFAULT
            this.externalReconcileLimit = Math.min(
                RUNTIME_SCHEDULE_EXTERNAL_RECONCILE_LIMIT_MAX,
                Math.max(1, requested)
            )
        }

        private now(config: { readonly now?: () => Date }): Date {
            return (this.nowOverride ?? config.now ?? (() => new Date()))()
        }

        private audit(
            repository: Pick<RuntimeAppG04RepositoryShape, 'recordAudit'>,
            claims: WorkloadAssertionClaims,
            action: string,
            outcome: 'allowed' | 'denied' | 'failed',
            resourceId?: string | null,
            reason?: string | null,
            metadata?: Record<string, unknown> | null
        ): Effect.Effect<void> {
            return Effect.promise(() =>
                recordG04Audit(repository, {
                    claims,
                    action,
                    resourceType: 'runtime_schedule',
                    resourceId: resourceId ?? null,
                    outcome,
                    reason: reason ?? null,
                    metadata: metadata ?? null,
                })
            )
        }

        private loadOwn(
            repository: Pick<RuntimeAppG04RepositoryShape, 'getSchedule'>,
            claims: WorkloadAssertionClaims,
            scheduleId: string
        ): Effect.Effect<
            RuntimeScheduleRecord,
            RuntimeAppG03NotFoundError | RuntimeAppG03UnavailableError
        > {
            return Effect.gen(function* () {
                const row = yield* storeCall(() =>
                    repository.getSchedule(claims, scheduleId)
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'schedule_not_found',
                            'Schedule not found'
                        )
                    )
                }
                return row
            })
        }

        private buildJobRecord(input: {
            readonly schedule: RuntimeScheduleRecord
            readonly image: string
            readonly imageDigest: string
            readonly runId: string
            readonly command: readonly string[]
            readonly trigger: 'manual' | 'schedule'
            readonly now: Date
            readonly scheduledFor: Date | null
        }): RuntimeJobRecord {
            const schedule = input.schedule
            return {
                id: randomId(),
                organizationId: schedule.organizationId,
                projectId: schedule.projectId,
                environmentId: schedule.environmentId,
                environment: schedule.environment,
                serviceId: schedule.serviceId,
                deploymentId: schedule.deploymentId,
                workloadId: schedule.workloadId,
                nodeId: null,
                name: jobNameForSchedule(schedule.name),
                payload: {
                    scheduleId: schedule.id,
                    runId: input.runId,
                    trigger: input.trigger,
                    command: [...input.command],
                    image: input.image,
                    imageDigest: input.imageDigest,
                    scheduledFor: input.scheduledFor?.toISOString() ?? null,
                },
                idempotencyKey:
                    input.scheduledFor === null
                        ? null
                        : scheduleJobIdempotencyKey(
                              schedule.id,
                              input.scheduledFor
                          ),
                status: 'queued',
                attempts: 0,
                maxAttempts: 3,
                timeoutMs: 30_000,
                ttlSeconds: RUNTIME_SCHEDULE_DEFAULT_WORKLOAD_TTL_SECONDS,
                runAt: input.now,
                expiresAt: new Date(
                    input.now.getTime() +
                        RUNTIME_SCHEDULE_DEFAULT_WORKLOAD_TTL_SECONDS * 1000
                ),
                leaseOwner: null,
                leaseExpiresAt: null,
                heartbeatAt: null,
                result: null,
                error: null,
                cancelledAt: null,
                completedAt: null,
                createdAt: input.now,
                updatedAt: input.now,
            }
        }

        list(claims: WorkloadAssertionClaims): Effect.Effect<
            {
                serviceId: string
                deploymentId: string
                environment: string
                schedules: RuntimeSchedule[]
                generatedAt: string
            },
            never,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const rowsResult = yield* Effect.result(
                    storeCall(() => repository.listSchedules(claims))
                )
                const rows =
                    rowsResult._tag === 'Success' ? rowsResult.success : []
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.list',
                    'allowed',
                    null,
                    null,
                    {
                        count: rows.length,
                    }
                )
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    schedules: rows.map(toRuntimeSchedule),
                    generatedAt: now.toISOString(),
                }
            })
        }

        get(
            claims: WorkloadAssertionClaims,
            scheduleId: string
        ): Effect.Effect<
            RuntimeSchedule,
            RuntimeAppG03NotFoundError | RuntimeAppG03UnavailableError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const row = yield* storeCall(() =>
                    repository.getSchedule(claims, scheduleId)
                )
                if (row === null) {
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.get',
                        'denied',
                        scheduleId,
                        'schedule_not_found'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'schedule_not_found',
                            'Schedule not found'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.get',
                    'allowed',
                    scheduleId
                )
                return toRuntimeSchedule(row)
            })
        }

        create(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): Effect.Effect<
            RuntimeSchedule,
            | RuntimeAppG03ConflictError
            | RuntimeAppG03InvalidArgumentError
            | RuntimeAppG03UnavailableError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeScheduleCreateInputSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid schedule create input'
                        )
                    )
                }
                const body = parsed.data
                const valid = validateScheduleSpec({
                    kind: body.kind,
                    expression: body.expression,
                    timezone: body.timezone ?? null,
                })
                if (!valid.ok) {
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.create',
                        'failed',
                        null,
                        valid.reason
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            valid.reason,
                            valid.message
                        )
                    )
                }
                const existing = yield* storeCall(() =>
                    repository.findScheduleByName(claims, body.name)
                )
                if (existing !== null) {
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.create',
                        'denied',
                        existing.id,
                        'name_conflict'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'name_conflict',
                            'A schedule with this name already exists'
                        )
                    )
                }
                const nextRunAt = computeScheduleNextRunAt(
                    {
                        kind: body.kind,
                        expression: body.expression,
                        timezone: body.timezone ?? null,
                    },
                    now
                )
                const row: RuntimeScheduleRecord = {
                    id: randomId(),
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    name: body.name,
                    description: body.description ?? null,
                    kind: body.kind,
                    expression: body.expression,
                    timezone: body.timezone ?? null,
                    overlap: body.overlap,
                    command: body.command,
                    placement: body.placement,
                    enabled: true,
                    rowVersion: 1,
                    pausedAt: null,
                    pausedBy: null,
                    lastRunAt: null,
                    nextRunAt,
                    runCount: 0,
                    dispatchLeaseOwner: null,
                    dispatchLeaseExpiresAt: null,
                    externalClusterId: '',
                    externalNamespace: '',
                    externalDatacenter: '',
                    externalJobName: '',
                    createdBy: claims.sub,
                    createdAt: now,
                    updatedAt: now,
                }
                const insertedResult = yield* Effect.result(
                    storeCall(() => repository.insertSchedule(row))
                )
                if (insertedResult._tag === 'Failure') {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'name_conflict',
                            'A schedule with this name already exists'
                        )
                    )
                }
                const saved = insertedResult.success
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.create',
                    'allowed',
                    saved.id,
                    null,
                    {
                        name: saved.name,
                        kind: saved.kind,
                        placement: saved.placement,
                    }
                )
                return toRuntimeSchedule(saved)
            })
        }

        update(
            claims: WorkloadAssertionClaims,
            scheduleId: string,
            input: unknown
        ): Effect.Effect<
            RuntimeSchedule,
            | RuntimeAppG03ConflictError
            | RuntimeAppG03InvalidArgumentError
            | RuntimeAppG03NotFoundError
            | RuntimeAppG03UnavailableError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeScheduleUpdateInputSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid schedule update input'
                        )
                    )
                }
                const row = yield* this.loadOwn(repository, claims, scheduleId)
                const body = parsed.data
                if (
                    body.rowVersion !== undefined &&
                    body.rowVersion !== row.rowVersion
                ) {
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.update',
                        'denied',
                        scheduleId,
                        'row_version_conflict'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'row_version_conflict',
                            'Schedule was modified concurrently'
                        )
                    )
                }
                const nextName = body.name ?? row.name
                if (nextName !== row.name) {
                    const conflict = yield* storeCall(() =>
                        repository.findScheduleByName(claims, nextName)
                    )
                    if (conflict !== null && conflict.id !== row.id) {
                        return yield* Effect.fail(
                            new RuntimeAppG03ConflictError(
                                'name_conflict',
                                'A schedule with this name already exists'
                            )
                        )
                    }
                }
                const nextKind = body.kind ?? row.kind
                const nextExpression = body.expression ?? row.expression
                const nextTimezone =
                    body.timezone === undefined ? row.timezone : body.timezone
                const expressionChanged =
                    nextKind !== row.kind ||
                    nextExpression !== row.expression ||
                    nextTimezone !== row.timezone
                if (expressionChanged) {
                    const valid = validateScheduleSpec({
                        kind: nextKind,
                        expression: nextExpression,
                        timezone: nextTimezone,
                    })
                    if (!valid.ok) {
                        return yield* Effect.fail(
                            new RuntimeAppG03InvalidArgumentError(
                                valid.reason,
                                valid.message
                            )
                        )
                    }
                }
                const nextEnabled = row.enabled
                const nextRunAt =
                    nextEnabled && (expressionChanged || row.nextRunAt === null)
                        ? computeScheduleNextRunAt(
                              {
                                  kind: nextKind,
                                  expression: nextExpression,
                                  timezone: nextTimezone,
                              },
                              now
                          )
                        : row.nextRunAt
                const nextVersion = row.rowVersion + 1
                const updated = yield* storeCall(() =>
                    repository.updateSchedule(
                        claims,
                        scheduleId,
                        row.rowVersion,
                        {
                            name: nextName,
                            description:
                                body.description === undefined
                                    ? row.description
                                    : body.description,
                            kind: nextKind,
                            expression: nextExpression,
                            timezone: nextTimezone,
                            overlap: body.overlap ?? row.overlap,
                            command: body.command ?? row.command,
                            placement: body.placement ?? row.placement,
                            nextRunAt,
                            rowVersion: nextVersion,
                            updatedAt: now,
                        }
                    )
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'row_version_conflict',
                            'Schedule was modified concurrently'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.update',
                    'allowed',
                    scheduleId
                )
                return toRuntimeSchedule(updated)
            })
        }

        delete(
            claims: WorkloadAssertionClaims,
            scheduleId: string
        ): Effect.Effect<
            RuntimeSchedule,
            RuntimeAppG03NotFoundError | RuntimeAppG03UnavailableError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const deleted = yield* storeCall(() =>
                    repository.deleteSchedule(claims, scheduleId)
                )
                if (deleted === null) {
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.delete',
                        'denied',
                        scheduleId,
                        'schedule_not_found'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'schedule_not_found',
                            'Schedule not found'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.delete',
                    'allowed',
                    scheduleId
                )
                return toRuntimeSchedule(deleted)
            })
        }

        pause(
            claims: WorkloadAssertionClaims,
            scheduleId: string,
            input: unknown
        ): Effect.Effect<
            RuntimeSchedule,
            | RuntimeAppG03ConflictError
            | RuntimeAppG03NotFoundError
            | RuntimeAppG03InvalidArgumentError
            | RuntimeAppG03UnavailableError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeScheduleActionInputSchema.safeParse(
                    input ?? {}
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid schedule action input'
                        )
                    )
                }
                const row = yield* this.loadOwn(repository, claims, scheduleId)
                if (
                    parsed.data.rowVersion !== undefined &&
                    parsed.data.rowVersion !== row.rowVersion
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'row_version_conflict',
                            'Schedule was modified concurrently'
                        )
                    )
                }
                const updated = yield* storeCall(() =>
                    repository.updateSchedule(
                        claims,
                        scheduleId,
                        row.rowVersion,
                        {
                            enabled: false,
                            pausedAt: now,
                            pausedBy: claims.sub,
                            nextRunAt: null,
                            rowVersion: row.rowVersion + 1,
                            updatedAt: now,
                        }
                    )
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'row_version_conflict',
                            'Schedule was modified concurrently'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.pause',
                    'allowed',
                    scheduleId
                )
                return toRuntimeSchedule(updated)
            })
        }

        resume(
            claims: WorkloadAssertionClaims,
            scheduleId: string,
            input: unknown
        ): Effect.Effect<
            RuntimeSchedule,
            | RuntimeAppG03ConflictError
            | RuntimeAppG03NotFoundError
            | RuntimeAppG03InvalidArgumentError
            | RuntimeAppG03UnavailableError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeScheduleActionInputSchema.safeParse(
                    input ?? {}
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid schedule action input'
                        )
                    )
                }
                const row = yield* this.loadOwn(repository, claims, scheduleId)
                if (
                    parsed.data.rowVersion !== undefined &&
                    parsed.data.rowVersion !== row.rowVersion
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'row_version_conflict',
                            'Schedule was modified concurrently'
                        )
                    )
                }
                const nextRunAt = computeScheduleNextRunAt(
                    {
                        kind: row.kind,
                        expression: row.expression,
                        timezone: row.timezone,
                    },
                    now
                )
                const updated = yield* storeCall(() =>
                    repository.updateSchedule(
                        claims,
                        scheduleId,
                        row.rowVersion,
                        {
                            enabled: true,
                            pausedAt: null,
                            pausedBy: null,
                            nextRunAt,
                            rowVersion: row.rowVersion + 1,
                            updatedAt: now,
                        }
                    )
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'row_version_conflict',
                            'Schedule was modified concurrently'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.resume',
                    'allowed',
                    scheduleId
                )
                return toRuntimeSchedule(updated)
            })
        }

        private baseRunRecord(
            row: RuntimeScheduleRecord,
            now: Date,
            input: {
                readonly id: string
                readonly trigger: 'manual' | 'schedule'
                readonly actorType: 'workload' | 'scheduler'
                readonly actorId: string | null
                readonly scheduledFor: Date | null
            }
        ): RuntimeScheduleRunRecord {
            return {
                id: input.id,
                scheduleId: row.id,
                organizationId: row.organizationId,
                serviceId: row.serviceId,
                deploymentId: row.deploymentId,
                environment: row.environment,
                trigger: input.trigger,
                actorType: input.actorType,
                actorId: input.actorId,
                status: 'enqueued',
                jobId: null,
                scheduledFor: input.scheduledFor,
                startedAt: null,
                finishedAt: null,
                error: null,
                externalProvider: null,
                externalClusterId: '',
                externalNamespace: '',
                externalName: null,
                externalUid: null,
                externalStatus: null,
                specHash: null,
                refusalCode: null,
                dependency: null,
                manualPath: null,
                createdAt: now,
                updatedAt: now,
            }
        }

        private failureFields(error: RuntimeAppG03ServiceError): {
            readonly reason: string
            readonly refusalCode: string
            readonly dependency: string | null
            readonly manualPath: string | null
        } {
            const record = error as unknown as {
                readonly reason?: unknown
                readonly details?: Record<string, unknown>
            }
            const details = record.details ?? {}
            const reason =
                typeof record.reason === 'string' && record.reason.length > 0
                    ? record.reason
                    : 'runtime_store_unavailable'
            return {
                reason,
                refusalCode:
                    typeof details.code === 'string' ? details.code : reason,
                dependency:
                    typeof details.dependency === 'string'
                        ? details.dependency
                        : null,
                manualPath:
                    typeof details.manualPath === 'string'
                        ? details.manualPath
                        : null,
            }
        }

        private emitScheduleEvent(
            repository: Pick<RuntimeAppG04RepositoryShape, 'insertEvent'>,
            row: RuntimeScheduleRecord,
            input: {
                readonly runId: string
                readonly type: string
                readonly now: Date
                readonly payload?: Record<string, unknown>
            }
        ): Effect.Effect<void> {
            return Effect.promise(() =>
                emitInternalEvent(repository, eventScopeFromSchedule(row), {
                    eventId: `schedule:${row.id}:run:${input.runId}:${input.type}`,
                    type: input.type,
                    category: 'schedule',
                    source: 'schedule',
                    payload: {
                        scheduleId: row.id,
                        runId: input.runId,
                        ...(input.payload ?? {}),
                    },
                    publishedAt: input.now,
                })
            ).pipe(Effect.asVoid)
        }

        private bumpRunNowSchedule(
            repository: Pick<RuntimeAppG04RepositoryShape, 'updateSchedule'>,
            claims: WorkloadAssertionClaims,
            row: RuntimeScheduleRecord,
            now: Date
        ): Effect.Effect<void> {
            return Effect.promise(() =>
                repository
                    .updateSchedule(claims, row.id, row.rowVersion, {
                        lastRunAt: now,
                        runCount: row.runCount + 1,
                        rowVersion: row.rowVersion + 1,
                        updatedAt: now,
                    })
                    .then(() => undefined)
                    .catch(() => undefined)
            )
        }

        private dispatchExternal(
            row: RuntimeScheduleRecord,
            input: {
                readonly runId: string
                readonly scheduledFor: Date
                readonly image: string
                readonly imageDigest: string
                readonly command: readonly string[]
                readonly claims: WorkloadAssertionClaims
            },
            timeoutMs: number
        ): Effect.Effect<
            | {
                  readonly kind: 'ok'
                  readonly result: RuntimeAppScheduleDispatchResult
              }
            | { readonly kind: 'unavailable' }
            | {
                  readonly kind: 'failed'
                  readonly error: RuntimeAppG03ServiceError
              }
        > {
            return Effect.gen({ self: this }, function* () {
                const portOption = yield* Effect.serviceOption(
                    RuntimeAppScheduleExecutorPort
                )
                if (Option.isNone(portOption)) {
                    return { kind: 'unavailable' as const }
                }
                const provider =
                    row.placement === 'kubernetes' ? 'kubernetes' : 'nomad'
                const manualPath =
                    provider === 'kubernetes'
                        ? KUBERNETES_MANUAL_PATH
                        : NOMAD_MANUAL_PATH
                const dependency =
                    provider === 'kubernetes' ? 'kubernetes-api' : 'nomad-api'
                const timeoutError = new RuntimeAppG03UnavailableError(
                    'schedule_executor_timeout',
                    `Schedule executor timed out after ${String(timeoutMs)}ms`,
                    {
                        code: 'schedule_executor_timeout',
                        provider,
                        retryable: true,
                        dependency,
                        manualPath,
                    }
                )
                const dispatchInput: RuntimeAppScheduleDispatchInput = {
                    schedule: row,
                    runId: input.runId,
                    scheduledFor: input.scheduledFor,
                    claims: input.claims,
                    image: input.image,
                    imageDigest: input.imageDigest,
                    command: input.command,
                    timeoutMs: RUNTIME_SCHEDULE_JOB_TIMEOUT_MS,
                    ttlSeconds: RUNTIME_SCHEDULE_DEFAULT_WORKLOAD_TTL_SECONDS,
                }
                const outcome = yield* Effect.result(
                    portOption.value.dispatch(dispatchInput).pipe(
                        Effect.timeoutOrElse({
                            duration: Duration.millis(timeoutMs),
                            orElse: () => Effect.fail(timeoutError),
                        }),
                        Effect.catch((error: unknown) =>
                            Effect.fail(
                                error instanceof RuntimeAppG03Error
                                    ? error
                                    : new RuntimeAppG03UnavailableError(
                                          'schedule_executor_upstream_failed',
                                          error instanceof Error
                                              ? error.message
                                              : 'Schedule executor failed',
                                          {
                                              code: 'upstream_failed',
                                              provider,
                                              operation: 'dispatch',
                                              status: null,
                                              retryable: true,
                                              dependency,
                                              manualPath,
                                          }
                                      )
                            )
                        )
                    )
                )
                if (outcome._tag === 'Success') {
                    return { kind: 'ok' as const, result: outcome.success }
                }
                return {
                    kind: 'failed' as const,
                    error: outcome.failure,
                }
            })
        }

        private findExistingRunBySlot(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeScheduleRecord,
            slot: Date
        ): Effect.Effect<
            RuntimeScheduleRunRecord | null,
            RuntimeAppG03UnavailableError
        > {
            return Effect.gen({ self: this }, function* () {
                if (repository.findScheduleRunBySlot !== undefined) {
                    return yield* storeCall(() => {
                        if (repository.findScheduleRunBySlot === undefined) {
                            return Promise.reject(
                                new Error('findScheduleRunBySlot unavailable')
                            )
                        }
                        return repository.findScheduleRunBySlot(row.id, slot)
                    })
                }
                const claims = scheduleClaims(row)
                const runs = yield* storeCall(() =>
                    repository.listScheduleRuns(claims, row.id, {
                        limit: 1000,
                        offset: 0,
                    })
                )
                return (
                    runs.find(
                        (run) =>
                            run.scheduledFor !== null &&
                            run.scheduledFor.getTime() === slot.getTime()
                    ) ?? null
                )
            })
        }

        private insertRunIdempotent(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeScheduleRecord,
            runRow: RuntimeScheduleRunRecord,
            slot: Date | null
        ): Effect.Effect<
            {
                readonly run: RuntimeScheduleRunRecord
                readonly inserted: boolean
            },
            RuntimeAppG03UnavailableError
        > {
            return Effect.gen({ self: this }, function* () {
                if (slot !== null) {
                    const existing = yield* this.findExistingRunBySlot(
                        repository,
                        row,
                        slot
                    )
                    if (existing !== null) {
                        return { run: existing, inserted: false }
                    }
                }
                const inserted = yield* Effect.result(
                    storeCall(() => repository.insertScheduleRun(runRow))
                )
                if (inserted._tag === 'Success') {
                    return { run: inserted.success, inserted: true }
                }
                if (slot !== null) {
                    const existing = yield* this.findExistingRunBySlot(
                        repository,
                        row,
                        slot
                    )
                    if (existing !== null) {
                        return { run: existing, inserted: false }
                    }
                }
                return yield* Effect.fail(inserted.failure)
            })
        }

        private advanceSchedule(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeScheduleRecord,
            patch: Partial<RuntimeScheduleRecord>
        ): Effect.Effect<
            RuntimeScheduleRecord,
            RuntimeAppG03ConflictError | RuntimeAppG03UnavailableError
        > {
            return Effect.gen({ self: this }, function* () {
                const updated = yield* storeCall(() =>
                    repository.updateSchedule(null, row.id, row.rowVersion, {
                        ...patch,
                        rowVersion: row.rowVersion + 1,
                    })
                )
                if (updated !== null) return updated
                yield* this.audit(
                    repository,
                    scheduleClaims(row),
                    'schedules.advance',
                    'failed',
                    row.id,
                    'schedule_advance_conflict',
                    {
                        expectedRowVersion: row.rowVersion,
                        nextRunAt: patch.nextRunAt?.toISOString() ?? null,
                    }
                )
                return yield* Effect.fail(
                    new RuntimeAppG03ConflictError(
                        'schedule_advance_conflict',
                        'Schedule was modified concurrently'
                    )
                )
            })
        }

        private claimDueSchedules(
            repository: RuntimeAppG04RepositoryShape,
            workerId: string,
            now: Date,
            leaseMs: number,
            limit: number
        ): Effect.Effect<
            RuntimeScheduleRecord[],
            RuntimeAppG03UnavailableError
        > {
            return Effect.gen({ self: this }, function* () {
                if (repository.claimDueSchedules !== undefined) {
                    return yield* storeCall(() => {
                        if (repository.claimDueSchedules === undefined) {
                            return Promise.reject(
                                new Error('claimDueSchedules unavailable')
                            )
                        }
                        return repository.claimDueSchedules({
                            workerId,
                            now,
                            leaseMs,
                            limit,
                        })
                    })
                }
                const guard = fallbackClaimGuard(repository)
                const due = yield* storeCall(() =>
                    repository.listDueSchedules(now)
                )
                const eligible = due
                    .filter((row) => {
                        if (!row.enabled) return false
                        if (guard.has(row.id)) return false
                        const slot =
                            row.nextRunAt ??
                            computeScheduleNextRunAt(
                                scheduleSpecOf(row),
                                row.lastRunAt ?? row.createdAt
                            )
                        if (slot === null || slot.getTime() > now.getTime()) {
                            return false
                        }
                        const owner = row.dispatchLeaseOwner ?? null
                        if (owner === null) return true
                        const expires = row.dispatchLeaseExpiresAt ?? null
                        return (
                            expires !== null &&
                            expires.getTime() <= now.getTime()
                        )
                    })
                    .sort(
                        (left, right) =>
                            (left.nextRunAt?.getTime() ?? 0) -
                            (right.nextRunAt?.getTime() ?? 0)
                    )
                    .slice(0, limit)
                const leaseExpiresAt = new Date(now.getTime() + leaseMs)
                const claimed: RuntimeScheduleRecord[] = []
                for (const row of eligible) {
                    if (guard.has(row.id)) continue
                    guard.add(row.id)
                    const outcome = yield* Effect.result(
                        storeCall(() =>
                            repository.updateSchedule(
                                null,
                                row.id,
                                row.rowVersion,
                                {
                                    dispatchLeaseOwner: workerId,
                                    dispatchLeaseExpiresAt: leaseExpiresAt,
                                    rowVersion: row.rowVersion + 1,
                                    updatedAt: now,
                                }
                            )
                        )
                    )
                    if (outcome._tag === 'Failure') {
                        guard.delete(row.id)
                        return yield* Effect.fail(outcome.failure)
                    }
                    if (outcome.success === null) {
                        guard.delete(row.id)
                        continue
                    }
                    claimed.push(outcome.success)
                }
                return claimed
            })
        }

        private releaseScheduleLease(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeScheduleRecord,
            workerId: string
        ): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                if (repository.releaseScheduleLease !== undefined) {
                    yield* Effect.tryPromise(() => {
                        if (repository.releaseScheduleLease === undefined) {
                            return Promise.reject(
                                new Error('releaseScheduleLease unavailable')
                            )
                        }
                        return repository.releaseScheduleLease(
                            row.id,
                            workerId
                        )
                    }).pipe(Effect.ignore)
                    return
                }
                const guard = fallbackClaimGuard(repository)
                yield* Effect.tryPromise(async () => {
                    try {
                        const current = await repository.getSchedule(
                            scheduleClaims(row),
                            row.id
                        )
                        if (
                            current !== null &&
                            (current.dispatchLeaseOwner ?? null) === workerId
                        ) {
                            await repository.updateSchedule(
                                null,
                                row.id,
                                current.rowVersion,
                                {
                                    dispatchLeaseOwner: null,
                                    dispatchLeaseExpiresAt: null,
                                }
                            )
                        }
                    } catch {
                        // Best effort release; lease expiry reclaims it.
                    } finally {
                        guard.delete(row.id)
                    }
                }).pipe(Effect.ignore)
            })
        }

        private reconcileActiveRuns(
            repository: RuntimeAppG04RepositoryShape,
            active: readonly RuntimeScheduleRunRecord[],
            now: Date
        ): Effect.Effect<RunningRun[], RuntimeAppG03UnavailableError> {
            return Effect.gen({ self: this }, function* () {
                const running: RunningRun[] = []
                for (const run of active) {
                    if (run.jobId === null) {
                        running.push({
                            id: run.id,
                            startedAt: run.startedAt ?? run.createdAt,
                        })
                        continue
                    }
                    const jobId = run.jobId
                    const job = yield* storeCall(() =>
                        repository.getJobById(jobId)
                    )
                    if (job === null) {
                        yield* Effect.result(
                            storeCall(() =>
                                repository.updateScheduleRun(run.id, {
                                    status: 'failed',
                                    finishedAt: now,
                                    error: run.error ?? 'job_missing',
                                    updatedAt: now,
                                })
                            )
                        )
                        continue
                    }
                    if (job.status === 'completed') {
                        yield* Effect.result(
                            storeCall(() =>
                                repository.updateScheduleRun(run.id, {
                                    status: 'succeeded',
                                    startedAt:
                                        run.startedAt ??
                                        job.heartbeatAt ??
                                        job.updatedAt,
                                    finishedAt: job.completedAt ?? now,
                                    error: null,
                                    updatedAt: now,
                                })
                            )
                        )
                        continue
                    }
                    if (job.status === 'failed' || job.status === 'cancelled') {
                        yield* Effect.result(
                            storeCall(() =>
                                repository.updateScheduleRun(run.id, {
                                    status: 'failed',
                                    finishedAt:
                                        job.completedAt ??
                                        job.cancelledAt ??
                                        now,
                                    error:
                                        job.error ??
                                        (job.status === 'cancelled'
                                            ? 'job_cancelled'
                                            : 'job_failed'),
                                    updatedAt: now,
                                })
                            )
                        )
                        continue
                    }
                    running.push({
                        id: run.id,
                        startedAt: run.startedAt ?? run.createdAt,
                    })
                }
                return running
            })
        }

        private reconcileExternalRunsForRepository(
            repository: RuntimeAppG04RepositoryShape,
            now: Date,
            limit: number
        ): Effect.Effect<ReconcileExternalRunsResult> {
            return Effect.gen({ self: this }, function* () {
                const summary = {
                    checked: 0,
                    enqueued: 0,
                    succeeded: 0,
                    failed: 0,
                    unknown: 0,
                }
                if (repository.listExternalScheduleRuns === undefined) {
                    return summary
                }
                const portOption = yield* Effect.serviceOption(
                    RuntimeAppScheduleExecutorPort
                )
                if (Option.isNone(portOption)) return summary
                const port = portOption.value
                if (typeof port.reconcileRun !== 'function') return summary
                const listed = yield* Effect.result(
                    storeCall(() => {
                        if (repository.listExternalScheduleRuns === undefined) {
                            return Promise.reject(
                                new Error(
                                    'listExternalScheduleRuns unavailable'
                                )
                            )
                        }
                        return repository.listExternalScheduleRuns({ limit })
                    })
                )
                if (listed._tag === 'Failure') {
                    yield* Effect.logWarning(
                        `runtime-app schedule external reconcile list failed: ${this.failureFields(listed.failure).reason}`
                    )
                    return summary
                }
                for (const pair of listed.success.slice(0, limit)) {
                    summary.checked += 1
                    const { schedule, run } = pair
                    const provider = run.externalProvider ?? schedule.placement
                    const outcome = yield* Effect.result(
                        Effect.suspend(() =>
                            port.reconcileRun({ schedule, run })
                        )
                    )
                    if (outcome._tag === 'Failure') {
                        summary.unknown += 1
                        const fields = this.failureFields(outcome.failure)
                        const persisted = yield* Effect.result(
                            storeCall(() =>
                                repository.updateScheduleRun(run.id, {
                                    status: 'enqueued',
                                    externalStatus: 'unknown',
                                    error: fields.reason,
                                    refusalCode: fields.refusalCode,
                                    dependency: fields.dependency,
                                    manualPath: fields.manualPath,
                                    updatedAt: now,
                                })
                            )
                        )
                        if (persisted._tag === 'Failure') {
                            yield* Effect.logWarning(
                                `runtime-app schedule external reconcile update failed for run ${run.id}: ${this.failureFields(persisted.failure).reason}`
                            )
                        }
                        yield* this.audit(
                            repository,
                            scheduleClaims(schedule),
                            'schedules.run_sync',
                            'denied',
                            schedule.id,
                            fields.reason,
                            {
                                runId: run.id,
                                provider,
                                externalName:
                                    run.externalName ??
                                    schedule.externalJobName,
                                externalStatus: 'unknown',
                                refusalCode: fields.refusalCode,
                                dependency: fields.dependency,
                                manualPath: fields.manualPath,
                            }
                        )
                        continue
                    }
                    const result = outcome.success
                    if (result.status === 'enqueued') {
                        summary.enqueued += 1
                        const persisted = yield* Effect.result(
                            storeCall(() =>
                                repository.updateScheduleRun(run.id, {
                                    status: 'enqueued',
                                    externalStatus: result.externalStatus,
                                    error: null,
                                    refusalCode: null,
                                    dependency: null,
                                    manualPath: null,
                                    updatedAt: now,
                                })
                            )
                        )
                        if (persisted._tag === 'Failure') {
                            yield* Effect.logWarning(
                                `runtime-app schedule external reconcile update failed for run ${run.id}: ${this.failureFields(persisted.failure).reason}`
                            )
                        }
                        continue
                    }
                    const failed = result.status === 'failed'
                    const error = failed
                        ? (result.error ?? 'external_job_failed')
                        : null
                    const persisted = yield* Effect.result(
                        storeCall(() =>
                            repository.updateScheduleRun(run.id, {
                                status: result.status,
                                finishedAt: now,
                                error,
                                externalStatus: result.externalStatus,
                                refusalCode: null,
                                dependency: null,
                                manualPath: null,
                                updatedAt: now,
                            })
                        )
                    )
                    if (persisted._tag === 'Failure') {
                        yield* Effect.logWarning(
                            `runtime-app schedule external reconcile update failed for run ${run.id}: ${this.failureFields(persisted.failure).reason}`
                        )
                        continue
                    }
                    if (failed) summary.failed += 1
                    else summary.succeeded += 1
                    yield* this.audit(
                        repository,
                        scheduleClaims(schedule),
                        'schedules.run_sync',
                        'allowed',
                        schedule.id,
                        null,
                        {
                            runId: run.id,
                            status: result.status,
                            provider,
                            externalName:
                                run.externalName ??
                                schedule.externalJobName,
                            externalStatus: result.externalStatus,
                            error,
                        }
                    )
                    yield* this.emitScheduleEvent(repository, schedule, {
                        runId: run.id,
                        type: failed
                            ? 'app.schedule.run.failed'
                            : 'app.schedule.run.succeeded',
                        now,
                        payload: {
                            trigger: run.trigger,
                            provider,
                            externalName:
                                run.externalName ??
                                schedule.externalJobName,
                            externalStatus: result.externalStatus,
                            ...(failed ? { reason: error, error } : {}),
                        },
                    })
                }
                return summary
            })
        }

        reconcileExternalRuns(
            nowInput?: Date,
            options?: { readonly limit?: number }
        ): Effect.Effect<
            ReconcileExternalRunsResult,
            never,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = nowInput ?? this.now(config)
                const limit =
                    options?.limit !== undefined
                        ? clampExternalReconcileLimit(options.limit)
                        : this.externalReconcileLimit
                return yield* this.reconcileExternalRunsForRepository(
                    repository,
                    now,
                    limit
                )
            })
        }

        private cancelJobForReplace(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeScheduleRecord,
            jobId: string,
            now: Date
        ): Effect.Effect<void, RuntimeAppG03UnavailableError> {
            return Effect.gen({ self: this }, function* () {
                const claims = scheduleClaims(row)
                if (repository.cancelJobIfActive !== undefined) {
                    yield* storeCall(() => {
                        if (repository.cancelJobIfActive === undefined) {
                            return Promise.reject(
                                new Error('cancelJobIfActive unavailable')
                            )
                        }
                        return repository.cancelJobIfActive({
                            jobId,
                            claims,
                            now,
                        })
                    })
                    return
                }
                const job = yield* storeCall(() => repository.getJobById(jobId))
                if (
                    job === null ||
                    (job.status !== 'queued' && job.status !== 'leased')
                ) {
                    return
                }
                if (repository.updateJobIfStatus !== undefined) {
                    yield* storeCall(() => {
                        if (repository.updateJobIfStatus === undefined) {
                            return Promise.reject(
                                new Error('updateJobIfStatus unavailable')
                            )
                        }
                        return repository.updateJobIfStatus({
                            jobId,
                            claims,
                            allowedStatuses: ['queued', 'leased'],
                            patch: {
                                status: 'cancelled',
                                cancelledAt: now,
                                leaseOwner: null,
                                leaseExpiresAt: null,
                                updatedAt: now,
                            },
                        })
                    })
                } else {
                    yield* storeCall(() =>
                        repository.updateJob(null, jobId, {
                            status: 'cancelled',
                            cancelledAt: now,
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            updatedAt: now,
                        })
                    )
                }
                yield* storeCall(() =>
                    repository.markOpenAttempts(jobId, {
                        status: 'stale',
                        finishedAt: now,
                        error: 'replaced_by_overlap',
                    })
                )
            })
        }

        private existingRunResult(
            scheduleId: string,
            run: RuntimeScheduleRunRecord
        ): RunDueScheduleResult {
            if (run.status === 'failed') {
                return {
                    scheduleId,
                    action: 'failed',
                    reason: run.error ?? 'failed',
                    jobId: run.jobId,
                    run: toRuntimeScheduleRun(run),
                }
            }
            if (run.status === 'skipped') {
                return {
                    scheduleId,
                    action: 'skip',
                    reason: run.error ?? 'skipped',
                    jobId: run.jobId,
                    run: toRuntimeScheduleRun(run),
                }
            }
            return {
                scheduleId,
                action: 'run',
                jobId: run.jobId,
                run: toRuntimeScheduleRun(run),
            }
        }

        private storeFailedDueRun(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeScheduleRecord,
            now: Date,
            input: {
                readonly dueSlot: Date
                readonly targetNext: Date | null
                readonly failure: {
                    readonly reason: string
                    readonly refusalCode: string
                    readonly dependency: string | null
                    readonly manualPath: string | null
                }
                readonly placementFailure?: boolean
                readonly startedAt?: Date | null
                readonly externalProvider?: 'kubernetes' | 'nomad' | null
                readonly externalClusterId?: string
                readonly externalNamespace?: string
            }
        ): Effect.Effect<
            RunDueScheduleResult,
            RuntimeAppG03ConflictError | RuntimeAppG03UnavailableError
        > {
            return Effect.gen({ self: this }, function* () {
                const runId = randomId()
                const base = this.baseRunRecord(row, now, {
                    id: runId,
                    trigger: 'schedule',
                    actorType: 'scheduler',
                    actorId: null,
                    scheduledFor: input.dueSlot,
                })
                const runRow: RuntimeScheduleRunRecord = {
                    ...base,
                    status: 'failed',
                    startedAt: input.startedAt ?? null,
                    finishedAt: now,
                    error: input.failure.reason,
                    refusalCode: input.failure.refusalCode,
                    dependency: input.failure.dependency,
                    manualPath: input.failure.manualPath,
                    externalProvider: input.externalProvider ?? null,
                    externalClusterId: input.externalClusterId ?? '',
                    externalNamespace: input.externalNamespace ?? '',
                }
                const inserted = yield* this.insertRunIdempotent(
                    repository,
                    row,
                    runRow,
                    input.dueSlot
                )
                if (!inserted.inserted) {
                    return this.existingRunResult(row.id, inserted.run)
                }
                yield* this.advanceSchedule(repository, row, {
                    nextRunAt: input.targetNext,
                    updatedAt: now,
                }).pipe(Effect.asVoid)
                const claims = scheduleClaims(row)
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.run_due',
                    'failed',
                    row.id,
                    input.failure.reason,
                    {
                        runId: inserted.run.id,
                        trigger: 'schedule',
                        placement: row.placement,
                        refusalCode: input.failure.refusalCode,
                        dependency: input.failure.dependency,
                        manualPath: input.failure.manualPath,
                        scheduledFor: input.dueSlot.toISOString(),
                    }
                )
                yield* this.emitScheduleEvent(repository, row, {
                    runId: inserted.run.id,
                    type: 'app.schedule.run.failed',
                    now,
                    payload: {
                        trigger: 'schedule',
                        reason: input.failure.reason,
                        refusalCode: input.failure.refusalCode,
                        dependency: input.failure.dependency,
                        manualPath: input.failure.manualPath,
                        placement: row.placement,
                        scheduledFor: input.dueSlot.toISOString(),
                    },
                })
                return {
                    scheduleId: row.id,
                    action: 'failed',
                    reason: input.failure.reason,
                    jobId: null,
                    run: toRuntimeScheduleRun(inserted.run),
                }
            })
        }

        private processDueOccurrence(
            repository: RuntimeAppG04RepositoryShape,
            row: RuntimeScheduleRecord,
            input: {
                readonly dueSlot: Date
                readonly targetNext: Date | null
                readonly now: Date
                readonly executorTimeoutMs: number
            }
        ): Effect.Effect<
            RunDueScheduleResult,
            RuntimeAppG03ConflictError | RuntimeAppG03UnavailableError
        > {
            return Effect.gen({ self: this }, function* () {
                const scheduleRow = row
                const dueSlot = input.dueSlot
                const targetNext = input.targetNext
                const now = input.now
                const claims = scheduleClaims(scheduleRow)
                const deploymentImage = yield* storeCall(() =>
                    repository.workloadImage(claims)
                )
                const resolved =
                    deploymentImage === null
                        ? null
                        : resolveDeploymentImage(deploymentImage)
                if (resolved === null) {
                    return yield* this.storeFailedDueRun(
                        repository,
                        scheduleRow,
                        now,
                        {
                            dueSlot,
                            targetNext,
                            failure: {
                                reason: 'image_unavailable',
                                refusalCode: 'image_unavailable',
                                dependency: 'deployment-image',
                                manualPath:
                                    'Operator → Deployments → deploy a digest-pinned image',
                            },
                            externalProvider:
                                scheduleRow.placement === 'docker'
                                    ? null
                                    : scheduleRow.placement,
                            externalClusterId:
                                scheduleRow.externalClusterId,
                            externalNamespace:
                                scheduleRow.externalNamespace,
                        }
                    )
                }

                if (scheduleRow.placement === 'docker') {
                    const candidateRunId = randomId()
                    const idempotencyKey = scheduleJobIdempotencyKey(
                        scheduleRow.id,
                        dueSlot
                    )
                    const existingJobOutcome = yield* Effect.result(
                        storeCall(() =>
                            repository.findJobByIdempotencyKey(
                                claims,
                                idempotencyKey
                            )
                        )
                    )
                    if (existingJobOutcome._tag === 'Failure') {
                        return yield* Effect.fail(existingJobOutcome.failure)
                    }
                    let job: RuntimeJobRecord | null =
                        existingJobOutcome.success
                    if (job === null) {
                        const newJob = this.buildJobRecord({
                            schedule: scheduleRow,
                            image: resolved.image,
                            imageDigest: resolved.imageDigest,
                            runId: candidateRunId,
                            command: scheduleRow.command,
                            trigger: 'schedule',
                            now,
                            scheduledFor: dueSlot,
                        })
                        const insertOutcome = yield* Effect.result(
                            storeCall(() => repository.insertJob(newJob))
                        )
                        if (insertOutcome._tag === 'Failure') {
                            const found = yield* storeCall(() =>
                                repository.findJobByIdempotencyKey(
                                    claims,
                                    idempotencyKey
                                )
                            )
                            if (found === null) {
                                return yield* Effect.fail(insertOutcome.failure)
                            }
                            job = found
                        } else {
                            job = insertOutcome.success
                        }
                    }
                    const reusedRunId =
                        typeof job.payload.runId === 'string' &&
                        job.payload.runId.length > 0
                            ? job.payload.runId
                            : candidateRunId
                    const base = this.baseRunRecord(scheduleRow, now, {
                        id: reusedRunId,
                        trigger: 'schedule',
                        actorType: 'scheduler',
                        actorId: null,
                        scheduledFor: dueSlot,
                    })
                    const runRow: RuntimeScheduleRunRecord = {
                        ...base,
                        status: 'enqueued',
                        jobId: job.id,
                    }
                    const inserted = yield* this.insertRunIdempotent(
                        repository,
                        scheduleRow,
                        runRow,
                        dueSlot
                    )
                    if (!inserted.inserted) {
                        yield* this.advanceSchedule(repository, scheduleRow, {
                            nextRunAt: targetNext,
                            updatedAt: now,
                        }).pipe(Effect.asVoid)
                        return this.existingRunResult(
                            scheduleRow.id,
                            inserted.run
                        )
                    }
                    yield* this.advanceSchedule(repository, scheduleRow, {
                        lastRunAt: dueSlot,
                        nextRunAt: targetNext,
                        runCount: scheduleRow.runCount + 1,
                        updatedAt: now,
                    }).pipe(Effect.asVoid)
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_due',
                        'allowed',
                        scheduleRow.id,
                        null,
                        {
                            runId: inserted.run.id,
                            jobId: job.id,
                            trigger: 'schedule',
                            placement: 'docker',
                            scheduledFor: dueSlot.toISOString(),
                        }
                    )
                    yield* this.emitScheduleEvent(repository, scheduleRow, {
                        runId: inserted.run.id,
                        type: 'app.schedule.run.enqueued',
                        now,
                        payload: {
                            trigger: 'schedule',
                            jobId: job.id,
                            placement: 'docker',
                            scheduledFor: dueSlot.toISOString(),
                        },
                    })
                    return {
                        scheduleId: scheduleRow.id,
                        action: 'run',
                        jobId: job.id,
                        run: toRuntimeScheduleRun(inserted.run),
                    }
                }

                const runId = randomId()
                const dispatch = yield* this.dispatchExternal(
                    scheduleRow,
                    {
                        runId,
                        scheduledFor: dueSlot,
                        image: resolved.image,
                        imageDigest: resolved.imageDigest,
                        command: scheduleRow.command,
                        claims,
                    },
                    input.executorTimeoutMs
                )
                if (dispatch.kind === 'unavailable') {
                    const refusal = schedulePlacementRefusal(
                        scheduleRow.placement
                    )
                    if (refusal === null) {
                        return yield* Effect.fail(
                            new RuntimeAppG03PreconditionError(
                                'placement_unsupported',
                                `Schedule placement '${scheduleRow.placement}' is not supported by this runtime`,
                                { placement: scheduleRow.placement }
                            )
                        )
                    }
                    return yield* this.storeFailedDueRun(
                        repository,
                        scheduleRow,
                        now,
                        {
                            dueSlot,
                            targetNext,
                            failure: {
                                reason: 'placement_unsupported',
                                refusalCode: 'placement_unsupported',
                                dependency: refusal.dependency,
                                manualPath: refusal.manualPath,
                            },
                            externalProvider: scheduleRow.placement,
                            externalClusterId:
                                scheduleRow.externalClusterId,
                            externalNamespace:
                                scheduleRow.externalNamespace,
                        }
                    )
                }
                if (dispatch.kind === 'failed') {
                    const fields = this.failureFields(dispatch.error)
                    return yield* this.storeFailedDueRun(
                        repository,
                        scheduleRow,
                        now,
                        {
                            dueSlot,
                            targetNext,
                            failure: fields,
                            startedAt: now,
                            externalProvider: scheduleRow.placement,
                            externalClusterId:
                                scheduleRow.externalClusterId,
                            externalNamespace:
                                scheduleRow.externalNamespace,
                        }
                    )
                }
                const result = dispatch.result
                const base = this.baseRunRecord(scheduleRow, now, {
                    id: runId,
                    trigger: 'schedule',
                    actorType: 'scheduler',
                    actorId: null,
                    scheduledFor: dueSlot,
                })
                const runRow: RuntimeScheduleRunRecord = {
                    ...base,
                    status: 'enqueued',
                    jobId: null,
                    startedAt: now,
                    externalProvider: result.provider,
                    externalClusterId: result.clusterId,
                    externalNamespace: result.namespace,
                    externalName: result.externalName,
                    externalUid: result.externalUid,
                    externalStatus: result.externalStatus,
                    specHash: result.specHash,
                }
                const inserted = yield* this.insertRunIdempotent(
                    repository,
                    scheduleRow,
                    runRow,
                    dueSlot
                )
                if (!inserted.inserted) {
                    yield* this.advanceSchedule(repository, scheduleRow, {
                        nextRunAt: targetNext,
                        updatedAt: now,
                    }).pipe(Effect.asVoid)
                    return this.existingRunResult(scheduleRow.id, inserted.run)
                }
                yield* this.advanceSchedule(repository, scheduleRow, {
                    lastRunAt: dueSlot,
                    nextRunAt: targetNext,
                    runCount: scheduleRow.runCount + 1,
                    updatedAt: now,
                }).pipe(Effect.asVoid)
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.run_due',
                    'allowed',
                    scheduleRow.id,
                    null,
                    {
                        runId: inserted.run.id,
                        jobId: null,
                        trigger: 'schedule',
                        placement: scheduleRow.placement,
                        provider: result.provider,
                        externalClusterId: result.clusterId,
                        externalNamespace: result.namespace,
                        externalName: result.externalName,
                        externalUid: result.externalUid,
                        externalStatus: result.externalStatus,
                        specHash: result.specHash,
                        scheduledFor: dueSlot.toISOString(),
                    }
                )
                yield* this.emitScheduleEvent(repository, scheduleRow, {
                    runId: inserted.run.id,
                    type: 'app.schedule.run.enqueued',
                    now,
                    payload: {
                        trigger: 'schedule',
                        jobId: null,
                        provider: result.provider,
                        externalName: result.externalName,
                        externalClusterId: result.clusterId,
                        externalNamespace: result.namespace,
                        externalUid: result.externalUid,
                        externalStatus: result.externalStatus,
                        specHash: result.specHash,
                        scheduledFor: dueSlot.toISOString(),
                    },
                })
                return {
                    scheduleId: scheduleRow.id,
                    action: 'run',
                    jobId: null,
                    run: toRuntimeScheduleRun(inserted.run),
                }
            })
        }

        private processClaimedSchedule(
            repository: RuntimeAppG04RepositoryShape,
            claimed: RuntimeScheduleRecord,
            now: Date,
            options: {
                readonly catchUp: boolean
                readonly executorTimeoutMs: number
            }
        ): Effect.Effect<
            RunDueScheduleResult | null,
            RuntimeAppG03ConflictError | RuntimeAppG03UnavailableError
        > {
            return Effect.gen({ self: this }, function* () {
                const claims = scheduleClaims(claimed)
                const currentOutcome = yield* Effect.result(
                    storeCall(() => repository.getSchedule(claims, claimed.id))
                )
                if (currentOutcome._tag === 'Failure') {
                    return yield* Effect.fail(currentOutcome.failure)
                }
                const row = currentOutcome.success
                if (!row?.enabled) return null
                const spec = scheduleSpecOf(row)
                let dueSlot: Date
                if (row.nextRunAt !== null) {
                    dueSlot = row.nextRunAt
                } else {
                    const computed = computeScheduleNextRunAt(
                        spec,
                        row.lastRunAt ?? row.createdAt
                    )
                    if (computed === null) return null
                    dueSlot = computed
                }
                if (dueSlot.getTime() > now.getTime()) return null
                const nextAfterDue = computeScheduleNextRunAt(spec, dueSlot)
                if (nextAfterDue === null) {
                    const runRow = {
                        ...this.baseRunRecord(row, now, {
                            id: randomId(),
                            trigger: 'schedule' as const,
                            actorType: 'scheduler' as const,
                            actorId: null,
                            scheduledFor: dueSlot,
                        }),
                        status: 'skipped' as const,
                        finishedAt: now,
                        error: 'invalid_schedule_expression',
                    }
                    const inserted = yield* this.insertRunIdempotent(
                        repository,
                        row,
                        runRow,
                        dueSlot
                    )
                    if (!inserted.inserted) {
                        return this.existingRunResult(row.id, inserted.run)
                    }
                    yield* this.advanceSchedule(repository, row, {
                        nextRunAt: null,
                        updatedAt: now,
                    }).pipe(Effect.asVoid)
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_due',
                        'denied',
                        row.id,
                        'invalid_schedule_expression',
                        { runId: inserted.run.id, trigger: 'schedule' }
                    )
                    yield* this.emitScheduleEvent(repository, row, {
                        runId: inserted.run.id,
                        type: 'app.schedule.run.skipped',
                        now,
                        payload: {
                            trigger: 'schedule',
                            reason: 'invalid_schedule_expression',
                        },
                    })
                    return {
                        scheduleId: row.id,
                        action: 'skip',
                        reason: 'invalid_schedule_expression',
                        run: toRuntimeScheduleRun(inserted.run),
                    }
                }
                const missed = nextAfterDue.getTime() <= now.getTime()
                const targetNext = options.catchUp
                    ? nextAfterDue
                    : missed
                      ? computeScheduleNextRunAt(spec, now)
                      : nextAfterDue

                const existing = yield* this.findExistingRunBySlot(
                    repository,
                    row,
                    dueSlot
                )
                if (existing !== null) {
                    yield* this.advanceSchedule(repository, row, {
                        nextRunAt: targetNext,
                        updatedAt: now,
                    }).pipe(Effect.asVoid)
                    return this.existingRunResult(row.id, existing)
                }

                if (missed && !options.catchUp) {
                    const runId = randomId()
                    const runRow: RuntimeScheduleRunRecord = {
                        ...this.baseRunRecord(row, now, {
                            id: runId,
                            trigger: 'schedule',
                            actorType: 'scheduler',
                            actorId: null,
                            scheduledFor: dueSlot,
                        }),
                        status: 'skipped',
                        finishedAt: now,
                        error: RUNTIME_SCHEDULE_MISSED_WINDOW_REASON,
                    }
                    const inserted = yield* this.insertRunIdempotent(
                        repository,
                        row,
                        runRow,
                        dueSlot
                    )
                    if (!inserted.inserted) {
                        return this.existingRunResult(row.id, inserted.run)
                    }
                    yield* this.advanceSchedule(repository, row, {
                        nextRunAt: targetNext,
                        updatedAt: now,
                    }).pipe(Effect.asVoid)
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_due',
                        'allowed',
                        row.id,
                        RUNTIME_SCHEDULE_MISSED_WINDOW_REASON,
                        {
                            runId: inserted.run.id,
                            trigger: 'schedule',
                            scheduledFor: dueSlot.toISOString(),
                            reason: RUNTIME_SCHEDULE_MISSED_WINDOW_REASON,
                        }
                    )
                    yield* this.emitScheduleEvent(repository, row, {
                        runId: inserted.run.id,
                        type: 'app.schedule.run.skipped',
                        now,
                        payload: {
                            trigger: 'schedule',
                            reason: RUNTIME_SCHEDULE_MISSED_WINDOW_REASON,
                            scheduledFor: dueSlot.toISOString(),
                        },
                    })
                    return {
                        scheduleId: row.id,
                        action: 'skip',
                        reason: RUNTIME_SCHEDULE_MISSED_WINDOW_REASON,
                        run: toRuntimeScheduleRun(inserted.run),
                    }
                }

                const active = yield* storeCall(() =>
                    repository.activeScheduleRuns(row.id)
                )
                const running = yield* this.reconcileActiveRuns(
                    repository,
                    active,
                    now
                )
                const decision = decideOverlap({
                    overlap: row.overlap,
                    running: running[0] ?? null,
                    ttlSeconds: RUNTIME_SCHEDULE_DEFAULT_WORKLOAD_TTL_SECONDS,
                    now,
                })
                if (decision.action === 'skip') {
                    const runId = randomId()
                    const runRow: RuntimeScheduleRunRecord = {
                        ...this.baseRunRecord(row, now, {
                            id: runId,
                            trigger: 'schedule',
                            actorType: 'scheduler',
                            actorId: null,
                            scheduledFor: dueSlot,
                        }),
                        status: 'skipped',
                        finishedAt: now,
                        error: decision.reason,
                    }
                    const inserted = yield* this.insertRunIdempotent(
                        repository,
                        row,
                        runRow,
                        dueSlot
                    )
                    if (!inserted.inserted) {
                        return this.existingRunResult(row.id, inserted.run)
                    }
                    yield* this.advanceSchedule(repository, row, {
                        nextRunAt: targetNext,
                        updatedAt: now,
                    }).pipe(Effect.asVoid)
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_due',
                        'denied',
                        row.id,
                        RUNTIME_SCHEDULE_OVERLAP_SKIP_REASON,
                        {
                            runId: inserted.run.id,
                            trigger: 'schedule',
                            reason: decision.reason,
                            scheduledFor: dueSlot.toISOString(),
                        }
                    )
                    yield* this.emitScheduleEvent(repository, row, {
                        runId: inserted.run.id,
                        type: 'app.schedule.run.skipped',
                        now,
                        payload: {
                            trigger: 'schedule',
                            reason: decision.reason,
                            scheduledFor: dueSlot.toISOString(),
                        },
                    })
                    return {
                        scheduleId: row.id,
                        action: 'skip',
                        reason: decision.reason,
                        run: toRuntimeScheduleRun(inserted.run),
                    }
                }
                let replaced = false
                if (decision.action === 'replace') {
                    replaced = true
                    const oldRun =
                        active.find((entry) => entry.id === decision.runId) ??
                        null
                    if (oldRun !== null && oldRun.jobId !== null) {
                        yield* this.cancelJobForReplace(
                            repository,
                            row,
                            oldRun.jobId,
                            now
                        )
                    }
                    yield* storeCall(() =>
                        repository
                            .updateScheduleRun(decision.runId, {
                                status: 'skipped',
                                finishedAt: now,
                                error: 'replaced_by_overlap',
                                updatedAt: now,
                            })
                            .then(() => undefined)
                    )
                }
                const outcome = yield* this.processDueOccurrence(
                    repository,
                    row,
                    {
                        dueSlot,
                        targetNext,
                        now,
                        executorTimeoutMs: options.executorTimeoutMs,
                    }
                )
                if (replaced && outcome.action === 'run') {
                    return { ...outcome, action: 'replace' }
                }
                return outcome
            })
        }

        runNow(
            claims: WorkloadAssertionClaims,
            scheduleId: string,
            input: unknown
        ): Effect.Effect<
            RuntimeScheduleRun,
            ScheduleServiceError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const parsed = runtimeScheduleActionInputSchema.safeParse(
                    input ?? {}
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid schedule action input'
                        )
                    )
                }
                const row = yield* this.loadOwn(repository, claims, scheduleId)
                if (
                    parsed.data.rowVersion !== undefined &&
                    parsed.data.rowVersion !== row.rowVersion
                ) {
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_now',
                        'denied',
                        scheduleId,
                        'row_version_conflict'
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'row_version_conflict',
                            'Schedule was modified concurrently'
                        )
                    )
                }
                const refusal = placementRefusal(row.placement)
                const executorOption = yield* Effect.serviceOption(
                    RuntimeAppScheduleExecutorPort
                )
                if (refusal !== null && Option.isNone(executorOption)) {
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_now',
                        'denied',
                        scheduleId,
                        refusal.reason
                    )
                    return yield* Effect.fail(refusal)
                }
                const deploymentImage = yield* storeCall(() =>
                    repository.workloadImage(claims)
                )
                const resolved =
                    deploymentImage === null
                        ? null
                        : resolveDeploymentImage(deploymentImage)
                if (resolved === null) {
                    const error = new RuntimeAppG03PreconditionError(
                        'image_unavailable',
                        'The workload deployment image is unavailable',
                        {
                            dependency: 'deployment-image',
                            manualPath:
                                'Operator → Deployments → deploy a digest-pinned image',
                        }
                    )
                    if (row.placement === 'docker') {
                        yield* this.audit(
                            repository,
                            claims,
                            'schedules.run_now',
                            'denied',
                            scheduleId,
                            error.reason
                        )
                        return yield* Effect.fail(error)
                    }
                    const runId = randomId()
                    const runRow: RuntimeScheduleRunRecord = {
                        ...this.baseRunRecord(row, now, {
                            id: runId,
                            trigger: 'manual',
                            actorType: 'workload',
                            actorId: claims.sub,
                            scheduledFor: null,
                        }),
                        status: 'failed',
                        startedAt: now,
                        finishedAt: now,
                        error: error.reason,
                        refusalCode: error.reason,
                        dependency: 'deployment-image',
                        manualPath:
                            'Operator → Deployments → deploy a digest-pinned image',
                        externalProvider: row.placement,
                        externalClusterId: row.externalClusterId,
                        externalNamespace: row.externalNamespace,
                    }
                    const saved = yield* storeCall(() =>
                        repository.insertScheduleRun(runRow)
                    )
                    yield* this.bumpRunNowSchedule(repository, claims, row, now)
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_now',
                        'failed',
                        scheduleId,
                        error.reason,
                        {
                            runId: saved.id,
                            trigger: 'manual',
                            placement: row.placement,
                            refusalCode: error.reason,
                            dependency: 'deployment-image',
                            manualPath:
                                'Operator → Deployments → deploy a digest-pinned image',
                        }
                    )
                    yield* this.emitScheduleEvent(repository, row, {
                        runId: saved.id,
                        type: 'app.schedule.run.failed',
                        now,
                        payload: {
                            trigger: 'manual',
                            reason: error.reason,
                            refusalCode: error.reason,
                            dependency: 'deployment-image',
                            placement: row.placement,
                        },
                    })
                    return yield* Effect.fail(error)
                }

                if (row.placement === 'docker') {
                    const runId = randomId()
                    const job = this.buildJobRecord({
                        schedule: row,
                        image: resolved.image,
                        imageDigest: resolved.imageDigest,
                        runId,
                        command: row.command,
                        trigger: 'manual',
                        now,
                        scheduledFor: null,
                    })
                    yield* storeCall(() => repository.insertJob(job))
                    const runRow: RuntimeScheduleRunRecord = {
                        ...this.baseRunRecord(row, now, {
                            id: runId,
                            trigger: 'manual',
                            actorType: 'workload',
                            actorId: claims.sub,
                            scheduledFor: null,
                        }),
                        status: 'enqueued',
                        jobId: job.id,
                    }
                    const savedRun = yield* storeCall(() =>
                        repository.insertScheduleRun(runRow)
                    )
                    yield* this.bumpRunNowSchedule(repository, claims, row, now)
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_now',
                        'allowed',
                        scheduleId,
                        null,
                        {
                            runId,
                            jobId: job.id,
                            trigger: 'manual',
                            placement: 'docker',
                        }
                    )
                    yield* this.emitScheduleEvent(repository, row, {
                        runId,
                        type: 'app.schedule.run.enqueued',
                        now,
                        payload: {
                            trigger: 'manual',
                            jobId: job.id,
                            placement: 'docker',
                        },
                    })
                    return toRuntimeScheduleRun(savedRun)
                }

                if (refusal !== null && Option.isNone(executorOption)) {
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_now',
                        'denied',
                        scheduleId,
                        refusal.reason
                    )
                    return yield* Effect.fail(refusal)
                }
                const runId = randomId()
                const dispatch = yield* this.dispatchExternal(
                    row,
                    {
                        runId,
                        scheduledFor: now,
                        image: resolved.image,
                        imageDigest: resolved.imageDigest,
                        command: row.command,
                        claims: scheduleClaims(row),
                    },
                    this.executorTimeoutMs
                )
                if (dispatch.kind === 'unavailable') {
                    const fallbackRefusal =
                        refusal ?? placementRefusal(row.placement)
                    if (fallbackRefusal === null) {
                        return yield* Effect.fail(
                            new RuntimeAppG03PreconditionError(
                                'placement_unsupported',
                                `Schedule placement '${row.placement}' is not supported by this runtime`,
                                { placement: row.placement }
                            )
                        )
                    }
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_now',
                        'denied',
                        scheduleId,
                        fallbackRefusal.reason
                    )
                    return yield* Effect.fail(fallbackRefusal)
                }
                if (dispatch.kind === 'failed') {
                    const error = dispatch.error
                    const fields = this.failureFields(error)
                    const runRow: RuntimeScheduleRunRecord = {
                        ...this.baseRunRecord(row, now, {
                            id: runId,
                            trigger: 'manual',
                            actorType: 'workload',
                            actorId: claims.sub,
                            scheduledFor: null,
                        }),
                        status: 'failed',
                        startedAt: now,
                        finishedAt: now,
                        error: fields.reason,
                        refusalCode: fields.refusalCode,
                        dependency: fields.dependency,
                        manualPath: fields.manualPath,
                        externalProvider: row.placement,
                        externalClusterId: row.externalClusterId,
                        externalNamespace: row.externalNamespace,
                    }
                    const saved = yield* storeCall(() =>
                        repository.insertScheduleRun(runRow)
                    )
                    yield* this.bumpRunNowSchedule(repository, claims, row, now)
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_now',
                        'failed',
                        scheduleId,
                        fields.reason,
                        {
                            runId: saved.id,
                            trigger: 'manual',
                            placement: row.placement,
                            refusalCode: fields.refusalCode,
                            dependency: fields.dependency,
                            manualPath: fields.manualPath,
                        }
                    )
                    yield* this.emitScheduleEvent(repository, row, {
                        runId: saved.id,
                        type: 'app.schedule.run.failed',
                        now,
                        payload: {
                            trigger: 'manual',
                            reason: fields.reason,
                            refusalCode: fields.refusalCode,
                            dependency: fields.dependency,
                            manualPath: fields.manualPath,
                            placement: row.placement,
                        },
                    })
                    return yield* Effect.fail(error)
                }
                const result = dispatch.result
                const runRow: RuntimeScheduleRunRecord = {
                    ...this.baseRunRecord(row, now, {
                        id: runId,
                        trigger: 'manual',
                        actorType: 'workload',
                        actorId: claims.sub,
                        scheduledFor: null,
                    }),
                    status: 'enqueued',
                    jobId: null,
                    startedAt: now,
                    externalProvider: result.provider,
                    externalClusterId: result.clusterId,
                    externalNamespace: result.namespace,
                    externalName: result.externalName,
                    externalUid: result.externalUid,
                    externalStatus: result.externalStatus,
                    specHash: result.specHash,
                }
                const saved = yield* storeCall(() =>
                    repository.insertScheduleRun(runRow)
                )
                yield* this.bumpRunNowSchedule(repository, claims, row, now)
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.run_now',
                    'allowed',
                    scheduleId,
                    null,
                    {
                        runId,
                        jobId: null,
                        trigger: 'manual',
                        placement: row.placement,
                        provider: result.provider,
                        externalClusterId: result.clusterId,
                        externalNamespace: result.namespace,
                        externalName: result.externalName,
                        externalUid: result.externalUid,
                        externalStatus: result.externalStatus,
                        specHash: result.specHash,
                    }
                )
                yield* this.emitScheduleEvent(repository, row, {
                    runId,
                    type: 'app.schedule.run.enqueued',
                    now,
                    payload: {
                        trigger: 'manual',
                        jobId: null,
                        provider: result.provider,
                        externalName: result.externalName,
                        externalClusterId: result.clusterId,
                        externalNamespace: result.namespace,
                        externalUid: result.externalUid,
                        externalStatus: result.externalStatus,
                        specHash: result.specHash,
                    },
                })
                return toRuntimeScheduleRun(saved)
            })
        }

        runs(
            claims: WorkloadAssertionClaims,
            scheduleId: string,
            query: unknown
        ): Effect.Effect<
            RuntimeScheduleRunsList,
            RuntimeAppG03ServiceError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = this.now(config)
                const schedule = yield* storeCall(() =>
                    repository.getSchedule(claims, scheduleId)
                )
                if (schedule === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'schedule_not_found',
                            'Schedule not found'
                        )
                    )
                }
                const parsed = runtimeScheduleRunsListQuerySchema.safeParse(
                    query ?? {}
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid schedule runs query'
                        )
                    )
                }
                const q = parsed.data
                let offset = 0
                if (q.cursor !== undefined) {
                    const decoded = decodeScheduleRunsCursor(q.cursor)
                    if (decoded === null) {
                        return yield* Effect.fail(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_cursor',
                                'Malformed schedule runs cursor'
                            )
                        )
                    }
                    offset = decoded
                }
                const rows = yield* storeCall(() =>
                    repository.listScheduleRuns(claims, scheduleId, {
                        limit: q.limit + 1,
                        offset,
                    })
                )
                const truncated = rows.length > q.limit
                const page = rows.slice(0, q.limit)
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.runs',
                    'allowed',
                    scheduleId,
                    null,
                    {
                        count: page.length,
                    }
                )
                return {
                    scheduleId,
                    runs: page.map(toRuntimeScheduleRun),
                    nextCursor: truncated
                        ? encodeScheduleRunsCursor(offset + q.limit)
                        : null,
                    truncated,
                    generatedAt: now.toISOString(),
                }
            })
        }

        getRun(
            claims: WorkloadAssertionClaims,
            scheduleId: string,
            runId: string
        ): Effect.Effect<
            RuntimeScheduleRun,
            RuntimeAppG03ServiceError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const schedule = yield* storeCall(() =>
                    repository.getSchedule(claims, scheduleId)
                )
                if (schedule === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'schedule_not_found',
                            'Schedule not found'
                        )
                    )
                }
                const run = yield* storeCall(() =>
                    repository.getScheduleRun(claims, scheduleId, runId)
                )
                if (run === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'schedule_run_not_found',
                            'Schedule run not found'
                        )
                    )
                }
                yield* this.audit(
                    repository,
                    claims,
                    'schedules.run.get',
                    'allowed',
                    scheduleId,
                    null,
                    {
                        runId,
                    }
                )
                return toRuntimeScheduleRun(run)
            })
        }

        runDueSchedules(
            nowInput?: Date,
            options?: RunDueSchedulesOptions
        ): Effect.Effect<
            RunDueScheduleResult[],
            RuntimeAppG03ServiceError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                if (
                    options?.leader === false ||
                    options?.nodeConfigured === false
                ) {
                    return []
                }
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = nowInput ?? this.now(config)
                const trimmedWorkerId = options?.workerId?.trim()
                const rawWorkerId =
                    trimmedWorkerId !== undefined && trimmedWorkerId.length > 0
                        ? trimmedWorkerId
                        : `runtime-app-scheduler:${randomId()}`
                const workerId =
                    rawWorkerId.length > 128
                        ? rawWorkerId.slice(0, 128)
                        : rawWorkerId
                const leaseMs = clampScheduleLeaseMs(options?.leaseMs)
                const batchLimit = clampScheduleBatchLimit(options?.batchLimit)
                const catchUp = options?.catchUp ?? false
                const executorTimeoutMs =
                    typeof options?.executorTimeoutMs === 'number' &&
                    Number.isFinite(options.executorTimeoutMs) &&
                    options.executorTimeoutMs > 0
                        ? Math.trunc(options.executorTimeoutMs)
                        : this.executorTimeoutMs
                const reconcileLimit =
                    options?.externalReconcileLimit !== undefined
                        ? clampExternalReconcileLimit(
                              options.externalReconcileLimit
                          )
                        : this.externalReconcileLimit
                yield* this.reconcileExternalRunsForRepository(
                    repository,
                    now,
                    reconcileLimit
                )
                const claimed = yield* this.claimDueSchedules(
                    repository,
                    workerId,
                    now,
                    leaseMs,
                    batchLimit
                )
                const results: RunDueScheduleResult[] = []
                for (const claimedRow of claimed) {
                    const outcome = yield* Effect.ensuring(
                        Effect.result(
                            this.processClaimedSchedule(
                                repository,
                                claimedRow,
                                now,
                                { catchUp, executorTimeoutMs }
                            )
                        ),
                        this.releaseScheduleLease(
                            repository,
                            claimedRow,
                            workerId
                        )
                    )
                    if (outcome._tag === 'Success') {
                        if (outcome.success !== null) {
                            results.push(outcome.success)
                        }
                        continue
                    }
                    const reason = this.failureFields(outcome.failure).reason
                    yield* Effect.logWarning(
                        `runtime-app schedule dispatch failed for ${claimedRow.id}: ${reason}`
                    )
                    results.push({
                        scheduleId: claimedRow.id,
                        action: 'failed',
                        reason,
                        run: undefined,
                        jobId: null,
                    })
                }
                return results
            })
        }
    }
}
