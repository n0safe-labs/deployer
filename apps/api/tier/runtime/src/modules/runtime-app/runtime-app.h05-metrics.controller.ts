import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { ORPCError } from '@orpc/server'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import type {
    RuntimeScope,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    domainAppMetricsEmitContract,
    domainAppMetricsScrapeConfigDeleteContract,
    domainAppMetricsScrapeConfigGetContract,
    domainAppMetricsScrapeConfigSetContract,
    domainAppMetricsStreamContract,
} from '@deployer/runtime-app-contracts/modules/metrics/domain'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG03Error,
    type G03ContractErrorOptions,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeH05MetricsPayloadTooLargeError } from './runtime-app.h05-metrics.rules'
import { RuntimeH05MetricsService } from './runtime-app.h05-metrics.service'

const METRICS_READ_SCOPES = [
    'metrics.read',
] as const satisfies readonly RuntimeScope[]
// `metrics.write` is the new H05 scope; the protocol integration worker adds it
// to the shared RUNTIME_SCOPE_CATALOGUE (meta/protocol.ts is outside H05).
const METRICS_WRITE_SCOPES = [
    'metrics.write',
] as unknown as readonly RuntimeScope[]

type H05ErrorBuilders = G03ErrorBuilders & {
    readonly PAYLOAD_TOO_LARGE?: (options: G03ContractErrorOptions) => unknown
}

function headerOf(context: unknown, name: string): string | null {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    if (request === null || typeof request !== 'object') return null
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers === null || headers === undefined) return null
    if (typeof (headers as { get?: unknown }).get === 'function') {
        const value = (headers as { get(name: string): string | null }).get(
            name
        )
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    if (typeof headers !== 'object') return null
    const record = headers as Record<string, unknown>
    let value: unknown = record[name]
    if (value === undefined) value = record[name.toLowerCase()]
    if (value === undefined) {
        const matchingKey = Object.keys(record).find(
            (key) => key.toLowerCase() === name.toLowerCase()
        )
        if (matchingKey !== undefined) value = record[matchingKey]
    }
    if (Array.isArray(value)) value = value[0]
    return typeof value === 'string' && value.length > 0 ? value : null
}

function mapH05Error(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: G03ErrorBuilders
): unknown {
    if (error instanceof RuntimeH05MetricsPayloadTooLargeError) {
        const options: G03ContractErrorOptions = {
            message: error.message,
            data: {
                statusCode: 413,
                code: 'RESOURCE_EXHAUSTED',
                message: error.message,
                reason: error.reason,
                orpcCode: 'PAYLOAD_TOO_LARGE',
                requestId: claims.requestId,
                details: {
                    reason: error.reason,
                    ...(claims.traceparent === null
                        ? {}
                        : { traceparent: claims.traceparent }),
                },
            },
        }
        const builder = (errors as H05ErrorBuilders).PAYLOAD_TOO_LARGE
        return builder !== undefined
            ? builder(options)
            : new ORPCError('PAYLOAD_TOO_LARGE', {
                  message: options.message,
                  data: options.data,
              })
    }
    return mapRuntimeAppG03Error(error, claims, errors)
}

/**
 * H05 runtime-domain app metric routes: emit/stream samples and self-service
 * scrape configuration. Each route declares exactly one access middleware and
 * scopes strictly from verified workload assertion claims.
 */
@Controller()
export class RuntimeAppH05MetricsController {
    @Implement(domainAppMetricsEmitContract)
    emit() {
        return procedure(domainAppMetricsEmitContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    METRICS_WRITE_SCOPES
                )
                const service = yield* RuntimeH05MetricsService
                return yield* service
                    .emit(
                        claims,
                        bodyOf(input),
                        headerOf(context, 'idempotency-key')
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapH05Error(
                                error,
                                claims,
                                errors as unknown as G03ErrorBuilders
                            )
                        )
                    )
            })
    }

    @Implement(domainAppMetricsStreamContract)
    stream() {
        return procedure(domainAppMetricsStreamContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    METRICS_READ_SCOPES
                )
                const service = yield* RuntimeH05MetricsService
                return yield* service
                    .stream(claims, queryOf(input ?? {}, {}))
                    .pipe(
                        Effect.mapError((error) =>
                            mapH05Error(
                                error,
                                claims,
                                errors as unknown as G03ErrorBuilders
                            )
                        )
                    )
            })
    }

    @Implement(domainAppMetricsScrapeConfigGetContract)
    scrapeConfigGet() {
        return procedure(domainAppMetricsScrapeConfigGetContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    METRICS_READ_SCOPES
                )
                const service = yield* RuntimeH05MetricsService
                return yield* service
                    .getScrapeConfig(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapH05Error(
                                error,
                                claims,
                                errors as unknown as G03ErrorBuilders
                            )
                        )
                    )
            })
    }

    @Implement(domainAppMetricsScrapeConfigSetContract)
    scrapeConfigSet() {
        return procedure(domainAppMetricsScrapeConfigSetContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    METRICS_WRITE_SCOPES
                )
                const service = yield* RuntimeH05MetricsService
                return yield* service
                    .setScrapeConfig(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapH05Error(
                                error,
                                claims,
                                errors as unknown as G03ErrorBuilders
                            )
                        )
                    )
            })
    }

    @Implement(domainAppMetricsScrapeConfigDeleteContract)
    scrapeConfigDelete() {
        return procedure(domainAppMetricsScrapeConfigDeleteContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    METRICS_WRITE_SCOPES
                )
                const service = yield* RuntimeH05MetricsService
                return yield* service
                    .deleteScrapeConfig(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapH05Error(
                                error,
                                claims,
                                errors as unknown as G03ErrorBuilders
                            )
                        )
                    )
            })
    }
}
