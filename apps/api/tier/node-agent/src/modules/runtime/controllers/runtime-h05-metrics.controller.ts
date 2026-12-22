import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeMetricsContract,
    runtimeProcedureForPath,
    type RuntimeMetricEmitInput,
    type RuntimeMetricScrapeConfigSetInput,
    type RuntimeMetricStreamEvent,
} from '@deployer/runtime-app-contracts'

import { RuntimeH05MetricsService } from '../services/runtime-h05-metrics.service'
import {
    RuntimeH05MetricsInvalidArgumentError,
    RuntimeH05MetricsPayloadTooLargeError,
} from '../services/runtime-h05-metrics.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'
import { RuntimeService, type RuntimeInfo } from '../services/runtime.service'

import {
    domainCallOf,
    featureUnsupported,
    headerValue,
    jsonBytesOf,
    mapRuntimeError,
    payloadTooLargeFailure,
    permissionDenied,
    recordUsageBytes,
    runtimeError,
    runtimeGate,
    scopeDeniedMessage,
    unwrapBody,
    type RuntimeErrorBuilders,
} from './runtime.controller'

const H05_SCOPES: Readonly<Record<string, string>> = {
    '/v1/metrics/emit': 'metrics.write',
    '/v1/metrics/stream': 'metrics.read',
    '/v1/metrics/scrape-config': 'metrics.read',
}

function scopeForH05(path: string, method: string): string {
    if (
        path === '/v1/metrics/scrape-config' &&
        method.toUpperCase() !== 'GET'
    ) {
        return 'metrics.write'
    }
    return H05_SCOPES[path] ?? 'metrics.read'
}

/**
 * Gate H05 metric procedures on scope then advertised `metrics` feature.
 * Uses `runtimeGate` once the protocol registry includes the H05 additions;
 * until then it enforces the same registry additions locally.
 */
function h05MetricsGate(
    context: UnixContext,
    errors: RuntimeErrorBuilders,
    path: string,
    method: string
): Effect.Effect<RuntimeInfo, unknown, RuntimeService> {
    if (runtimeProcedureForPath(path, method) !== undefined) {
        return runtimeGate(context, errors, path, method)
    }
    const scope = scopeForH05(path, method)
    if (!context.workload.scopes.includes(scope)) {
        return Effect.fail(
            errors.PERMISSION_DENIED(
                permissionDenied(scopeDeniedMessage(scope), context)
            )
        )
    }
    return Effect.gen(function* () {
        const runtime = yield* RuntimeService
        const info = yield* runtime.info()
        if (!info.features.includes('metrics')) {
            return yield* Effect.fail(
                errors.FAILED_PRECONDITION(
                    featureUnsupported('metrics', info, context)
                )
            )
        }
        return info
    })
}

function mapH05Error(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): unknown {
    if (error instanceof RuntimeH05MetricsInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: error.message,
                reason: error.reason,
            })
        )
    }
    if (error instanceof RuntimeH05MetricsPayloadTooLargeError) {
        return payloadTooLargeFailure(
            context,
            errors,
            error.message,
            error.reason
        )
    }
    return mapRuntimeError(error, context, errors)
}

function mapH05<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error) => mapH05Error(error, context, errors))
    )
}

function recordUsage(
    context: UnixContext,
    bytesIn: number,
    bytesOut: number
): Effect.Effect<void> {
    return Effect.serviceOption(RuntimeUsageMeter).pipe(
        Effect.flatMap((meter) =>
            Effect.sync(() => {
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    bytesIn,
                    bytesOut
                )
            })
        )
    )
}

function runIdempotent<T, E, R>(
    context: UnixContext,
    procedureName: string,
    body: unknown,
    execute: () => Effect.Effect<T, E, R>
) {
    return Effect.gen(function* () {
        const idempotency = yield* RuntimeIdempotencyService
        const result = yield* idempotency.run(
            {
                workload: {
                    workloadId: context.workload.workloadId,
                    deploymentId: context.workload.deploymentId,
                },
                procedure: procedureName,
                key: headerValue(context, 'idempotency-key'),
                body,
                requestId: context.requestId,
            },
            execute
        )
        return result.value
    })
}

/**
 * H05 node-agent runtime procedures: app metric emit/stream and scrape-config
 * self-service proxied to the runtime domain app routes.
 */
@Controller()
export class RuntimeH05MetricsController {
    emit() {
        return procedure(runtimeMetricsContract.emit)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* h05MetricsGate(
                    context,
                    errors,
                    '/v1/metrics/emit',
                    'POST'
                )
                const body = unwrapBody(input) as RuntimeMetricEmitInput
                const service = yield* RuntimeH05MetricsService
                const result = yield* mapH05(
                    runIdempotent(context, 'metrics.emit', body, () =>
                        service.emit(domainCallOf(context), body)
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    stream() {
        return procedure(runtimeMetricsContract.stream)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* h05MetricsGate(
                    context,
                    errors,
                    '/v1/metrics/stream',
                    'GET'
                )
                const service = yield* RuntimeH05MetricsService
                const query = input.query
                const events = yield* mapH05(
                    service.stream(domainCallOf(context), query),
                    context,
                    errors
                )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                const meterService = Option.isSome(meter)
                    ? meter.value
                    : undefined
                return (async function* (): AsyncGenerator<RuntimeMetricStreamEvent> {
                    const iterator = events[Symbol.asyncIterator]()
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            const event = step.value
                            recordUsageBytes(
                                meterService,
                                context,
                                0,
                                jsonBytesOf(event)
                            )
                            yield event
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }

    scrapeConfigGet() {
        return procedure(runtimeMetricsContract.scrapeConfig.get)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* h05MetricsGate(
                    context,
                    errors,
                    '/v1/metrics/scrape-config',
                    'GET'
                )
                const service = yield* RuntimeH05MetricsService
                const result = yield* mapH05(
                    service.getScrapeConfig(domainCallOf(context)),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    scrapeConfigSet() {
        return procedure(runtimeMetricsContract.scrapeConfig.set)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* h05MetricsGate(
                    context,
                    errors,
                    '/v1/metrics/scrape-config',
                    'POST'
                )
                const body = unwrapBody(
                    input
                ) as RuntimeMetricScrapeConfigSetInput
                const service = yield* RuntimeH05MetricsService
                const result = yield* mapH05(
                    runIdempotent(
                        context,
                        'metrics.scrapeConfig.set',
                        body,
                        () =>
                            service.setScrapeConfig(domainCallOf(context), body)
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    scrapeConfigDelete() {
        return procedure(runtimeMetricsContract.scrapeConfig.delete)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* h05MetricsGate(
                    context,
                    errors,
                    '/v1/metrics/scrape-config',
                    'DELETE'
                )
                const service = yield* RuntimeH05MetricsService
                const result = yield* mapH05(
                    runIdempotent(
                        context,
                        'metrics.scrapeConfig.delete',
                        {},
                        () => service.deleteScrapeConfig(domainCallOf(context))
                    ),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }
}
