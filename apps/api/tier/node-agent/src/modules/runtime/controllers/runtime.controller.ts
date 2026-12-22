import { Controller } from '@nestjs/common'
import { ORPCError, withEventMeta } from '@orpc/server'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    encodeRuntimeEventCursor,
    encodeRuntimeLogHistoryCursor,
    runtimeConfigContract,
    runtimeDatabasesContract,
    runtimeDiscoveryContract,
    runtimeEventsContract,
    runtimeFlagsContract,
    runtimeHealthContract,
    runtimeJobsContract,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeMetricsContract,
    runtimeProcessesContract,
    runtimeSchedulesContract,
    runtimeSecretsContract,
    runtimeStorageContract,
    runtimeUsageContract,
    runtimeProcedureFeature,
    runtimeProcedureForPath,
    type RuntimeConfigWatchEvent,
    type RuntimeFeature,
    type RuntimeFlagWatchEvent,
    type RuntimeLifecycleEvent,
    type RuntimeLogLine,
    type RuntimeLogStreamQuery,
    type RuntimeProcessLogLine,
} from '@deployer/runtime-app-contracts'

import { DockerEngineError } from '../../../network/doors/docker-engine/docker-engine'
import { MeshNoReplica } from '../../mesh/mesh.errors'
import {
    RuntimeConfigPreconditionError,
    RuntimeConfigService,
    checkConfigIfMatch,
} from '../services/runtime-config.service'
import {
    RuntimeDatabasesInvalidArgumentError,
    RuntimeDatabasesService,
} from '../services/runtime-databases.service'
import {
    RuntimeDeploymentMismatchError,
    RuntimeDeploymentService,
} from '../services/runtime-deployment.service'
import { RuntimeDiscoveryWaitTimeoutError } from '../services/runtime-discovery-health.service'
import {
    RuntimeDomainConflictError,
    RuntimeDomainCursorExpiredError,
    RuntimeDomainDeadlineExceededError,
    RuntimeDomainInvalidArgumentError,
    RuntimeDomainInvalidCursorError,
    RuntimeDomainNotFoundError,
    RuntimeDomainPayloadTooLargeError,
    RuntimeDomainPermissionDeniedError,
    RuntimeDomainPreconditionError,
    RuntimeDomainResourceExhaustedError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
} from '../services/runtime-domain-gateway.service'
import {
    RuntimeEventsInvalidArgumentError,
    RuntimeEventsService,
} from '../services/runtime-events.service'
import {
    RuntimeFlagsInvalidSubjectError,
    RuntimeFlagsService,
} from '../services/runtime-flags.service'
import {
    RuntimeHealthInvalidArgumentError,
    RuntimeHealthPayloadTooLargeError,
    RuntimeHealthService,
    RuntimeHealthUnsupportedRunnerError,
} from '../services/runtime-health.service'
import {
    RuntimeIdempotencyConflictError,
    RuntimeIdempotencyInvalidKeyError,
    RuntimeIdempotencyService,
    RuntimeIdempotencyStoreUnavailableError,
} from '../services/runtime-idempotency.service'
import {
    RuntimeJobsInvalidArgumentError,
    RuntimeJobsService,
} from '../services/runtime-jobs.service'
import { RuntimeLogCursorInvalid } from '../services/runtime-log-cursor'
import {
    RuntimeLogsInvalidArgumentError,
    RuntimeLogsPayloadTooLargeError,
    RuntimeLogsService,
    type RuntimeLogHistoryLine,
} from '../services/runtime-logs.service'
import {
    RuntimeMetricsInvalidArgumentError,
    RuntimeMetricsService,
} from '../services/runtime-metrics.service'
import {
    RuntimeProcessesInvalidArgumentError,
    RuntimeProcessesService,
} from '../services/runtime-processes.service'
import {
    RuntimeSchedulesInvalidArgumentError,
    RuntimeSchedulesService,
} from '../services/runtime-schedules.service'
import {
    RuntimeSecretsInvalidArgumentError,
    RuntimeSecretsService,
} from '../services/runtime-secrets.service'
import {
    RuntimeStorageInvalidArgumentError,
    RuntimeStorageService,
} from '../services/runtime-storage.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'
import {
    RuntimeUsageInvalidArgumentError,
    RuntimeUsageQuotaPolicyUnavailableError,
    RuntimeUsageService,
    RuntimeUsageStoreUnavailableError,
} from '../services/runtime-usage.service'
import { RuntimeService, type RuntimeInfo } from '../services/runtime.service'

export type RuntimeErrorCode =
    | 'INVALID_ARGUMENT'
    | 'UNAUTHENTICATED'
    | 'PERMISSION_DENIED'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'FAILED_PRECONDITION'
    | 'RESOURCE_EXHAUSTED'
    | 'UNAVAILABLE'
    | 'DEADLINE_EXCEEDED'
    | 'INTERNAL'
    | 'ABORTED'

export type ContractErrorOptions = {
    readonly message: string
    readonly data: {
        readonly statusCode: number
        readonly code: RuntimeErrorCode
        readonly message: string
        readonly orpcCode: string
        readonly reason?: string
        readonly retryable?: boolean
        readonly retryAfterMs?: number
        readonly requestId?: string
        readonly details?: Record<string, unknown>
    }
}

export type RuntimeErrorBuilders = {
    readonly INVALID_ARGUMENT: (options: ContractErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: ContractErrorOptions) => unknown
    readonly NOT_FOUND: (options: ContractErrorOptions) => unknown
    readonly CONFLICT: (options: ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: ContractErrorOptions) => unknown
    readonly RESOURCE_EXHAUSTED: (options: ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: ContractErrorOptions) => unknown
    readonly DEADLINE_EXCEEDED: (options: ContractErrorOptions) => unknown
    readonly PAYLOAD_TOO_LARGE?: (options: ContractErrorOptions) => unknown
}

