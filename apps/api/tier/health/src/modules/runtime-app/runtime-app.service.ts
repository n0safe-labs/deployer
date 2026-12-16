import { Context, Effect } from 'effect'

import {
    RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT,
    RUNTIME_HEALTH_HISTORY_LIMIT_MAX,
    RUNTIME_HEALTH_MAX_DETAILS_BYTES,
    RUNTIME_HEALTH_REPORT_MAX_BYTES,
    RUNTIME_HEALTH_SUPPORTED_RUNNERS,
    domainAppContextSchema,
    runtimeHealthReadinessSchema,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    decodeHealthReportCursor,
    nextTransition,
    summarizeHealthReport,
    toHealthHistoryPage,
    toRuntimeHealthReport,
    type RuntimeHealthHistoryPage,
    type RuntimeHealthHistoryQueryInput,
    type RuntimeHealthReport,
    type RuntimeHealthReportInput,
} from './health-report.model'
import { HealthRuntimeAppRepository } from './runtime-app.repository'

import type z from 'zod/v4'

type DomainAppContext = z.infer<typeof domainAppContextSchema>
type DomainAppHealth = {
    readonly serviceId: string
    readonly status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    readonly checkedAt: string | null
}

/** Typed 404: the workload's own row does not exist or belongs to another tenant. */
export class RuntimeAppNotFoundError extends Error {
    readonly code = 'NOT_FOUND' as const

    constructor(readonly reason: string) {
        super('Resource not found')
        this.name = 'RuntimeAppNotFoundError'
    }
}

/** Typed 503: the domain could not read its own storage. */
export class RuntimeAppUnavailableError extends Error {
    readonly code = 'UNAVAILABLE' as const

    constructor(readonly reason = 'domain_unavailable') {
        super('Domain app resource is unavailable')
        this.name = 'RuntimeAppUnavailableError'
    }
}

/** Typed 400: a malformed history cursor or report argument. */
export class RuntimeAppInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message = 'Invalid argument'
    ) {
        super(message)
        this.name = 'RuntimeAppInvalidArgumentError'
    }
}

/** Typed 412: the report runner is not in the supported catalogue. */
export class RuntimeHealthUnsupportedRunnerError extends Error {
    readonly code = 'FAILED_PRECONDITION' as const
    readonly reason = 'unsupported_runner' as const

    constructor(readonly runner: string) {
        super(`Unsupported health report runner: ${runner}`)
        this.name = 'RuntimeHealthUnsupportedRunnerError'
    }
}

/** Typed 413: report details or the total report payload exceeds bounds. */
export class RuntimeHealthPayloadTooLargeError extends Error {
    readonly code = 'RESOURCE_EXHAUSTED' as const
    readonly reason = 'payload_too_large' as const

    constructor(message = 'Health report payload is too large') {
        super(message)
        this.name = 'RuntimeHealthPayloadTooLargeError'
    }
}

export type HealthRuntimeAppServiceShape = {
    readonly context: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<DomainAppContext>
    readonly service: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        DomainAppHealth,
        RuntimeAppUnavailableError,
        HealthRuntimeAppRepository
    >
    readonly report: (
        claims: WorkloadAssertionClaims,
        input: RuntimeHealthReportInput
    ) => Effect.Effect<
        RuntimeHealthReport,
        | RuntimeAppUnavailableError
        | RuntimeAppInvalidArgumentError
        | RuntimeHealthUnsupportedRunnerError
        | RuntimeHealthPayloadTooLargeError,
        HealthRuntimeAppRepository
    >
    readonly history: (
        claims: WorkloadAssertionClaims,
        query: RuntimeHealthHistoryQueryInput
    ) => Effect.Effect<
        RuntimeHealthHistoryPage,
        RuntimeAppUnavailableError | RuntimeAppInvalidArgumentError,
        HealthRuntimeAppRepository
    >
}

function serializedBytes(value: unknown): number {
    try {
        const serialized = JSON.stringify(value) as string | undefined
        return serialized === undefined
            ? 0
            : Buffer.byteLength(serialized, 'utf8')
    } catch {
        return Number.POSITIVE_INFINITY
    }
}

function detailsExceedLimit(input: RuntimeHealthReportInput): boolean {
    if (
        input.details !== undefined &&
        serializedBytes(input.details) > RUNTIME_HEALTH_MAX_DETAILS_BYTES
    ) {
        return true
    }
    for (const component of input.components) {
        if (
            component.details !== undefined &&
            serializedBytes(component.details) >
                RUNTIME_HEALTH_MAX_DETAILS_BYTES
        ) {
            return true
        }
        for (const dependency of component.dependencies ?? []) {
            if (
                dependency.details !== undefined &&
                serializedBytes(dependency.details) >
                    RUNTIME_HEALTH_MAX_DETAILS_BYTES
            ) {
                return true
            }
        }
    }
    return false
}

export type HealthRuntimeAppServiceOptions = {
    readonly now?: () => Date
}

export class HealthRuntimeAppService extends Context.Service<
    HealthRuntimeAppService,
    HealthRuntimeAppServiceShape
