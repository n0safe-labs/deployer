import { Context, Effect } from 'effect'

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
import { planScheduleTick } from '@deployer/capabilities'

import {
    RuntimeAppG03ConflictError,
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
    computeScheduleNextRunAt,
    decodeScheduleRunsCursor,
    encodeScheduleRunsCursor,
    eventScopeFromClaims,
    eventScopeFromSchedule,
    jobNameForSchedule,
    randomId,
    resolveDeploymentImage,
    scheduleClaims,
    schedulePlacementRefusal,
    toRuntimeSchedule,
    toRuntimeScheduleRun,
    validateScheduleSpec,
    type RuntimeJobRecord,
    type RuntimeScheduleRecord,
    type RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'

export type RuntimeAppSchedulesServiceOptions = {
    readonly now?: () => Date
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
        options?: {
            readonly nodeConfigured?: boolean
            readonly leader?: boolean
        }
    ) => Effect.Effect<
        RunDueScheduleResult[],
        RuntimeAppG03ServiceError,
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

        constructor(options: RuntimeAppSchedulesServiceOptions = {}) {
            this.nowOverride = options.now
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
                idempotencyKey: null,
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
                    schedules: rows.map(toRuntimeSchedule) as RuntimeSchedule[],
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
                return toRuntimeSchedule(row) as RuntimeSchedule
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
                return toRuntimeSchedule(saved) as RuntimeSchedule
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
                return toRuntimeSchedule(updated) as RuntimeSchedule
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
                return toRuntimeSchedule(deleted) as RuntimeSchedule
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
                return toRuntimeSchedule(updated) as RuntimeSchedule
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
                return toRuntimeSchedule(updated) as RuntimeSchedule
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
                if (refusal !== null) {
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
                    id: runId,
                    scheduleId: row.id,
                    organizationId: row.organizationId,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    environment: row.environment,
                    trigger: 'manual',
                    actorType: 'workload',
                    actorId: claims.sub,
                    status: 'enqueued',
                    jobId: job.id,
                    scheduledFor: null,
                    startedAt: null,
                    finishedAt: null,
                    error: null,
                    createdAt: now,
                    updatedAt: now,
                }
                const savedRun = yield* storeCall(() =>
                    repository.insertScheduleRun(runRow)
                )
                yield* Effect.promise(() =>
                    repository
                        .updateSchedule(claims, scheduleId, row.rowVersion, {
                            lastRunAt: now,
                            runCount: row.runCount + 1,
                            updatedAt: now,
                        })
                        .catch(() => null)
                )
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
                    }
                )
                yield* Effect.promise(() =>
                    emitInternalEvent(
                        repository,
                        eventScopeFromClaims(claims),
                        {
                            eventId: `schedule:${scheduleId}:run:${runId}`,
                            type: 'app.schedule.run.enqueued',
                            category: 'schedule',
                            source: 'schedule',
                            payload: {
                                scheduleId,
                                runId,
                                jobId: job.id,
                                trigger: 'manual',
                            },
                            publishedAt: now,
                        }
                    )
                )
                return toRuntimeScheduleRun(savedRun)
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
            options?: {
                readonly nodeConfigured?: boolean
                readonly leader?: boolean
            }
        ): Effect.Effect<
            RunDueScheduleResult[],
            RuntimeAppG03ServiceError,
            RuntimeAppSchedulesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = nowInput ?? this.now(config)
                const due = yield* storeCall(() =>
                    repository.listDueSchedules(now)
                )
                const entries: Parameters<
                    typeof planScheduleTick
                >[0]['schedules'][number][] = []
                for (const row of due) {
                    const active = yield* storeCall(() =>
                        repository.activeScheduleRuns(row.id)
                    )
                    entries.push({
                        schedule: {
                            id: row.id,
                            name: row.name,
                            enabled: row.enabled,
                            kind: row.kind,
                            expression: row.expression,
                            timezone: row.timezone,
                            overlap: row.overlap,
                            ttlSeconds:
                                RUNTIME_SCHEDULE_DEFAULT_WORKLOAD_TTL_SECONDS,
                            createdAt: row.createdAt,
                            lastRunAt: row.lastRunAt,
                        },
                        running: active.map((run) => ({
                            id: run.id,
                            startedAt: run.startedAt ?? run.createdAt,
                        })),
                    })
                }
                const decisions = planScheduleTick({
                    now,
                    nodeConfigured: options?.nodeConfigured ?? true,
                    leader: options?.leader ?? true,
                    schedules: entries,
                })
                const results: RunDueScheduleResult[] = []
                for (const decision of decisions) {
                    const row = due.find(
                        (candidate) => candidate.id === decision.scheduleId
                    )
                    if (row === undefined) continue
                    const scheduledFor = decision.scheduledFor
                    const nextRunAt = computeScheduleNextRunAt(
                        {
                            kind: row.kind,
                            expression: row.expression,
                            timezone: row.timezone,
                        },
                        scheduledFor ?? now
                    )
                    const advance = async () => {
                        await repository
                            .updateSchedule(null, row.id, row.rowVersion, {
                                nextRunAt,
                                updatedAt: now,
                            })
                            .catch(() => null)
                    }
                    if (decision.action === 'skip') {
                        const runRow: RuntimeScheduleRunRecord = {
                            id: randomId(),
                            scheduleId: row.id,
                            organizationId: row.organizationId,
                            serviceId: row.serviceId,
                            deploymentId: row.deploymentId,
                            environment: row.environment,
                            trigger: 'schedule',
                            actorType: 'scheduler',
                            actorId: null,
                            status: 'skipped',
                            jobId: null,
                            scheduledFor,
                            startedAt: null,
                            finishedAt: now,
                            error: decision.reason,
                            createdAt: now,
                            updatedAt: now,
                        }
                        const saved = yield* storeCall(() =>
                            repository.insertScheduleRun(runRow)
                        )
                        yield* Effect.promise(advance)
                        yield* Effect.promise(() =>
                            emitInternalEvent(
                                repository,
                                eventScopeFromSchedule(row),
                                {
                                    eventId: `schedule:${row.id}:run:${saved.id}`,
                                    type: 'app.schedule.run.skipped',
                                    category: 'schedule',
                                    source: 'schedule',
                                    payload: {
                                        scheduleId: row.id,
                                        runId: saved.id,
                                        reason: decision.reason,
                                    },
                                    publishedAt: now,
                                }
                            )
                        )
                        results.push({
                            scheduleId: row.id,
                            action: 'skip',
                            reason: decision.reason,
                            run: toRuntimeScheduleRun(saved),
                        })
                        continue
                    }
                    if (decision.action === 'replace') {
                        yield* storeCall(() =>
                            repository.updateScheduleRun(decision.runId, {
                                status: 'skipped',
                                finishedAt: now,
                                error: 'replaced_by_overlap',
                                updatedAt: now,
                            })
                        )
                    }
                    const refusal = placementRefusal(row.placement)
                    if (refusal !== null) {
                        const runRow: RuntimeScheduleRunRecord = {
                            id: randomId(),
                            scheduleId: row.id,
                            organizationId: row.organizationId,
                            serviceId: row.serviceId,
                            deploymentId: row.deploymentId,
                            environment: row.environment,
                            trigger: 'schedule',
                            actorType: 'scheduler',
                            actorId: null,
                            status: 'failed',
                            jobId: null,
                            scheduledFor,
                            startedAt: null,
                            finishedAt: now,
                            error: refusal.reason,
                            createdAt: now,
                            updatedAt: now,
                        }
                        const saved = yield* storeCall(() =>
                            repository.insertScheduleRun(runRow)
                        )
                        yield* Effect.promise(advance)
                        results.push({
                            scheduleId: row.id,
                            action: 'failed',
                            reason: refusal.reason,
                            run: toRuntimeScheduleRun(saved),
                        })
                        continue
                    }
                    const claims = scheduleClaims(row)
                    const deploymentImage = yield* storeCall(() =>
                        repository.workloadImage(claims)
                    )
                    const resolved =
                        deploymentImage === null
                            ? null
                            : resolveDeploymentImage(deploymentImage)
                    if (resolved === null) {
                        const runRow: RuntimeScheduleRunRecord = {
                            id: randomId(),
                            scheduleId: row.id,
                            organizationId: row.organizationId,
                            serviceId: row.serviceId,
                            deploymentId: row.deploymentId,
                            environment: row.environment,
                            trigger: 'schedule',
                            actorType: 'scheduler',
                            actorId: null,
                            status: 'failed',
                            jobId: null,
                            scheduledFor,
                            startedAt: null,
                            finishedAt: now,
                            error: 'image_unavailable',
                            createdAt: now,
                            updatedAt: now,
                        }
                        const saved = yield* storeCall(() =>
                            repository.insertScheduleRun(runRow)
                        )
                        yield* Effect.promise(advance)
                        results.push({
                            scheduleId: row.id,
                            action: 'failed',
                            reason: 'image_unavailable',
                            run: toRuntimeScheduleRun(saved),
                        })
                        continue
                    }
                    const runId = randomId()
                    const job = this.buildJobRecord({
                        schedule: row,
                        image: resolved.image,
                        imageDigest: resolved.imageDigest,
                        runId,
                        command: row.command,
                        trigger: 'schedule',
                        now,
                        scheduledFor,
                    })
                    yield* storeCall(() => repository.insertJob(job))
                    const runRow: RuntimeScheduleRunRecord = {
                        id: runId,
                        scheduleId: row.id,
                        organizationId: row.organizationId,
                        serviceId: row.serviceId,
                        deploymentId: row.deploymentId,
                        environment: row.environment,
                        trigger: 'schedule',
                        actorType: 'scheduler',
                        actorId: null,
                        status: 'enqueued',
                        jobId: job.id,
                        scheduledFor,
                        startedAt: null,
                        finishedAt: null,
                        error: null,
                        createdAt: now,
                        updatedAt: now,
                    }
                    const saved = yield* storeCall(() =>
                        repository.insertScheduleRun(runRow)
                    )
                    yield* Effect.promise(() =>
                        repository
                            .updateSchedule(null, row.id, row.rowVersion, {
                                lastRunAt: scheduledFor ?? now,
                                nextRunAt,
                                runCount: row.runCount + 1,
                                updatedAt: now,
                            })
                            .catch(() => null)
                    )
                    yield* this.audit(
                        repository,
                        claims,
                        'schedules.run_due',
                        'allowed',
                        row.id,
                        null,
                        {
                            runId,
                            jobId: job.id,
                            trigger: 'schedule',
                        }
                    )
                    yield* Effect.promise(() =>
                        emitInternalEvent(
                            repository,
                            eventScopeFromSchedule(row),
                            {
                                eventId: `schedule:${row.id}:run:${runId}`,
                                type: 'app.schedule.run.enqueued',
                                category: 'schedule',
                                source: 'schedule',
                                payload: {
                                    scheduleId: row.id,
                                    runId,
                                    jobId: job.id,
                                    trigger: 'schedule',
                                },
                                publishedAt: now,
                            }
                        )
                    )
                    results.push({
                        scheduleId: row.id,
                        action: 'run',
                        jobId: job.id,
                        run: toRuntimeScheduleRun(saved),
                    })
                }
                return results
            })
        }
    }
}
