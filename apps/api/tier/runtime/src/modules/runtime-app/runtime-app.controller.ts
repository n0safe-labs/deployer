import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { ORPCError, withEventMeta } from '@orpc/server'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    RUNTIME_IF_MODIFIED_SINCE_HEADER,
    RUNTIME_IF_NONE_MATCH_HEADER,
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_SUBJECT_HEADER,
    RUNTIME_TRACEPARENT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    domainAppConfigHistoryContract,
    domainAppConfigWatchPollContract,
    domainAppFlagsEvaluateBatchContract,
    domainAppFlagsHistoryContract,
    domainAppFlagsWatchPollContract,
    runtimeDomainAppContract,
    type RuntimeConfigWatchEvent,
    type RuntimeFlagEvaluateBatchInput,
    type RuntimeFlagWatchEvent,
    type RuntimeScope,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import type { RuntimeLogHistoryLine } from './runtime-app.observability'
import {
    authenticateRuntimeAppRequest,
    failRuntimeAppAuth,
    type RuntimeAppAuthErrorBuilders,
} from './runtime-app.auth'
import {
    RuntimeAppCursorError,
    RuntimeAppInvalidArgumentError,
    RuntimeAppInvalidSubjectError,
    RuntimeAppNotFoundError,
    RuntimeAppPayloadTooLargeError,
    RuntimeAppPreconditionError,
    RuntimeAppService,
    RuntimeAppUnavailableError,
    RuntimeAppWatchCursorError,
} from './runtime-app.service'

const DELEGATED_REASON =
    'the node agent signs the short-lived workload delegation assertion; this domain verifies its signature, audience, expiry, request/trace binding and required workload scope, then serves only the workload\u2019s own tenant data'

const CONTEXT_SCOPES = [] as const satisfies readonly RuntimeScope[]
const DEPLOYMENT_SCOPES = [
    'identity',
] as const satisfies readonly RuntimeScope[]
const CONFIG_SCOPES = ['config.read'] as const satisfies readonly RuntimeScope[]
const FLAGS_SCOPES = ['flags.read'] as const satisfies readonly RuntimeScope[]
const POLICY_SCOPES = [] as const satisfies readonly RuntimeScope[]
const LOGS_WRITE_SCOPES = [
    'logs.write',
] as const satisfies readonly RuntimeScope[]
const LOGS_READ_SCOPES = [
    'logs.read',
] as const satisfies readonly RuntimeScope[]
const METRICS_SCOPES = [
    'metrics.read',
] as const satisfies readonly RuntimeScope[]
const USAGE_SCOPES = ['usage.read'] as const satisfies readonly RuntimeScope[]

type ErrorPayload = {
    readonly statusCode: number
    readonly code:
        | 'INVALID_ARGUMENT'
        | 'NOT_FOUND'
        | 'PERMISSION_DENIED'
        | 'FAILED_PRECONDITION'
        | 'RESOURCE_EXHAUSTED'
        | 'UNAVAILABLE'
        | 'UNAUTHENTICATED'
    readonly message: string
    readonly reason?: string
    readonly orpcCode: string
    readonly requestId?: string
    readonly details: Record<string, unknown>
}

