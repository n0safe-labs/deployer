import { Context, Effect } from 'effect'

import {
    RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT,
    RUNTIME_HEALTH_MAX_COMPONENTS,
    RUNTIME_HEALTH_MAX_DEPENDENCIES,
    RUNTIME_HEALTH_MAX_DETAILS_BYTES,
    RUNTIME_HEALTH_REPORT_MAX_BYTES,
    RUNTIME_HEALTH_SUPPORTED_RUNNERS,
    runtimeHealthHistoryPageSchema,
    runtimeHealthHistoryQuerySchema,
    runtimeHealthReportInputSchema,
    runtimeHealthReportSchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeHealthHistoryPage,
    type RuntimeHealthHistoryQuery,
    type RuntimeHealthReport,
    type RuntimeHealthReportInput,
} from './runtime-domain-gateway.service'

export class RuntimeHealthUnsupportedRunnerError extends Error {
    readonly code = 'FAILED_PRECONDITION' as const
    readonly reason = 'unsupported_runner' as const

    constructor() {
        super('Health runner is not supported')
        this.name = 'RuntimeHealthUnsupportedRunnerError'
    }
}

export class RuntimeHealthPayloadTooLargeError extends Error {
    readonly code = 'PAYLOAD_TOO_LARGE' as const
    readonly reason = 'payload_too_large' as const

    constructor(message = 'Health report payload is too large') {
        super(message)
        this.name = 'RuntimeHealthPayloadTooLargeError'
    }
}

export class RuntimeHealthInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeHealthInvalidArgumentError'
    }
}

export type RuntimeHealthHistoryQueryInput = {
    readonly limit?: number
    readonly cursor?: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function jsonByteLength(value: unknown): number | undefined {
    try {
        const serialized: unknown = JSON.stringify(value)
        return typeof serialized === 'string'
            ? Buffer.byteLength(serialized, 'utf8')
            : undefined
    } catch {
        return undefined
    }
}

function validateDetails(details: unknown, label: string): void {
    if (details === undefined) return
    if (!isPlainRecord(details)) {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_details',
            `${label} details must be an object`
        )
    }
    const bytes = jsonByteLength(details)
    if (bytes === undefined) {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_details',
            `${label} details must be JSON serializable`
        )
    }
    if (bytes > RUNTIME_HEALTH_MAX_DETAILS_BYTES) {
        throw new RuntimeHealthPayloadTooLargeError(
            `${label} details exceed ${String(RUNTIME_HEALTH_MAX_DETAILS_BYTES)} bytes`
        )
    }
}

function validateReportInput(input: unknown): RuntimeHealthReportInput {
    if (!isPlainRecord(input)) {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_health_report',
            'Health report payload must be an object'
        )
    }
    const totalBytes = jsonByteLength(input)
    if (totalBytes === undefined) {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_health_report',
            'Health report payload must be JSON serializable'
        )
    }
    if (totalBytes > RUNTIME_HEALTH_REPORT_MAX_BYTES) {
        throw new RuntimeHealthPayloadTooLargeError(
            `Health report exceeds ${String(RUNTIME_HEALTH_REPORT_MAX_BYTES)} bytes`
        )
    }
    const rawRunner = input.runner
    if (typeof rawRunner !== 'string' || rawRunner.trim() === '') {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_runner',
            'Health runner is required'
        )
    }
    const runner = rawRunner.trim()
    if (
        !(RUNTIME_HEALTH_SUPPORTED_RUNNERS as readonly string[]).includes(
            runner
        )
    ) {
        throw new RuntimeHealthUnsupportedRunnerError()
    }
    if (
        input.reportedAt !== undefined &&
        (typeof input.reportedAt !== 'string' ||
            Number.isNaN(Date.parse(input.reportedAt)))
    ) {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_timestamp',
            'Health report timestamp is invalid'
        )
    }
    const rawComponents = input.components
    if (!Array.isArray(rawComponents) || rawComponents.length === 0) {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_components',
            'Health report requires between 1 and 32 components'
        )
    }
    if (rawComponents.length > RUNTIME_HEALTH_MAX_COMPONENTS) {
        throw new RuntimeHealthPayloadTooLargeError(
            `Health report accepts at most ${String(RUNTIME_HEALTH_MAX_COMPONENTS)} components`
        )
    }
    for (const rawComponent of rawComponents) {
        if (!isPlainRecord(rawComponent)) {
            throw new RuntimeHealthInvalidArgumentError(
                'invalid_component',
                'Health component must be an object'
            )
        }
        if (
            typeof rawComponent.name !== 'string' ||
            rawComponent.name.trim() === ''
        ) {
            throw new RuntimeHealthInvalidArgumentError(
                'invalid_component',
                'Health component name is required'
            )
        }
        validateDetails(rawComponent.details, 'Health component')
        const dependencies = rawComponent.dependencies
        if (dependencies !== undefined) {
            if (!Array.isArray(dependencies)) {
                throw new RuntimeHealthInvalidArgumentError(
                    'invalid_dependencies',
                    'Health dependencies must be an array'
                )
            }
            if (dependencies.length > RUNTIME_HEALTH_MAX_DEPENDENCIES) {
                throw new RuntimeHealthPayloadTooLargeError(
                    `Health component accepts at most ${String(RUNTIME_HEALTH_MAX_DEPENDENCIES)} dependencies`
                )
            }
            for (const dependency of dependencies) {
                if (!isPlainRecord(dependency)) {
                    throw new RuntimeHealthInvalidArgumentError(
                        'invalid_dependency',
                        'Health dependency must be an object'
                    )
                }
                validateDetails(dependency.details, 'Health dependency')
            }
        }
    }
    validateDetails(input.details, 'Health report')

    const parsed = runtimeHealthReportInputSchema.safeParse(input)
    if (!parsed.success) {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_health_report',
            'Health report payload is invalid'
        )
    }
    return parsed.data
}

