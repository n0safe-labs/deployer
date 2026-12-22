import { Context, Effect } from 'effect'

import {
    RUNTIME_METRIC_EMIT_MAX_BYTES,
    runtimeMetricEmitInputSchema,
    runtimeMetricScrapeConfigSetInputSchema,
    runtimeMetricStreamQuerySchema,
    type RuntimeMetricEmitInput,
    type RuntimeMetricEmitResult,
    type RuntimeMetricScrapeConfig,
    type RuntimeMetricScrapeConfigDeleteResult,
    type RuntimeMetricScrapeConfigSetInput,
    type RuntimeMetricStreamEvent,
    type RuntimeMetricStreamQuery,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeH05MetricsDomainPort,
    type RuntimeH05MetricsDomainCall,
} from './runtime-h05-metrics.domain-port'

import type { RuntimeDomainError } from './runtime-domain-gateway.service'
import type { NodeState } from '../../node/services/node-state/node-state.service'

export class RuntimeH05MetricsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeH05MetricsInvalidArgumentError'
    }
}

export class RuntimeH05MetricsPayloadTooLargeError extends Error {
    readonly code = 'PAYLOAD_TOO_LARGE' as const
    readonly reason = 'payload_too_large' as const

    constructor(message = 'Metric payload is too large') {
        super(message)
        this.name = 'RuntimeH05MetricsPayloadTooLargeError'
    }
}

export type RuntimeH05MetricsServiceError =
    | RuntimeDomainError
    | RuntimeH05MetricsInvalidArgumentError
    | RuntimeH05MetricsPayloadTooLargeError

export type RuntimeH05MetricsServiceShape = {
    readonly emit: (
        call: RuntimeH05MetricsDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeMetricEmitResult,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsDomainPort | NodeState
    >
    readonly stream: (
        call: RuntimeH05MetricsDomainCall,
        query: unknown
    ) => Effect.Effect<
        AsyncIterable<RuntimeMetricStreamEvent>,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsDomainPort | NodeState
    >
    readonly getScrapeConfig: (
        call: RuntimeH05MetricsDomainCall
    ) => Effect.Effect<
        RuntimeMetricScrapeConfig,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsDomainPort | NodeState
    >
    readonly setScrapeConfig: (
        call: RuntimeH05MetricsDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeMetricScrapeConfig,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsDomainPort | NodeState
    >
    readonly deleteScrapeConfig: (
        call: RuntimeH05MetricsDomainCall
    ) => Effect.Effect<
        RuntimeMetricScrapeConfigDeleteResult,
        RuntimeH05MetricsServiceError,
        RuntimeH05MetricsDomainPort | NodeState
    >
}

function validateEmitInput(input: unknown): RuntimeMetricEmitInput {
    let bytes: number
    try {
        bytes = Buffer.byteLength(JSON.stringify(input), 'utf8')
    } catch {
        throw new RuntimeH05MetricsInvalidArgumentError(
            'invalid_emit_payload',
            'Metric emit payload is invalid'
        )
    }
    if (bytes > RUNTIME_METRIC_EMIT_MAX_BYTES) {
        throw new RuntimeH05MetricsPayloadTooLargeError(
            'Metric emit payload exceeds the declared bound'
        )
    }
    const parsed = runtimeMetricEmitInputSchema.safeParse(input)
    if (!parsed.success) {
        throw new RuntimeH05MetricsInvalidArgumentError(
            'invalid_emit_payload',
            'Metric emit payload is invalid'
        )
    }
    return parsed.data
}

function validateStreamQuery(input: unknown): RuntimeMetricStreamQuery {
    const parsed = runtimeMetricStreamQuerySchema.safeParse(input ?? {})
    if (!parsed.success) {
        throw new RuntimeH05MetricsInvalidArgumentError(
            'invalid_stream_query',
            'Metric stream query is invalid'
        )
    }
    return parsed.data
}

function validateScrapeInput(
    input: unknown
): RuntimeMetricScrapeConfigSetInput {
    const parsed = runtimeMetricScrapeConfigSetInputSchema.safeParse(input)
    if (!parsed.success) {
        throw new RuntimeH05MetricsInvalidArgumentError(
            'invalid_scrape_config',
            'Scrape configuration is invalid'
        )
    }
    return parsed.data
}

export class RuntimeH05MetricsService extends Context.Service<
    RuntimeH05MetricsService,
    RuntimeH05MetricsServiceShape
>()('node-agent/RuntimeH05MetricsService') {
    static readonly live = class RuntimeH05MetricsServiceImpl implements RuntimeH05MetricsServiceShape {
        emit(
            call: RuntimeH05MetricsDomainCall,
            input: unknown
        ): ReturnType<RuntimeH05MetricsServiceShape['emit']> {
            return Effect.gen(function* () {
                const validated = yield* Effect.try({
                    try: () => validateEmitInput(input),
                    catch: (error) =>
                        error instanceof
                            RuntimeH05MetricsPayloadTooLargeError ||
                        error instanceof RuntimeH05MetricsInvalidArgumentError
                            ? error
                            : new RuntimeH05MetricsInvalidArgumentError(
                                  'invalid_emit_payload',
                                  'Metric emit payload is invalid'
                              ),
                })
                const port = yield* RuntimeH05MetricsDomainPort
                return yield* port.emit(call, validated)
            })
        }

        stream(
            call: RuntimeH05MetricsDomainCall,
            query: unknown
        ): ReturnType<RuntimeH05MetricsServiceShape['stream']> {
            return Effect.gen(function* () {
                const validated = yield* Effect.try({
                    try: () => validateStreamQuery(query),
                    catch: (error) =>
                        error instanceof RuntimeH05MetricsInvalidArgumentError
                            ? error
                            : new RuntimeH05MetricsInvalidArgumentError(
                                  'invalid_stream_query',
                                  'Metric stream query is invalid'
                              ),
                })
                const port = yield* RuntimeH05MetricsDomainPort
                return yield* port.stream(call, validated)
            })
        }

        getScrapeConfig(
            call: RuntimeH05MetricsDomainCall
        ): ReturnType<RuntimeH05MetricsServiceShape['getScrapeConfig']> {
            return Effect.gen(function* () {
                const port = yield* RuntimeH05MetricsDomainPort
                return yield* port.getScrapeConfig(call)
            })
        }

        setScrapeConfig(
            call: RuntimeH05MetricsDomainCall,
            input: unknown
        ): ReturnType<RuntimeH05MetricsServiceShape['setScrapeConfig']> {
            return Effect.gen(function* () {
                const validated = yield* Effect.try({
                    try: () => validateScrapeInput(input),
                    catch: (error) =>
                        error instanceof RuntimeH05MetricsInvalidArgumentError
                            ? error
                            : new RuntimeH05MetricsInvalidArgumentError(
                                  'invalid_scrape_config',
                                  'Scrape configuration is invalid'
                              ),
                })
                const port = yield* RuntimeH05MetricsDomainPort
                return yield* port.setScrapeConfig(call, validated)
            })
        }

        deleteScrapeConfig(
            call: RuntimeH05MetricsDomainCall
        ): ReturnType<RuntimeH05MetricsServiceShape['deleteScrapeConfig']> {
            return Effect.gen(function* () {
                const port = yield* RuntimeH05MetricsDomainPort
                return yield* port.deleteScrapeConfig(call)
            })
        }
    }
}