type ContractErrorOptions = {
    readonly message: string
    readonly data: ErrorPayload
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

function authorizeRequest(
    context: unknown,
    errors: RuntimeAppAuthErrorBuilders,
    requiredScopes: readonly RuntimeScope[]
): Effect.Effect<WorkloadAssertionClaims, unknown, PlatformSecret> {
    return Effect.gen(function* () {
        const platformSecret = yield* PlatformSecret
        const secrets = yield* platformSecret.accepted()
        const result = authenticateRuntimeAppRequest({
            header: headerOf(context, WORKLOAD_ASSERTION_HEADER),
            secrets,
            audience: 'runtime',
            requiredScopes,
            headerRequestId: headerOf(context, RUNTIME_REQUEST_ID_HEADER),
            headerTraceparent: headerOf(context, RUNTIME_TRACEPARENT_HEADER),
        })
        if (!result.ok) return yield* failRuntimeAppAuth(errors, result)
        return result.claims
    })
}

function detailFields(
    claims: WorkloadAssertionClaims,
    reason: string
): Record<string, unknown> {
    return {
        reason,
        ...(claims.traceparent === null
            ? {}
            : { traceparent: claims.traceparent }),
    }
}

function errorOptions(
    claims: WorkloadAssertionClaims,
    statusCode: number,
    code: ErrorPayload['code'],
    message: string,
    reason: string
): ContractErrorOptions {
    return {
        message,
        data: {
            statusCode,
            code,
            reason,
            message,
            orpcCode: code,
            requestId: claims.requestId,
            details: detailFields(claims, reason),
        },
    }
}

function notFoundOptions(
    claims: WorkloadAssertionClaims,
    reason: string
): ContractErrorOptions {
    const message =
        reason === 'release_manifest_missing'
            ? 'Release manifest not found'
            : reason === 'deployment_not_found' ||
                reason === 'deployment_foreign'
              ? 'Deployment not found'
              : reason === 'unknown_metric'
                ? 'Metric not found'
                : reason === 'service_not_found'
                  ? 'Service not found'
                  : 'Runtime app resource not found'
    return errorOptions(claims, 404, 'NOT_FOUND', message, reason)
}

function payloadTooLargeOptions(
    claims: WorkloadAssertionClaims,
    message: string,
    reason: string
): ContractErrorOptions {
    return {
        message,
        data: {
            statusCode: 413,
            code: 'RESOURCE_EXHAUSTED',
            reason,
            message,
            orpcCode: 'PAYLOAD_TOO_LARGE',
            requestId: claims.requestId,
            details: detailFields(claims, reason),
        },
    }
}

function unavailableOptions(
    claims: WorkloadAssertionClaims,
    reason: string
): ContractErrorOptions {
    return errorOptions(
        claims,
        503,
        'UNAVAILABLE',
        'Runtime app service is unavailable',
        reason
    )
}

function invalidArgumentOptions(
    claims: WorkloadAssertionClaims,
    message: string,
    reason: string
): ContractErrorOptions {
    return errorOptions(claims, 400, 'INVALID_ARGUMENT', message, reason)
}

function failedPreconditionOptions(
    claims: WorkloadAssertionClaims,
    message: string,
    reason: string
): ContractErrorOptions {
    return errorOptions(claims, 412, 'FAILED_PRECONDITION', message, reason)
}

type ServiceErrorBuilders = {
    readonly NOT_FOUND: (options: ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: ContractErrorOptions) => unknown
    readonly INVALID_ARGUMENT: (options: ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: ContractErrorOptions) => unknown
    readonly PAYLOAD_TOO_LARGE?: (options: ContractErrorOptions) => unknown
}

function mapServiceError(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: ServiceErrorBuilders
): unknown {
    if (error instanceof RuntimeAppNotFoundError) {
        return errors.NOT_FOUND(notFoundOptions(claims, error.reason))
    }
    if (error instanceof RuntimeAppUnavailableError) {
        return errors.UNAVAILABLE(unavailableOptions(claims, error.reason))
    }
    if (error instanceof RuntimeAppInvalidSubjectError) {
        return errors.INVALID_ARGUMENT(
            invalidArgumentOptions(
                claims,
                'Invalid flag subject identifier',
                'invalid_subject'
            )
        )
    }
    if (error instanceof RuntimeAppWatchCursorError) {
        if (error.kind === 'invalid') {
            return errors.INVALID_ARGUMENT(
                invalidArgumentOptions(
                    claims,
                    'Malformed watch cursor',
                    'invalid_cursor'
                )
            )
        }
        return errors.FAILED_PRECONDITION(
            failedPreconditionOptions(
                claims,
                'Watch cursor expired; reload the snapshot',
                'cursor_expired'
            )
        )
    }
    if (error instanceof RuntimeAppInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            errorOptions(
                claims,
                400,
                'INVALID_ARGUMENT',
                error.message,
                error.reason
            )
        )
    }
    if (error instanceof RuntimeAppCursorError) {
        if (error.kind === 'invalid') {
            return errors.INVALID_ARGUMENT(
                errorOptions(
                    claims,
                    400,
                    'INVALID_ARGUMENT',
                    error.message,
                    'invalid_cursor'
                )
            )
        }
        return errors.FAILED_PRECONDITION(
            errorOptions(
                claims,
                412,
                'FAILED_PRECONDITION',
                error.message,
                'cursor_expired'
            )
        )
    }
    if (error instanceof RuntimeAppPreconditionError) {
        const options = errorOptions(
            claims,
            412,
            'FAILED_PRECONDITION',
            error.message,
            error.reason
        )
        return errors.FAILED_PRECONDITION({
            message: options.message,
            data: {
                ...options.data,
                details: {
                    ...options.data.details,
                    ...error.details,
                },
            },
        })
    }
    if (error instanceof RuntimeAppPayloadTooLargeError) {
        const options = payloadTooLargeOptions(
            claims,
            error.message,
            error.reason
        )
        const builder = errors.PAYLOAD_TOO_LARGE
        return builder !== undefined
            ? builder(options)
            : new ORPCError('PAYLOAD_TOO_LARGE', {
                  message: options.message,
                  data: options.data,
              })
    }
    return errors.UNAVAILABLE(
        unavailableOptions(claims, 'runtime_app_unavailable')
    )
}