export function traceparentOf(context: UnixContext): string | undefined {
    const traceparent = (
        context as UnixContext & { readonly traceparent?: string }
    ).traceparent
    return typeof traceparent === 'string' && traceparent.trim() !== ''
        ? traceparent
        : undefined
}

export function errorContextDetails(
    context: UnixContext,
    extra: Record<string, unknown> = {}
): Record<string, unknown> {
    const traceparent = traceparentOf(context)
    return {
        ...extra,
        ...(traceparent === undefined ? {} : { traceparent }),
    }
}

export function runtimeError(
    context: UnixContext,
    options: {
        readonly statusCode: number
        readonly code: RuntimeErrorCode
        readonly message: string
        readonly reason?: string
        readonly retryable?: boolean
        readonly retryAfterMs?: number
        readonly details?: Record<string, unknown>
    }
): ContractErrorOptions {
    const details = errorContextDetails(context, {
        ...(options.reason === undefined ? {} : { reason: options.reason }),
        ...(options.details ?? {}),
    })
    return {
        message: options.message,
        data: {
            statusCode: options.statusCode,
            code: options.code,
            message: options.message,
            orpcCode: options.code,
            ...(options.reason === undefined ? {} : { reason: options.reason }),
            ...(options.retryable === undefined
                ? {}
                : { retryable: options.retryable }),
            ...(options.retryAfterMs === undefined
                ? {}
                : { retryAfterMs: options.retryAfterMs }),
            requestId: context.requestId,
            details,
        },
    }
}

export function payloadTooLarge(
    context: UnixContext,
    message: string,
    reason = 'payload_too_large'
): ContractErrorOptions {
    const details = errorContextDetails(context, { reason })
    return {
        message,
        data: {
            statusCode: 413,
            code: 'RESOURCE_EXHAUSTED',
            message,
            orpcCode: 'PAYLOAD_TOO_LARGE',
            reason,
            requestId: context.requestId,
            details,
        },
    }
}

export function payloadTooLargeFailure(
    context: UnixContext,
    errors: RuntimeErrorBuilders,
    message: string,
    reason = 'payload_too_large'
): unknown {
    const options = payloadTooLarge(context, message, reason)
    const builder = errors.PAYLOAD_TOO_LARGE
    return builder !== undefined
        ? builder(options)
        : new ORPCError('PAYLOAD_TOO_LARGE', {
              message: options.message,
              data: options.data,
          })
}

export function domainCallOf(context: UnixContext): RuntimeDomainCall {
    return {
        workload: context.workload,
        requestId: context.requestId,
        traceparent: traceparentOf(context) ?? null,
        idempotencyKey: headerValue(context, 'idempotency-key') ?? null,
    }
}

export function unwrapBody(input: unknown): unknown {
    if (
        typeof input === 'object' &&
        input !== null &&
        'body' in input &&
        (input as { readonly body?: unknown }).body !== undefined
    ) {
        return (input as { readonly body: unknown }).body
    }
    return input
}

export function unwrapBodyPart(input: unknown): unknown {
    if (typeof input === 'object' && input !== null && 'params' in input) {
        return (input as { readonly body?: unknown }).body ?? {}
    }
    return unwrapBody(input) ?? {}
}

export function jsonBytesOf(value: unknown): number {
    try {
        const serialized: unknown = JSON.stringify(value)
        return typeof serialized === 'string'
            ? Buffer.byteLength(serialized, 'utf8')
            : 0
    } catch {
        return 0
    }
}

export function recordUsageBytes(
    meter: RuntimeUsageMeter['Service'] | undefined,
    context: UnixContext,
    bytesIn: number,
    bytesOut: number
): void {
    if (meter === undefined) return
    meter.recordBytesSync(
        context.workload,
        bytesIn,
        bytesOut,
        context.requestId,
        traceparentOf(context) ?? null
    )
}

export function runtimeGate(
    context: UnixContext,
    errors: RuntimeErrorBuilders,
    path: string,
    method?: string
): Effect.Effect<RuntimeInfo, unknown, RuntimeService> {
    const scope = requireScopeFor(path, method)
    if (scope !== null && !context.workload.scopes.includes(scope)) {
        return Effect.fail(
            errors.PERMISSION_DENIED(
                permissionDenied(scopeDeniedMessage(scope), context)
            )
        )
    }
    return Effect.gen(function* () {
        const runtime = yield* RuntimeService
        const info = yield* runtime.info()
        const feature = requireFeatureFor(path, method)
        if (!info.features.includes(feature)) {
            return yield* Effect.fail(
                errors.FAILED_PRECONDITION(
                    featureUnsupported(feature, info, context)
                )
            )
        }
        return info
    })
}

export function headerValue(
    context: UnixContext,
    name: string
): string | undefined {
    const headers = context.request.headers as Record<
        string,
        string | string[] | undefined
    >
    const value = headers[name] ?? headers[name.toLowerCase()]
    const first = Array.isArray(value) ? value[0] : value
    return first
}

export function requireFeatureFor(
    path: string,
    method?: string
): RuntimeFeature {
    const feature =
        runtimeProcedureForPath(path, method)?.feature ??
        runtimeProcedureFeature(path)
    if (feature === undefined) {
        throw new Error(`No feature is mapped to runtime procedure ${path}`)
    }
    return feature
}

export function requireScopeFor(path: string, method?: string): string | null {
    const definition = runtimeProcedureForPath(path, method)
    if (definition === undefined) {
        throw new Error(`No procedure is mapped to runtime path ${path}`)
    }
    return definition.scope
}

export function scopeDeniedMessage(scope: string): string {
    return `Workload token lacks required scope: ${scope}`
}

export function permissionDenied(message: string, context: UnixContext) {
    return runtimeError(context, {
        statusCode: 403,
        code: 'PERMISSION_DENIED',
        message,
    })
}

