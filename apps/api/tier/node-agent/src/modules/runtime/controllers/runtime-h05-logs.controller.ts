import { Controller } from '@nestjs/common'
import { withEventMeta } from '@orpc/server'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    runtimeLogsTailContract,
    type RuntimeLogTailEvent,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeLogTailError,
    RuntimeLogTailService,
} from '../services/runtime-log-tail.service'

import {
    domainCallOf,
    headerValue,
    mapRuntimeError,
    runtimeError,
    runtimeGate,
    type RuntimeErrorBuilders,
} from './runtime.controller'

function mapTailError(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): unknown {
    if (error instanceof RuntimeLogTailError) {
        if (
            error.kind === 'cursor_invalid' ||
            error.kind === 'invalid_argument'
        ) {
            return errors.INVALID_ARGUMENT(
                runtimeError(context, {
                    statusCode: 400,
                    code: 'INVALID_ARGUMENT',
                    message: error.message,
                    reason: error.reason,
                    ...(error.details === undefined
                        ? {}
                        : { details: error.details }),
                })
            )
        }
        if (error.kind === 'source_unavailable') {
            return errors.UNAVAILABLE(
                runtimeError(context, {
                    statusCode: 503,
                    code: 'UNAVAILABLE',
                    message: error.message,
                    reason: error.reason,
                    retryable: false,
                    ...(error.details === undefined
                        ? {}
                        : { details: error.details }),
                })
            )
        }
        return errors.UNAVAILABLE(
            runtimeError(context, {
                statusCode: 503,
                code: 'UNAVAILABLE',
                message: error.message,
                reason: error.reason,
                retryable: error.retryable,
                ...(error.details === undefined
                    ? {}
                    : { details: error.details }),
            })
        )
    }
    return mapRuntimeError(error, context, errors, {
        reason: 'log_tail_unavailable',
        message: 'Log tail is unavailable',
    })
}

/**
 * H05 node-agent runtime log tail: mode/filter/redaction-aware live tail for
 * the authenticated workload's own deployment. The deployment id comes only
 * from `context.workload`, never from the query.
 */
@Controller()
export class RuntimeH05LogsController {
    tail() {
        return procedure(runtimeLogsTailContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/logs/tail', 'GET')
                const headerCursor = headerValue(context, 'last-event-id')
                const after = input.query.after ?? headerCursor
                const query = {
                    ...input.query,
                    ...(after === undefined ? {} : { after }),
                }
                const service = yield* RuntimeLogTailService
                const events = yield* service
                    .tail(domainCallOf(context), query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapTailError(error, context, errors)
                        )
                    )
                return (async function* (): AsyncGenerator<RuntimeLogTailEvent> {
                    const iterator = events[Symbol.asyncIterator]()
                    try {
                        for (;;) {
                            const step = await iterator.next()
                            if (step.done === true) return
                            const event = step.value
                            const id =
                                event.type === 'line'
                                    ? event.line.cursor
                                    : event.type === 'end' &&
                                        event.cursor !== null
                                      ? event.cursor
                                      : undefined
                            if (id === undefined) {
                                yield event
                            } else {
                                yield withEventMeta(event, { id })
                            }
                        }
                    } finally {
                        await iterator.return?.()
                    }
                })()
            })
    }
}
