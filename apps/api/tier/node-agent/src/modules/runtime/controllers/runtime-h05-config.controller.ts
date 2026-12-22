import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    RUNTIME_IF_MODIFIED_SINCE_HEADER,
    RUNTIME_IF_NONE_MATCH_HEADER,
    RUNTIME_SUBJECT_HEADER,
    runtimeConfigContract,
    runtimeFlagsContract,
    type RuntimeFlagEvaluateBatchInput,
} from '@deployer/runtime-app-contracts'

import { RuntimeH05ConfigService } from '../services/runtime-h05-config.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'

import {
    domainCallOf,
    headerValue,
    mapRuntimeError,
    runtimeGate,
    unwrapBody,
} from './runtime.controller'

/**
 * H05 node-agent procedures: durable config/flags history, conditional
 * long-poll and batch flag evaluation proxied to the runtime domain routes.
 */
@Controller()
export class RuntimeH05ConfigController {
    configHistory() {
        return procedure(runtimeConfigContract.history)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/config/history', 'GET')
                const service = yield* RuntimeH05ConfigService
                const query = input.query
                return yield* service
                    .configHistory(domainCallOf(context), {
                        ...(query.after === undefined
                            ? {}
                            : { after: query.after }),
                        limit: query.limit,
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
            })
    }

    configWatchPoll() {
        return procedure(runtimeConfigContract.watchPoll)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/config/watch/poll',
                    'GET'
                )
                const service = yield* RuntimeH05ConfigService
                const query = input.query
                const ifNoneMatch =
                    headerValue(context, RUNTIME_IF_NONE_MATCH_HEADER) ??
                    query.ifNoneMatch
                const ifModifiedSince =
                    headerValue(context, RUNTIME_IF_MODIFIED_SINCE_HEADER) ??
                    query.ifModifiedSince
                return yield* service
                    .configWatchPoll(domainCallOf(context), {
                        ...(query.after === undefined
                            ? {}
                            : { after: query.after }),
                        waitMs: query.waitMs,
                        ...(ifNoneMatch === undefined ? {} : { ifNoneMatch }),
                        ...(ifModifiedSince === undefined
                            ? {}
                            : { ifModifiedSince }),
                    })
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
            })
    }

    flagsHistory() {
        return procedure(runtimeFlagsContract.history)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/flags/history', 'GET')
                const service = yield* RuntimeH05ConfigService
                const query = input.query
                const subjectId =
                    headerValue(context, RUNTIME_SUBJECT_HEADER) ?? null
                return yield* service
                    .flagsHistory(
                        { ...domainCallOf(context), subjectId },
                        {
                            ...(query.after === undefined
                                ? {}
                                : { after: query.after }),
                            limit: query.limit,
                            ...(query.subjectId === undefined
                                ? {}
                                : { subjectId: query.subjectId }),
                        }
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
            })
    }

    flagsWatchPoll() {
        return procedure(runtimeFlagsContract.watchPoll)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/flags/watch/poll',
                    'GET'
                )
                const service = yield* RuntimeH05ConfigService
                const query = input.query
                const subjectId =
                    headerValue(context, RUNTIME_SUBJECT_HEADER) ?? null
                const ifNoneMatch =
                    headerValue(context, RUNTIME_IF_NONE_MATCH_HEADER) ??
                    query.ifNoneMatch
                const ifModifiedSince =
                    headerValue(context, RUNTIME_IF_MODIFIED_SINCE_HEADER) ??
                    query.ifModifiedSince
                return yield* service
                    .flagsWatchPoll(
                        { ...domainCallOf(context), subjectId },
                        {
                            ...(query.after === undefined
                                ? {}
                                : { after: query.after }),
                            waitMs: query.waitMs,
                            ...(query.subjectId === undefined
                                ? {}
                                : { subjectId: query.subjectId }),
                            ...(ifNoneMatch === undefined
                                ? {}
                                : { ifNoneMatch }),
                            ...(ifModifiedSince === undefined
                                ? {}
                                : { ifModifiedSince }),
                        }
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
            })
    }

    flagsEvaluateBatch() {
        return procedure(runtimeFlagsContract.evaluateBatch)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/flags/evaluate-batch',
                    'POST'
                )
                const service = yield* RuntimeH05ConfigService
                const idempotency = yield* RuntimeIdempotencyService
                const body = unwrapBody(input) as RuntimeFlagEvaluateBatchInput
                const subjectId =
                    headerValue(context, RUNTIME_SUBJECT_HEADER) ?? null
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'flags.evaluateBatch',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () =>
                            service.flagsEvaluateBatch(
                                { ...domainCallOf(context), subjectId },
                                body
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
}