export function featureUnsupported(
    feature: RuntimeFeature,
    info: RuntimeInfo,
    context: UnixContext
) {
    const message = `The runtime does not advertise the required feature '${feature}'`
    return runtimeError(context, {
        statusCode: 412,
        code: 'FAILED_PRECONDITION',
        message,
        details: {
            feature,
            supportedFeatures: [...info.features],
            requestId: context.requestId,
        },
    })
}

export function notFound(message: string, context: UnixContext) {
    return runtimeError(context, {
        statusCode: 404,
        code: 'NOT_FOUND',
        message,
    })
}

export function unavailable(
    message: string,
    context: UnixContext,
    details?: Record<string, unknown>
) {
    return runtimeError(context, {
        statusCode: 503,
        code: 'UNAVAILABLE',
        message,
        ...(details === undefined ? {} : { details }),
    })
}

export function invalidArgument(message: string, context: UnixContext) {
    return runtimeError(context, {
        statusCode: 400,
        code: 'INVALID_ARGUMENT',
        message,
    })
}

export function mapRuntimeError(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders,
    fallback: {
        readonly reason: string
        readonly message: string
    } = {
        reason: 'domain_unavailable',
        message: 'Runtime service is unavailable',
    }
): unknown {
    if (error instanceof RuntimeDomainNotFoundError) {
        return errors.NOT_FOUND(
            runtimeError(context, {
                statusCode: 404,
                code: 'NOT_FOUND',
                message: 'Runtime resource not found',
                reason: error.reason,
            })
        )
    }
    if (error instanceof RuntimeDomainCursorExpiredError) {
        return errors.FAILED_PRECONDITION(
            runtimeError(context, {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Runtime watch cursor expired; reload the snapshot',
                reason: 'cursor_expired',
            })
        )
    }
    if (error instanceof RuntimeDomainInvalidCursorError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Malformed watch cursor',
                reason: 'invalid_cursor',
            })
        )
    }
    if (error instanceof RuntimeDomainDeadlineExceededError) {
        return errors.DEADLINE_EXCEEDED(
            runtimeError(context, {
                statusCode: 504,
                code: 'DEADLINE_EXCEEDED',
                message: 'Runtime request deadline exceeded',
                reason: error.reason,
            })
        )
    }
    if (error instanceof RuntimeDomainUnavailableError) {
        return errors.UNAVAILABLE(
            runtimeError(context, {
                statusCode: 503,
                code: 'UNAVAILABLE',
                message: 'Runtime service is unavailable',
                reason:
                    error.reason === '' ? 'domain_unavailable' : error.reason,
                details: { target: error.target, ...(error.details ?? {}) },
            })
        )
    }
    if (error instanceof RuntimeDomainPermissionDeniedError) {
        return errors.PERMISSION_DENIED(
            runtimeError(context, {
                statusCode: 403,
                code: 'PERMISSION_DENIED',
                message: 'Runtime permission denied',
                reason: error.reason,
                details: { target: error.target },
            })
        )
    }
    if (error instanceof RuntimeDomainConflictError) {
        return errors.CONFLICT(
            runtimeError(context, {
                statusCode: 409,
                code: 'CONFLICT',
                message: 'Runtime conflict',
                reason: error.reason,
                details: { target: error.target, ...(error.details ?? {}) },
            })
        )
    }
    if (error instanceof RuntimeDomainResourceExhaustedError) {
        const retryAfterMs = error.retryAfterMs
        return errors.RESOURCE_EXHAUSTED(
            runtimeError(context, {
                statusCode: 429,
                code: 'RESOURCE_EXHAUSTED',
                message: 'Runtime resource exhausted',
                reason: error.reason,
                retryable: true,
                ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
                details: {
                    target: error.target,
                    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
                },
            })
        )
    }
    if (error instanceof RuntimeDeploymentMismatchError) {
        return errors.UNAVAILABLE(
            runtimeError(context, {
                statusCode: 503,
                code: 'UNAVAILABLE',
                message: 'Runtime service is unavailable',
                reason: 'deployment_identity_mismatch',
            })
        )
    }
    if (error instanceof RuntimeConfigPreconditionError) {
        return errors.FAILED_PRECONDITION(
            runtimeError(context, {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                message:
                    'Runtime config ETag does not match the current revision',
                reason: 'etag_mismatch',
            })
        )
    }
    if (error instanceof RuntimeFlagsInvalidSubjectError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Flag subject id is invalid',
                reason: 'invalid_subject',
            })
        )
    }
    if (error instanceof RuntimeIdempotencyInvalidKeyError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Invalid idempotency key',
                reason: 'invalid_idempotency_key',
            })
        )
    }
    if (error instanceof RuntimeIdempotencyConflictError) {
        return errors.CONFLICT(
            runtimeError(context, {
                statusCode: 409,
                code: 'CONFLICT',
                message: 'Idempotency key conflict',
                reason: error.reason,
            })
        )
    }
    if (error instanceof RuntimeIdempotencyStoreUnavailableError) {
        return errors.UNAVAILABLE(
            runtimeError(context, {
                statusCode: 503,
                code: 'UNAVAILABLE',
                message: 'Runtime idempotency store is unavailable',
                reason: 'idempotency_store_unavailable',
            })
        )
    }
    if (error instanceof RuntimeDomainPreconditionError) {
        return errors.FAILED_PRECONDITION(
            runtimeError(context, {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                message: `Runtime precondition failed: ${error.reason}`,
                reason: error.reason,
                ...(error.details === undefined
                    ? {}
                    : { details: error.details }),
            })
        )
    }
    if (error instanceof RuntimeDomainInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: 'Runtime request is invalid',
                reason: error.reason,
            })
        )
    }
    if (error instanceof RuntimeDomainPayloadTooLargeError) {
        return payloadTooLargeFailure(
            context,
            errors,
            'Runtime payload is too large',
            error.reason
        )
    }
    if (
        error instanceof RuntimeLogsPayloadTooLargeError ||
        error instanceof RuntimeHealthPayloadTooLargeError
    ) {
        return payloadTooLargeFailure(
            context,
            errors,
            error.message,
            error.reason
        )
    }
    if (
        error instanceof RuntimeLogsInvalidArgumentError ||
        error instanceof RuntimeMetricsInvalidArgumentError ||
        error instanceof RuntimeHealthInvalidArgumentError ||
        error instanceof RuntimeUsageInvalidArgumentError ||
        error instanceof RuntimeStorageInvalidArgumentError ||
        error instanceof RuntimeDatabasesInvalidArgumentError ||
        error instanceof RuntimeSecretsInvalidArgumentError ||
        error instanceof RuntimeProcessesInvalidArgumentError ||
        error instanceof RuntimeJobsInvalidArgumentError ||
        error instanceof RuntimeSchedulesInvalidArgumentError ||
        error instanceof RuntimeEventsInvalidArgumentError
    ) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: error.message,
                reason: error.reason,
            })
        )
    }
    if (error instanceof RuntimeHealthUnsupportedRunnerError) {
        return errors.FAILED_PRECONDITION(
            runtimeError(context, {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                message: 'Health runner is not supported',
                reason: 'unsupported_runner',
            })
        )
    }
    if (
        error instanceof RuntimeUsageStoreUnavailableError ||
        error instanceof RuntimeUsageQuotaPolicyUnavailableError
    ) {
        return errors.UNAVAILABLE(
            runtimeError(context, {
                statusCode: 503,
                code: 'UNAVAILABLE',
                message: error.message,
                reason: error.reason,
            })
        )
    }
    if (error instanceof RuntimeDiscoveryWaitTimeoutError) {
        return errors.DEADLINE_EXCEEDED(
            runtimeError(context, {
                statusCode: 504,
                code: 'DEADLINE_EXCEEDED',
                message: 'Discovery wait timed out',
                reason: 'timeout',
                details: {
                    service: error.service,
                    timeoutMs: error.timeoutMs,
                },
            })
        )
    }
    return errors.UNAVAILABLE(
        runtimeError(context, {
            statusCode: 503,
            code: 'UNAVAILABLE',
            message: fallback.message,
            reason: fallback.reason,
        })
    )
}

