import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import { runtimeProcedureForPath } from '@deployer/runtime-app-contracts'
import {
    COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    runtimeMetricsCollectorRunContract,
    runtimeMetricsCollectorsListContract,
    type RuntimeMetricCollectorRunInput,
} from '@deployer/runtime-app-contracts/modules/collectors/index'

import {
    RuntimeDomainConflictError,
    RuntimeDomainInvalidArgumentError,
    RuntimeDomainPreconditionError,
    RuntimeDomainUnavailableError,
} from '../services/runtime-domain-gateway.service'
import { RuntimeH05CollectorsService } from '../services/runtime-h05-collectors.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'
import { RuntimeService } from '../services/runtime.service'

import {
    domainCallOf,
    featureUnsupported,
    headerValue,
    jsonBytesOf,
    mapRuntimeError,
    permissionDenied,
    recordUsageBytes,
    runtimeError,
    runtimeGate,
    scopeDeniedMessage,
    unwrapBodyPart,
    type ContractErrorOptions,
    type RuntimeErrorBuilders,
} from './runtime.controller'

type H05ErrorBuilders = RuntimeErrorBuilders & {
    readonly UNAUTHENTICATED: (options: ContractErrorOptions) => unknown
    readonly INTERNAL: (options: ContractErrorOptions) => unknown
    readonly ABORTED: (options: ContractErrorOptions) => unknown
}

function collectorGate(
    context: UnixContext,
    errors: RuntimeErrorBuilders,
    path: string,
    method: string
) {
    if (runtimeProcedureForPath(path, method) !== undefined) {
        return runtimeGate(context, errors, path, method)
    }
    const addition = COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS.find(
        (candidate) => candidate.method === method && candidate.path === path
    )
    if (addition === undefined) {
        return runtimeGate(context, errors, path, method)
    }
    const scope = addition.scope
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
        if (!info.features.includes(addition.feature)) {
            return yield* Effect.fail(
                errors.FAILED_PRECONDITION(
                    featureUnsupported(addition.feature, info, context)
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
    if (error instanceof RuntimeDomainUnavailableError) {
        const retryable =
            error.reason === 'collector_upstream_failed' ||
            error.reason === 'collector_run_failed' ||
            error.details?.retryable === true
        if (retryable) {
            const builders = errors as H05ErrorBuilders
            return builders.UNAVAILABLE(
                runtimeError(context, {
                    statusCode: 503,
                    code: 'UNAVAILABLE',
                    message: 'Collector run failed upstream',
                    reason: error.reason,
                    retryable: true,
                    details: { target: error.target, ...(error.details ?? {}) },
                })
            )
        }
    }
    if (error instanceof RuntimeDomainPreconditionError) {
        return errors.FAILED_PRECONDITION(
            runtimeError(context, {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                message: `Collector dependency is missing: ${error.reason}`,
                reason: error.reason,
                details: error.details,
            })
        )
    }
    if (error instanceof RuntimeDomainConflictError) {
        return errors.CONFLICT(
            runtimeError(context, {
                statusCode: 409,
                code: 'CONFLICT',
                message: 'Collector lease conflict',
                reason: error.reason,
                details: { target: error.target, ...(error.details ?? {}) },
            })
        )
    }
    if (error instanceof RuntimeDomainInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Collector request is invalid',
                reason: error.reason,
            })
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
 * H05 node-agent collector procedures: list platform collector state and
 * trigger one bounded collector tick through the runtime domain port. The
 * registry gate checks `metrics.read`/`metrics.write` and the `metrics`
 * feature; mutations use the idempotency service.
 */
@Controller()
export class RuntimeH05CollectorsController {
    list() {
        return procedure(runtimeMetricsCollectorsListContract)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* collectorGate(
                    context,
                    errors,
                    '/v1/metrics/collectors',
                    'GET'
                )
                const service = yield* RuntimeH05CollectorsService
                const result = yield* mapH05(
                    service.list(domainCallOf(context)),
                    context,
                    errors
                )
                yield* recordUsage(context, 0, jsonBytesOf(result))
                return result
            })
    }

    run() {
        return procedure(runtimeMetricsCollectorRunContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* collectorGate(
                    context,
                    errors,
                    '/v1/metrics/collectors/{collectorId}/run',
                    'POST'
                )
                const params = input.params as {
                    readonly collectorId: string
                }
                const body = (unwrapBodyPart(input) ??
                    {}) as RuntimeMetricCollectorRunInput
                const service = yield* RuntimeH05CollectorsService
                const result = yield* mapH05(
                    runIdempotent(
                        context,
                        'metrics.collectors.run',
                        { collectorId: params.collectorId, body },
                        () =>
                            service.run(
                                domainCallOf(context),
                                params.collectorId,
                                body
                            )
                    ),
                    context,
                    errors
                )
                yield* recordUsage(
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result)
                )
                return result
            })
    }
}