function normalizeHistoryQuery(
    query: RuntimeHealthHistoryQueryInput
): RuntimeHealthHistoryQuery {
    const parsed = runtimeHealthHistoryQuerySchema.safeParse({
        ...(query.limit === undefined
            ? { limit: RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT }
            : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    })
    if (!parsed.success) {
        throw new RuntimeHealthInvalidArgumentError(
            'invalid_query',
            'Health history query is invalid'
        )
    }
    return parsed.data
}

export type RuntimeHealthServiceShape = {
    readonly report: (
        call: RuntimeDomainCall,
        input: RuntimeHealthReportInput
    ) => Effect.Effect<
        RuntimeHealthReport,
        | RuntimeHealthUnsupportedRunnerError
        | RuntimeHealthPayloadTooLargeError
        | RuntimeHealthInvalidArgumentError
        | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly history: (
        call: RuntimeDomainCall,
        query: RuntimeHealthHistoryQueryInput
    ) => Effect.Effect<
        RuntimeHealthHistoryPage,
        RuntimeHealthInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeHealthServiceImpl implements RuntimeHealthServiceShape {
    report(
        call: RuntimeDomainCall,
        input: RuntimeHealthReportInput
    ): ReturnType<RuntimeHealthServiceShape['report']> {
        return Effect.gen(function* () {
            const normalized = yield* Effect.try({
                try: () => validateReportInput(input),
                catch: (error) =>
                    error instanceof RuntimeHealthUnsupportedRunnerError ||
                    error instanceof RuntimeHealthPayloadTooLargeError ||
                    error instanceof RuntimeHealthInvalidArgumentError
                        ? error
                        : new RuntimeHealthInvalidArgumentError(
                              'invalid_health_report',
                              'Health report payload is invalid'
                          ),
            })
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.reportHealth(call, normalized)
            const parsed = runtimeHealthReportSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'health',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }

    history(
        call: RuntimeDomainCall,
        query: RuntimeHealthHistoryQueryInput
    ): ReturnType<RuntimeHealthServiceShape['history']> {
        return Effect.gen(function* () {
            const normalized = yield* Effect.try({
                try: () => normalizeHistoryQuery(query),
                catch: (error) =>
                    error instanceof RuntimeHealthInvalidArgumentError
                        ? error
                        : new RuntimeHealthInvalidArgumentError(
                              'invalid_query',
                              'Health history query is invalid'
                          ),
            })
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.getHealthHistory(call, normalized)
            const parsed = runtimeHealthHistoryPageSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'health',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }
}

export class RuntimeHealthService extends Context.Service<
    RuntimeHealthService,
    RuntimeHealthServiceShape
>()('node-agent/RuntimeHealthService') {
    static readonly live = RuntimeHealthServiceImpl
}