/**
 * The node agent's runtime oRPC surface: declarative procedure bindings over
 * `RuntimeService` and the runtime domain services, nothing more.
 *
 * Authentication and context are the transport's job, not this controller's:
 * the app-owned Unix transport verifies the workload token and supplies the
 * `UnixContext` (workload, request, request id, Effect context) before any
 * handler runs, so each procedure here only reads its typed context and
 * delegates. Transport is not the Nest HTTP adapter, so routes are data the
 * transport assembly binds into its router, and `procedure(contract)` matches
 * the node-agent mesh controllers' precedent.
 *
 * Scope checks remain defence in depth beside the transport policy port, and
 * each procedure also refuses with typed `FAILED_PRECONDITION` when the
 * runtime does not advertise its required feature.
 */
@Controller()
export class RuntimeController {
    info() {
        return procedure(runtimeMetaContract.info)
            .$context<UnixContext>()
            .effect(function* () {
                const runtime = yield* RuntimeService
                // `meta.info` is always callable when authenticated, even
                // with an empty feature set, so clients can discover it.
                return yield* runtime.info()
            })
    }

    whoami() {
        return procedure(runtimeMetaContract.whoami)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/meta/whoami')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }
                return yield* runtime.whoami(context.workload, {
                    call: domainCallOf(context),
                    policy: {
                        workload: context.workload,
                        method: 'GET',
                        pathname: '/api/v1/meta/whoami',
                        procedure: '/v1/meta/whoami',
                        mutation: false,
                        requestId: context.requestId,
                    },
                })
            })
    }

    deployment() {
        return procedure(runtimeMetaContract.deployment)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                const scope = requireScopeFor('/v1/meta/deployment')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/meta/deployment')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }
                const deploymentService = yield* RuntimeDeploymentService
                return yield* deploymentService
                    .get({
                        workload: context.workload,
                        requestId: context.requestId,
                        traceparent: traceparentOf(context) ?? null,
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
            })
    }

    resolve() {
        return procedure(runtimeDiscoveryContract.resolve)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const scope = requireScopeFor('/v1/discovery/services/{name}')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/discovery/services')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }
                const name = input.params.name
                const message = `Unknown service: '${name}'`
                return yield* runtime.resolve(name).pipe(
                    Effect.catchIf(
                        (error): error is MeshNoReplica =>
                            error instanceof MeshNoReplica,
                        () =>
                            Effect.fail(
                                errors.NOT_FOUND(notFound(message, context))
                            )
                    )
                )
            })
    }

    list() {
        return procedure(runtimeDiscoveryContract.list)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                const scope = requireScopeFor('/v1/discovery/services')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/discovery/services')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }
                return yield* runtime.list()
            })
    }

    wait() {
        return procedure(runtimeDiscoveryContract.wait)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const scope = requireScopeFor(
                    '/v1/discovery/services/{name}/wait'
                )
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor(
                    '/v1/discovery/services/{name}/wait'
                )
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }
                const name = input.params.name
                const timeoutMs = input.query?.timeoutMs
                const pollIntervalMs = input.query?.pollIntervalMs
                return yield* runtime
                    .wait(name, {
                        ...(timeoutMs === undefined ? {} : { timeoutMs }),
                        ...(pollIntervalMs === undefined
                            ? {}
                            : { pollIntervalMs }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors, {
                                reason: 'discovery_unavailable',
                                message: 'Runtime discovery is unavailable',
                            })
                        )
                    )
            })
    }

    logs() {
        return procedure(runtimeLogsContract.query)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const scope = requireScopeFor('/v1/logs')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/logs')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }

                // The principal's deployment, never the query: a workload
                // cannot ask this node for another deployment's containers.
                const deploymentId = context.workload.deploymentId
                const notFoundMessage = `Deployment '${deploymentId}' was not found on this node`
                // `runtimeLogsQuerySchema` defaults `limit` to 300.
                const limit = input.query.limit
                const since = input.query.since
                return yield* Effect.catchIf(
                    runtime.logs(deploymentId, {
                        limit,
                        ...(since === undefined ? {} : { since }),
                    }),
                    (error: DockerEngineError) => error.status === 404,
                    () =>
                        Effect.fail(
                            errors.NOT_FOUND(notFound(notFoundMessage, context))
                        ),
                    (error: DockerEngineError) => {
                        const message = `Could not read logs for deployment '${deploymentId}': ${error.message}`
                        return Effect.fail(
                            errors.UNAVAILABLE(
                                unavailable(message, context, {
                                    engineStatus: error.status,
                                })
                            )
                        )
                    }
                )
            })
    }

    stream() {
        return procedure(runtimeLogsContract.stream)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const scope = requireScopeFor('/v1/logs/stream')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/logs/stream')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }

                const headerCursor = headerValue(context, 'last-event-id')
                const after = input.query.after ?? headerCursor
                const deploymentId = context.workload.deploymentId
                const query: RuntimeLogStreamQuery = {
                    ...input.query,
                    ...(after === undefined ? {} : { after }),
                }
                const lines = yield* runtime.stream(deploymentId, query).pipe(
                    Effect.mapError((error) => {
                        if (error instanceof RuntimeLogCursorInvalid) {
                            return errors.INVALID_ARGUMENT(
                                invalidArgument('Malformed log cursor', context)
                            )
                        }
                        const message = `Could not stream logs for deployment '${deploymentId}': ${error.message}`
                        return errors.UNAVAILABLE(
                            unavailable(message, context, {
                                engineStatus: error.status,
                            })
                        )
                    })
                )
                return (async function* (): AsyncGenerator<RuntimeLogLine> {
                    const iterator = lines[Symbol.asyncIterator]()
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            yield withEventMeta(step.value, {
                                id: step.value.id,
                            })
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }

    config() {
        return procedure(runtimeConfigContract.get)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                const scope = requireScopeFor('/v1/config')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/config')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }

                const configService = yield* RuntimeConfigService
                const ifMatch = headerValue(context, 'if-match')
                return yield* configService
                    .get({
                        workload: context.workload,
                        requestId: context.requestId,
                        traceparent: traceparentOf(context) ?? null,
                    })
                    .pipe(
                        Effect.flatMap((snapshot) =>
                            Effect.try({
                                try: () => {
                                    checkConfigIfMatch(snapshot, ifMatch)
                                },
                                catch: (error) => error,
                            }).pipe(Effect.as(snapshot))
                        ),
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
            })
    }

    configWatch() {
        return procedure(runtimeConfigContract.watch)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const scope = requireScopeFor('/v1/config/watch')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/config/watch')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }

                const configService = yield* RuntimeConfigService
                const after =
                    input.query?.after ?? headerValue(context, 'last-event-id')
                const chunks = yield* configService
                    .watch(
                        {
                            workload: context.workload,
                            requestId: context.requestId,
                            traceparent: traceparentOf(context) ?? null,
                        },
                        after
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                return (async function* (): AsyncGenerator<RuntimeConfigWatchEvent> {
                    const iterator = chunks[Symbol.asyncIterator]()
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            yield withEventMeta(step.value.event, {
                                id: step.value.cursor,
                            })
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }

    flags() {
        return procedure(runtimeFlagsContract.snapshot)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                const scope = requireScopeFor('/v1/flags')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/flags')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }

                const flagsService = yield* RuntimeFlagsService
                const subjectId =
                    headerValue(context, 'x-deployer-subject-id') ?? null
                return yield* flagsService
                    .snapshot({
                        workload: context.workload,
                        requestId: context.requestId,
                        traceparent: traceparentOf(context) ?? null,
                        subjectId,
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
            })
    }

    flagEvaluate() {
        return procedure(runtimeFlagsContract.evaluate)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const scope = requireScopeFor('/v1/flags/evaluate')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/flags/evaluate')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }

                const idempotency = yield* RuntimeIdempotencyService
                const flagsService = yield* RuntimeFlagsService
                const subjectId =
                    headerValue(context, 'x-deployer-subject-id') ?? null
                const idempotencyKey = headerValue(context, 'idempotency-key')
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'flags.evaluate',
                            key: idempotencyKey,
                            body: input,
                            requestId: context.requestId,
                        },
                        () =>
                            flagsService.evaluate(
                                {
                                    workload: context.workload,
                                    requestId: context.requestId,
                                    traceparent: traceparentOf(context) ?? null,
                                    subjectId,
                                },
                                input
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                return result.value
            })
    }

    flagsWatch() {
        return procedure(runtimeFlagsContract.watch)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const scope = requireScopeFor('/v1/flags/watch')
                if (
                    scope !== null &&
                    !context.workload.scopes.includes(scope)
                ) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            permissionDenied(scopeDeniedMessage(scope), context)
                        )
                    )
                }

                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                const feature = requireFeatureFor('/v1/flags/watch')
                if (!info.features.includes(feature)) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            featureUnsupported(feature, info, context)
                        )
                    )
                }

                const flagsService = yield* RuntimeFlagsService
                const subjectId =
                    headerValue(context, 'x-deployer-subject-id') ?? null
                const after =
                    input.query?.after ?? headerValue(context, 'last-event-id')
                const chunks = yield* flagsService
                    .watch(
                        {
                            workload: context.workload,
                            requestId: context.requestId,
                            traceparent: traceparentOf(context) ?? null,
                            subjectId,
                        },
                        after
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                return (async function* (): AsyncGenerator<RuntimeFlagWatchEvent> {
                    const iterator = chunks[Symbol.asyncIterator]()
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            yield withEventMeta(step.value.event, {
                                id: step.value.cursor,
                            })
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }

    logsEmit() {
        return procedure(runtimeLogsContract.emit)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/logs/emit')
                const body = unwrapBody(input)
                const logsService = yield* RuntimeLogsService
                const idempotency = yield* RuntimeIdempotencyService
                const idempotencyKey = headerValue(context, 'idempotency-key')
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'logs.emit',
                            key: idempotencyKey,
                            body,
                            requestId: context.requestId,
                        },
                        () =>
                            logsService.emit(
                                domainCallOf(context),
                                body as Parameters<typeof logsService.emit>[1]
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    logsHistory() {
        return procedure(runtimeLogsContract.history)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/logs/history')
                const logsService = yield* RuntimeLogsService
                const page = yield* logsService
                    .history(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(page)
                )
                return page
            })
    }

    logsHistoryStream() {
        return procedure(runtimeLogsContract.historyStream)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/logs/history/stream')
                const logsService = yield* RuntimeLogsService
                const after =
                    input.query.after ?? headerValue(context, 'last-event-id')
                const query = {
                    ...input.query,
                    ...(after === undefined ? {} : { after }),
                }
                const lines = yield* logsService
                    .historyStream(domainCallOf(context), query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                const meterService = Option.isSome(meter)
                    ? meter.value
                    : undefined
                return (async function* (): AsyncGenerator<RuntimeLogHistoryLine> {
                    const iterator = lines[Symbol.asyncIterator]()
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            const line = step.value
                            recordUsageBytes(
                                meterService,
                                context,
                                0,
                                jsonBytesOf(line)
                            )
                            yield withEventMeta(line, {
                                id: encodeRuntimeLogHistoryCursor({
                                    at: line.at,
                                    id: line.id,
                                }),
                            })
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }

    metricsCatalog() {
        return procedure(runtimeMetricsContract.catalog)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(context, errors, '/v1/metrics')
                const metricsService = yield* RuntimeMetricsService
                const result = yield* metricsService
                    .catalog(domainCallOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    metricsSeries() {
        return procedure(runtimeMetricsContract.series)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/metrics/series')
                const metricsService = yield* RuntimeMetricsService
                const result = yield* metricsService
                    .series(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    metricsScrape() {
        return procedure(runtimeMetricsContract.scrape)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(context, errors, '/v1/metrics/scrape')
                const metricsService = yield* RuntimeMetricsService
                const result = yield* metricsService
                    .scrape(domainCallOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    usageGet() {
        return procedure(runtimeUsageContract.get)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/usage')
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                const meterService = Option.isSome(meter)
                    ? meter.value
                    : undefined
                recordUsageBytes(meterService, context, 0, 0)
                const usageService = yield* RuntimeUsageService
                const result = yield* usageService
                    .get(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                recordUsageBytes(meterService, context, 0, jsonBytesOf(result))
                return result
            })
    }

    healthGet() {
        return procedure(runtimeHealthContract.get)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/health')
                const healthService = yield* RuntimeHealthService
                const page = yield* healthService
                    .history(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(page)
                )
                return page
            })
    }

    healthReport() {
        return procedure(runtimeHealthContract.report)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/health/report')
                const body = unwrapBody(input)
                const healthService = yield* RuntimeHealthService
                const idempotency = yield* RuntimeIdempotencyService
                const idempotencyKey = headerValue(context, 'idempotency-key')
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'health.report',
                            key: idempotencyKey,
                            body,
                            requestId: context.requestId,
                        },
                        () =>
                            healthService.report(
                                domainCallOf(context),
                                body as Parameters<
                                    typeof healthService.report
                                >[1]
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }
    storageVolumes() {
        return procedure(runtimeStorageContract.volumes)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/volumes',
                    'GET'
                )
                const service = yield* RuntimeStorageService
                const result = yield* service
                    .volumes(domainCallOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    storagePresignGet() {
        return procedure(runtimeStorageContract.presignGet)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/presign/get',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeStorageService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'storage.presignGet',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: false,
                        },
                        () => service.presignGet(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    storagePresignPut() {
        return procedure(runtimeStorageContract.presignPut)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/presign/put',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeStorageService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'storage.presignPut',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: false,
                        },
                        () => service.presignPut(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    storageCredentialRedeem() {
        return procedure(runtimeStorageContract.credentialRedeem)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/credentials/redeem',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeStorageService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'storage.credentialRedeem',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: false,
                        },
                        () =>
                            service.credentialRedeem(
                                domainCallOf(context),
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    databasesList() {
        return procedure(runtimeDatabasesContract.list)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(context, errors, '/v1/databases', 'GET')
                const service = yield* RuntimeDatabasesService
                const result = yield* service
                    .list(domainCallOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    databaseConnectionHelper() {
        return procedure(runtimeDatabasesContract.connectionHelper)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/databases/connection-helper',
                    'GET'
                )
                const service = yield* RuntimeDatabasesService
                const result = yield* service
                    .connectionHelper(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    databaseRotateCredentials() {
        return procedure(runtimeDatabasesContract.rotateCredentials)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/databases/rotate-credentials',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeDatabasesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'databases.rotateCredentials',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () =>
                            service.rotateCredentials(
                                domainCallOf(context),
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    databaseBranchesList() {
        return procedure(runtimeDatabasesContract.branches.list)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/databases/branches',
                    'GET'
                )
                const service = yield* RuntimeDatabasesService
                const result = yield* service
                    .branchesList(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    databaseBranchCreate() {
        return procedure(runtimeDatabasesContract.branches.create)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/databases/branches',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeDatabasesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'databases.branches.create',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.branchCreate(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    databaseBranchDelete() {
        return procedure(runtimeDatabasesContract.branches.delete)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/databases/branches/{branchId}',
                    'DELETE'
                )
                const params = input.params
                const service = yield* RuntimeDatabasesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'databases.branches.delete',
                            key: headerValue(context, 'idempotency-key'),
                            body: params,
                            requestId: context.requestId,
                        },
                        () =>
                            service.branchDelete(
                                domainCallOf(context),
                                params.branchId
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    secretsList() {
        return procedure(runtimeSecretsContract.list)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/secrets', 'GET')
                const service = yield* RuntimeSecretsService
                const result = yield* service
                    .list(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    secretRead() {
        return procedure(runtimeSecretsContract.read)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/secrets/read', 'POST')
                const body = unwrapBody(input)
                const service = yield* RuntimeSecretsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'secrets.read',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: false,
                        },
                        () => service.read(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    secretRotate() {
        return procedure(runtimeSecretsContract.rotate)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/secrets/rotate',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeSecretsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'secrets.rotate',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.rotate(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesList() {
        return procedure(runtimeProcessesContract.list)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(context, errors, '/v1/processes', 'GET')
                const service = yield* RuntimeProcessesService
                const result = yield* service
                    .list(domainCallOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    processesGet() {
        return procedure(runtimeProcessesContract.get)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/{processId}',
                    'GET'
                )
                const service = yield* RuntimeProcessesService
                const result = yield* service
                    .get(domainCallOf(context), input.params.processId)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    processesCreate() {
        return procedure(runtimeProcessesContract.create)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/processes', 'POST')
                const body = unwrapBody(input)
                const service = yield* RuntimeProcessesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'processes.create',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.create(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesStop() {
        return procedure(runtimeProcessesContract.stop)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/{processId}/stop',
                    'POST'
                )
                const params = input.params
                const service = yield* RuntimeProcessesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'processes.stop',
                            key: headerValue(context, 'idempotency-key'),
                            body: params,
                            requestId: context.requestId,
                        },
                        () =>
                            service.stop(
                                domainCallOf(context),
                                params.processId
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesRestart() {
        return procedure(runtimeProcessesContract.restart)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/{processId}/restart',
                    'POST'
                )
                const params = input.params
                const service = yield* RuntimeProcessesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'processes.restart',
                            key: headerValue(context, 'idempotency-key'),
                            body: params,
                            requestId: context.requestId,
                        },
                        () =>
                            service.restart(
                                domainCallOf(context),
                                params.processId
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesPolicyGet() {
        return procedure(runtimeProcessesContract.policy.get)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/policy',
                    'GET'
                )
                const service = yield* RuntimeProcessesService
                const result = yield* service
                    .policyGet(domainCallOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    processesPolicyUpdate() {
        return procedure(runtimeProcessesContract.policy.update)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/policy',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeProcessesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'processes.policy.update',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.policyUpdate(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesStart() {
        return procedure(runtimeProcessesContract.start)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/{processId}/start',
                    'POST'
                )
                const params = input.params
                const service = yield* RuntimeProcessesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'processes.start',
                            key: headerValue(context, 'idempotency-key'),
                            body: params,
                            requestId: context.requestId,
                        },
                        () =>
                            service.start(
                                domainCallOf(context),
                                params.processId
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesSignal() {
        return procedure(runtimeProcessesContract.signal)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/{processId}/signal',
                    'POST'
                )
                const params = input.params
                const body = unwrapBodyPart(input)
                const service = yield* RuntimeProcessesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'processes.signal',
                            key: headerValue(context, 'idempotency-key'),
                            body: { processId: params.processId, body },
                            requestId: context.requestId,
                        },
                        () =>
                            service.signal(
                                domainCallOf(context),
                                params.processId,
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesLogs() {
        return procedure(runtimeProcessesContract.logs)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/{processId}/logs',
                    'GET'
                )
                const service = yield* RuntimeProcessesService
                const after =
                    input.query.after ?? headerValue(context, 'last-event-id')
                const query = {
                    ...input.query,
                    ...(after === undefined ? {} : { after }),
                }
                const lines = yield* service
                    .logs(domainCallOf(context), input.params.processId, query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                const meterService = Option.isSome(meter)
                    ? meter.value
                    : undefined
                return (async function* (): AsyncGenerator<RuntimeProcessLogLine> {
                    const iterator = lines[Symbol.asyncIterator]()
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            const line = step.value
                            recordUsageBytes(
                                meterService,
                                context,
                                0,
                                jsonBytesOf(line)
                            )
                            yield withEventMeta(line, { id: line.id })
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }

    processesExec() {
        return procedure(runtimeProcessesContract.exec)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/exec',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeProcessesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'processes.exec',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.exec(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesTaskRun() {
        return procedure(runtimeProcessesContract.tasks.run)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/tasks',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeProcessesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'processes.tasks.run',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.taskRun(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    processesTaskGet() {
        return procedure(runtimeProcessesContract.tasks.get)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/processes/tasks/{taskId}',
                    'GET'
                )
                const service = yield* RuntimeProcessesService
                const result = yield* service
                    .taskGet(domainCallOf(context), input.params.taskId)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    jobsList() {
        return procedure(runtimeJobsContract.list)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/jobs', 'GET')
                const service = yield* RuntimeJobsService
                const result = yield* service
                    .list(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    jobsGet() {
        return procedure(runtimeJobsContract.get)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/jobs/{jobId}', 'GET')
                const service = yield* RuntimeJobsService
                const result = yield* service
                    .get(domainCallOf(context), input.params.jobId)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    jobsCreate() {
        return procedure(runtimeJobsContract.create)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/jobs', 'POST')
                const body = unwrapBody(input)
                const service = yield* RuntimeJobsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'jobs.create',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.create(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    jobsAwait() {
        return procedure(runtimeJobsContract.await)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/jobs/{jobId}/await',
                    'POST'
                )
                const params = input.params
                const body = unwrapBodyPart(input)
                const service = yield* RuntimeJobsService
                const result = yield* service
                    .awaitJob(domainCallOf(context), params.jobId, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result)
                )
                return result
            })
    }

    jobsCancel() {
        return procedure(runtimeJobsContract.cancel)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/jobs/{jobId}',
                    'DELETE'
                )
                const params = input.params
                const service = yield* RuntimeJobsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'jobs.cancel',
                            key: headerValue(context, 'idempotency-key'),
                            body: params,
                            requestId: context.requestId,
                        },
                        () =>
                            service.cancel(domainCallOf(context), params.jobId)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    schedulesList() {
        return procedure(runtimeSchedulesContract.list)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                yield* runtimeGate(context, errors, '/v1/schedules', 'GET')
                const service = yield* RuntimeSchedulesService
                const result = yield* service
                    .list(domainCallOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    schedulesGet() {
        return procedure(runtimeSchedulesContract.get)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/schedules/{scheduleId}',
                    'GET'
                )
                const service = yield* RuntimeSchedulesService
                const result = yield* service
                    .get(domainCallOf(context), input.params.scheduleId)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    schedulesCreate() {
        return procedure(runtimeSchedulesContract.create)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/schedules', 'POST')
                const body = unwrapBody(input)
                const service = yield* RuntimeSchedulesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'schedules.create',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.create(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    schedulesUpdate() {
        return procedure(runtimeSchedulesContract.update)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/schedules/{scheduleId}/update',
                    'POST'
                )
                const params = input.params
                const body = unwrapBodyPart(input)
                const service = yield* RuntimeSchedulesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'schedules.update',
                            key: headerValue(context, 'idempotency-key'),
                            body: { params, body },
                            requestId: context.requestId,
                        },
                        () =>
                            service.update(
                                domainCallOf(context),
                                params.scheduleId,
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    schedulesDelete() {
        return procedure(runtimeSchedulesContract.delete)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/schedules/{scheduleId}',
                    'DELETE'
                )
                const params = input.params
                const service = yield* RuntimeSchedulesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'schedules.delete',
                            key: headerValue(context, 'idempotency-key'),
                            body: params,
                            requestId: context.requestId,
                        },
                        () =>
                            service.delete(
                                domainCallOf(context),
                                params.scheduleId
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(params),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    schedulesPause() {
        return procedure(runtimeSchedulesContract.pause)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/schedules/{scheduleId}/pause',
                    'POST'
                )
                const params = input.params
                const body = unwrapBodyPart(input)
                const service = yield* RuntimeSchedulesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'schedules.pause',
                            key: headerValue(context, 'idempotency-key'),
                            body: { params, body },
                            requestId: context.requestId,
                        },
                        () =>
                            service.pause(
                                domainCallOf(context),
                                params.scheduleId,
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    schedulesResume() {
        return procedure(runtimeSchedulesContract.resume)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/schedules/{scheduleId}/resume',
                    'POST'
                )
                const params = input.params
                const body = unwrapBodyPart(input)
                const service = yield* RuntimeSchedulesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'schedules.resume',
                            key: headerValue(context, 'idempotency-key'),
                            body: { params, body },
                            requestId: context.requestId,
                        },
                        () =>
                            service.resume(
                                domainCallOf(context),
                                params.scheduleId,
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    schedulesRunNow() {
        return procedure(runtimeSchedulesContract.runNow)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/schedules/{scheduleId}/run-now',
                    'POST'
                )
                const params = input.params
                const body = unwrapBodyPart(input)
                const service = yield* RuntimeSchedulesService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'schedules.runNow',
                            key: headerValue(context, 'idempotency-key'),
                            body: { params, body },
                            requestId: context.requestId,
                        },
                        () =>
                            service.runNow(
                                domainCallOf(context),
                                params.scheduleId,
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf({ params, body }),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    schedulesRuns() {
        return procedure(runtimeSchedulesContract.runs)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/schedules/{scheduleId}/runs',
                    'GET'
                )
                const service = yield* RuntimeSchedulesService
                const result = yield* service
                    .runs(
                        domainCallOf(context),
                        input.params.scheduleId,
                        input.query
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    schedulesRunGet() {
        return procedure(runtimeSchedulesContract.getRun)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/schedules/{scheduleId}/runs/{runId}',
                    'GET'
                )
                const service = yield* RuntimeSchedulesService
                const result = yield* service
                    .getRun(
                        domainCallOf(context),
                        input.params.scheduleId,
                        input.params.runId
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    eventsPublish() {
        return procedure(runtimeEventsContract.publish)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/events', 'POST')
                const body = unwrapBody(input)
                const service = yield* RuntimeEventsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'events.publish',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.publish(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    eventsLifecycle() {
        return procedure(runtimeEventsContract.lifecycle)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/events/lifecycle',
                    'GET'
                )
                const service = yield* RuntimeEventsService
                const after =
                    input.query.after ?? headerValue(context, 'last-event-id')
                const query = {
                    ...input.query,
                    ...(after === undefined ? {} : { after }),
                }
                const events = yield* service
                    .lifecycle(domainCallOf(context), query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                const meterService = Option.isSome(meter)
                    ? meter.value
                    : undefined
                return (async function* (): AsyncGenerator<RuntimeLifecycleEvent> {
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
                            let cursor: string
                            try {
                                cursor = encodeRuntimeEventCursor({
                                    sequence: event.sequence,
                                    publishedAt: event.publishedAt,
                                })
                            } catch {
                                cursor = event.eventId
                            }
                            yield withEventMeta(event, { id: cursor })
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }
}