function historyStreamEvents(
    items: AsyncIterableIterator<{
        readonly cursor: string
        readonly line: RuntimeLogHistoryLine
    }>
): AsyncGenerator<RuntimeLogHistoryLine> {
    return (async function* () {
        const iterator = items[Symbol.asyncIterator]()
        try {
            for (;;) {
                const step = await iterator.next()
                if (step.done === true) return
                yield withEventMeta(step.value.line, {
                    id: step.value.cursor,
                })
            }
        } finally {
            await iterator.return?.()
        }
    })()
}

function watchEvents<TEvent extends { readonly changedKeys: string[] }>(
    items: AsyncIterableIterator<{
        readonly cursor: string
        readonly event: TEvent
    }>
): AsyncGenerator<TEvent> {
    return (async function* () {
        const iterator = items[Symbol.asyncIterator]()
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
}

/**
 * Runtime-domain app routes served for delegated workloads.
 *
 * Each procedure authenticates the node agent's workload assertion itself
 * (signature/audience/expiry/scopes) and only then calls `RuntimeAppService`.
 * Exactly one access middleware (`accessDelegated`) is declared per route.
 */
@Controller()
export class RuntimeAppController {
    @Implement(runtimeDomainAppContract.context)
    context() {
        return procedure(runtimeDomainAppContract.context)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    CONTEXT_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service.context(claims)
            })
    }

    @Implement(runtimeDomainAppContract.deployment)
    deployment() {
        return procedure(runtimeDomainAppContract.deployment)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    DEPLOYMENT_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .deployment(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.config)
    config() {
        return procedure(runtimeDomainAppContract.config)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    CONFIG_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .configSnapshot(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.configWatch)
    configWatch() {
        return procedure(runtimeDomainAppContract.configWatch)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    CONFIG_SCOPES
                )
                const service = yield* RuntimeAppService
                const after =
                    input.query?.after ??
                    headerOf(context, 'last-event-id') ??
                    undefined
                const items = yield* service
                    .watchConfig(claims, after)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
                return watchEvents<RuntimeConfigWatchEvent>(items)
            })
    }

    @Implement(runtimeDomainAppContract.flags)
    flags() {
        return procedure(runtimeDomainAppContract.flags)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    FLAGS_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .flagsSnapshot(
                        claims,
                        headerOf(context, RUNTIME_SUBJECT_HEADER)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.flagsWatch)
    flagsWatch() {
        return procedure(runtimeDomainAppContract.flagsWatch)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    FLAGS_SCOPES
                )
                const service = yield* RuntimeAppService
                const after =
                    input.query?.after ??
                    headerOf(context, 'last-event-id') ??
                    undefined
                const items = yield* service
                    .watchFlags(
                        claims,
                        after,
                        headerOf(context, RUNTIME_SUBJECT_HEADER)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
                return watchEvents<RuntimeFlagWatchEvent>(items)
            })
    }

    @Implement(runtimeDomainAppContract.flagEvaluate)
    flagEvaluate() {
        return procedure(runtimeDomainAppContract.flagEvaluate)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    FLAGS_SCOPES
                )
                const service = yield* RuntimeAppService
                // A body-only RouteBuilder input is the body itself; a
                // params/query+body envelope carries it under `body`.
                const body =
                    typeof input === 'object' &&
                    input !== null &&
                    'body' in input &&
                    input.body !== undefined
                        ? (input as { readonly body: typeof input }).body
                        : input
                return yield* service
                    .flagsEvaluate(
                        claims,
                        body,
                        headerOf(context, RUNTIME_SUBJECT_HEADER)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(domainAppConfigHistoryContract)
    configHistory() {
        return procedure(domainAppConfigHistoryContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    CONFIG_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .configHistory(claims, input.query ?? {})
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(domainAppConfigWatchPollContract)
    configWatchPoll() {
        return procedure(domainAppConfigWatchPollContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    CONFIG_SCOPES
                )
                const service = yield* RuntimeAppService
                const query = input.query ?? {}
                const ifNoneMatch =
                    headerOf(context, RUNTIME_IF_NONE_MATCH_HEADER) ??
                    query.ifNoneMatch
                const ifModifiedSince =
                    headerOf(context, RUNTIME_IF_MODIFIED_SINCE_HEADER) ??
                    query.ifModifiedSince
                return yield* service
                    .configWatchPoll(claims, {
                        ...(query.after === undefined
                            ? {}
                            : { after: query.after }),
                        ...(query.waitMs === undefined
                            ? {}
                            : { waitMs: query.waitMs }),
                        ...(ifNoneMatch === undefined ? {} : { ifNoneMatch }),
                        ...(ifModifiedSince === undefined
                            ? {}
                            : { ifModifiedSince }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(domainAppFlagsHistoryContract)
    flagsHistory() {
        return procedure(domainAppFlagsHistoryContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    FLAGS_SCOPES
                )
                const service = yield* RuntimeAppService
                const query = input.query ?? {}
                const subjectId =
                    query.subjectId ??
                    headerOf(context, RUNTIME_SUBJECT_HEADER) ??
                    undefined
                return yield* service
                    .flagsHistory(claims, {
                        ...(query.after === undefined
                            ? {}
                            : { after: query.after }),
                        ...(query.limit === undefined
                            ? {}
                            : { limit: query.limit }),
                        ...(subjectId === undefined ? {} : { subjectId }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(domainAppFlagsWatchPollContract)
    flagsWatchPoll() {
        return procedure(domainAppFlagsWatchPollContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    FLAGS_SCOPES
                )
                const service = yield* RuntimeAppService
                const query = input.query ?? {}
                const subjectId =
                    query.subjectId ??
                    headerOf(context, RUNTIME_SUBJECT_HEADER) ??
                    undefined
                const ifNoneMatch =
                    headerOf(context, RUNTIME_IF_NONE_MATCH_HEADER) ??
                    query.ifNoneMatch
                const ifModifiedSince =
                    headerOf(context, RUNTIME_IF_MODIFIED_SINCE_HEADER) ??
                    query.ifModifiedSince
                return yield* service
                    .flagsWatchPoll(claims, {
                        ...(query.after === undefined
                            ? {}
                            : { after: query.after }),
                        ...(query.waitMs === undefined
                            ? {}
                            : { waitMs: query.waitMs }),
                        ...(subjectId === undefined ? {} : { subjectId }),
                        ...(ifNoneMatch === undefined ? {} : { ifNoneMatch }),
                        ...(ifModifiedSince === undefined
                            ? {}
                            : { ifModifiedSince }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(domainAppFlagsEvaluateBatchContract)
    flagsEvaluateBatch() {
        return procedure(domainAppFlagsEvaluateBatchContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    FLAGS_SCOPES
                )
                const service = yield* RuntimeAppService
                const body =
                    typeof input === 'object' &&
                    input !== null &&
                    'body' in input &&
                    input.body !== undefined
                        ? (
                              input as {
                                  readonly body: RuntimeFlagEvaluateBatchInput
                              }
                          ).body
                        : (input as unknown as RuntimeFlagEvaluateBatchInput)
                return yield* service
                    .flagsEvaluateBatch(
                        claims,
                        body,
                        headerOf(context, RUNTIME_SUBJECT_HEADER)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.policy)
    policy() {
        return procedure(runtimeDomainAppContract.policy)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    POLICY_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .effectivePolicy(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }
    @Implement(runtimeDomainAppContract.logsEmit)
    logsEmit() {
        return procedure(runtimeDomainAppContract.logsEmit)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    LOGS_WRITE_SCOPES
                )
                const service = yield* RuntimeAppService
                const body =
                    typeof input === 'object' &&
                    input !== null &&
                    'body' in input &&
                    input.body !== undefined
                        ? (input as { readonly body: typeof input }).body
                        : input
                return yield* service
                    .logsEmit(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.logsHistory)
    logsHistory() {
        return procedure(runtimeDomainAppContract.logsHistory)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    LOGS_READ_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .logsHistory(claims, input.query ?? {})
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.logsHistoryStream)
    logsHistoryStream() {
        return procedure(runtimeDomainAppContract.logsHistoryStream)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    LOGS_READ_SCOPES
                )
                const service = yield* RuntimeAppService
                const after =
                    input.query?.after ??
                    headerOf(context, 'last-event-id') ??
                    undefined
                const items = yield* service
                    .logsHistoryStream(claims, {
                        ...(input.query ?? {}),
                        after,
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
                return historyStreamEvents(items)
            })
    }

    @Implement(runtimeDomainAppContract.metricsCatalog)
    metricsCatalog() {
        return procedure(runtimeDomainAppContract.metricsCatalog)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    METRICS_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .metricsCatalog(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.metricsSeries)
    metricsSeries() {
        return procedure(runtimeDomainAppContract.metricsSeries)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    METRICS_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .metricsSeries(claims, input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.metricsScrape)
    metricsScrape() {
        return procedure(runtimeDomainAppContract.metricsScrape)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    METRICS_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .metricsScrape(claims)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.usageRecord)
    usageRecord() {
        return procedure(runtimeDomainAppContract.usageRecord)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    USAGE_SCOPES
                )
                const service = yield* RuntimeAppService
                const body =
                    typeof input === 'object' &&
                    input !== null &&
                    'body' in input &&
                    input.body !== undefined
                        ? (input as { readonly body: typeof input }).body
                        : input
                return yield* service
                    .usageRecord(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.usageGet)
    usageGet() {
        return procedure(runtimeDomainAppContract.usageGet)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    USAGE_SCOPES
                )
                const service = yield* RuntimeAppService
                return yield* service
                    .usageGet(claims, input.query ?? {})
                    .pipe(
                        Effect.mapError((error) =>
                            mapServiceError(error, claims, errors)
                        )
                    )
            })
    }
}