>()('health/RuntimeAppService') {
    static readonly live = class HealthRuntimeAppServiceImpl implements HealthRuntimeAppServiceShape {
        private readonly now: () => Date

        constructor(options: HealthRuntimeAppServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        context(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<DomainAppContext> {
            return Effect.succeed({
                service: 'health',
                audience: claims.aud,
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                deploymentId: claims.deploymentId,
                serviceId: claims.serviceId,
                workloadId: claims.sub,
                scopes: [...claims.scopes],
                requestId: claims.requestId,
                traceparent: claims.traceparent,
            })
        }

        service(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            DomainAppHealth,
            RuntimeAppUnavailableError,
            HealthRuntimeAppRepository
        > {
            return Effect.gen(function* () {
                const repository = yield* HealthRuntimeAppRepository
                const row = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.service(claims)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeAppUnavailableError('domain_unavailable'),
                })
                if (row === null) {
                    return {
                        serviceId: claims.serviceId,
                        status: 'unknown',
                        checkedAt: null,
                    }
                }
                return {
                    serviceId: claims.serviceId,
                    status: row.status,
                    checkedAt: row.checkedAt.toISOString(),
                }
            })
        }

        report(
            claims: WorkloadAssertionClaims,
            input: RuntimeHealthReportInput
        ): ReturnType<HealthRuntimeAppServiceShape['report']> {
            return Effect.gen({ self: this }, function* () {
                if (
                    !(
                        RUNTIME_HEALTH_SUPPORTED_RUNNERS as readonly string[]
                    ).includes(input.runner)
                ) {
                    return yield* Effect.fail(
                        new RuntimeHealthUnsupportedRunnerError(input.runner)
                    )
                }
                if (
                    detailsExceedLimit(input) ||
                    serializedBytes(input) > RUNTIME_HEALTH_REPORT_MAX_BYTES
                ) {
                    return yield* Effect.fail(
                        new RuntimeHealthPayloadTooLargeError(
                            `Health report must not exceed ${String(RUNTIME_HEALTH_REPORT_MAX_BYTES)} bytes`
                        )
                    )
                }
                const reportedAt =
                    input.reportedAt === undefined
                        ? this.now()
                        : new Date(input.reportedAt)
                if (Number.isNaN(reportedAt.getTime())) {
                    return yield* Effect.fail(
                        new RuntimeAppInvalidArgumentError(
                            'invalid_reported_at',
                            'Invalid reportedAt timestamp'
                        )
                    )
                }
                const summary = summarizeHealthReport({
                    runner: input.runner,
                    reportedAt: input.reportedAt,
                    components: input.components,
                    details: input.details,
                })
                const repository = yield* HealthRuntimeAppRepository
                const previousRow = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.latestReport(claims)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeAppUnavailableError('domain_unavailable'),
                })
                const parsedPrevious =
                    previousRow === null
                        ? null
                        : runtimeHealthReadinessSchema.safeParse(
                              previousRow.readiness
                          )
                const previousReadiness = parsedPrevious?.success
                    ? parsedPrevious.data
                    : null
                const transition = nextTransition(
                    previousReadiness,
                    summary.readiness
                )
                const row = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.insertReport(
                            claims,
                            {
                                runner: input.runner,
                                liveness: summary.liveness,
                                readiness: summary.readiness,
                                components: input.components,
                                dependencies: summary.dependencies,
                                details: input.details ?? null,
                                reportedAt,
                            },
                            transition.transition,
                            transition.previousReadiness
                        )
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeAppUnavailableError('domain_unavailable'),
                })
                return toRuntimeHealthReport(row)
            })
        }

        history(
            claims: WorkloadAssertionClaims,
            query: RuntimeHealthHistoryQueryInput
        ): ReturnType<HealthRuntimeAppServiceShape['history']> {
            return Effect.gen({ self: this }, function* () {
                const limit = Math.min(
                    Math.max(
                        typeof query.limit === 'number'
                            ? query.limit
                            : RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT,
                        1
                    ),
                    RUNTIME_HEALTH_HISTORY_LIMIT_MAX
                )
                const cursor =
                    query.cursor === undefined
                        ? null
                        : decodeHealthReportCursor(query.cursor)
                if (query.cursor !== undefined && cursor === null) {
                    return yield* Effect.fail(
                        new RuntimeAppInvalidArgumentError(
                            'invalid_cursor',
                            'Invalid health history cursor'
                        )
                    )
                }
                const repository = yield* HealthRuntimeAppRepository
                const reports = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.listReports(claims, {
                            limit,
                            cursor,
                        })
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeAppUnavailableError('domain_unavailable'),
                })
                const latestProbeRow = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.probe(claims)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeAppUnavailableError('domain_unavailable'),
                })
                return toHealthHistoryPage({
                    claims,
                    reports,
                    latestProbeRow,
                    query: {
                        limit,
                        ...(query.cursor === undefined
                            ? {}
                            : { cursor: query.cursor }),
                    },
                    now: this.now(),
                })
            })
        }
    }
}
