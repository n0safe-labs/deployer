// oRPC v2 moved these from `@orpc/nest` to `@orpc/server`. `@orpc/nest` no
// longer re-exports them, so the import must name the package that declares
// them.
import { ValidationError } from '@orpc/contract'
import { onError, ORPCError, type DefaultInitialContext } from '@orpc/server'
import zod from 'zod/v4'

import { AppError } from '@n0safe-labs/errors'

import { isClientAbort } from '../../../../utils/client-abort'
import { MeshBaseDomainError } from '../../../mesh/shared/domain/mesh-base-error'

import type { InternalErrorInsightServiceShape } from '../../../../middlewares/internal-error/internal-error-insight.service'
import type { Logger } from '@nestjs/common'
import type { ORPCErrorCode } from '@orpc/client'
import type { StandardHandlerInterceptor } from '@orpc/server/standard'
import type { Interceptor } from '@orpc/shared'

/**
 * Transforms MeshBaseDomainError to ORPCError
 *
 * Mesh domain errors carry their own `httpStatus` / `orpcCode` fields. The
 * emitted `data` payload mirrors `meshDomainErrorPayloadSchema`
 * (`{ statusCode, code, message, orpcCode }`) — the shape mesh contracts
 * declare via `.errors(meshDomainErrorContracts(e))` — so the typed client
 * receives them as DEFINED errors instead of unknown ones.
 */
export function transformMeshDomainErrorToORPCError(error: unknown): void {
    if (error instanceof MeshBaseDomainError) {
        // v2 removed `status` from ORPCError options: the HTTP status is mapped
        // from the code by the handler's `errorStatusMap`. The status is still
        // sent to clients through `data.statusCode`.
        throw new ORPCError(error.orpcCode, {
            message: error.message,
            data: {
                statusCode: error.httpStatus,
                code: error.code,
                message: error.message,
                orpcCode: error.orpcCode,
            },
            cause: error,
        })
    }
}

/**
 * Transforms `@n0safe-labs/errors` AppError to ORPCError
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * A domain object throws `NotFoundError`/`ForbiddenError`/`ConflictError` rather
 * than a NestJS `NotFoundException`, because the domain must not import
 * `@nestjs/common` — it is shared with workers, tests and (increasingly) the
 * contracts. That leaves the transport with the job of turning it into the right
 * status. `AppError` carries `httpStatus` and `orpcCode` for exactly this reason.
 *
 * Emitting the same `data` shape as the NestJS branch matters: ORPC marks a thrown
 * error as "defined" (typed on the client) ONLY when its data validates the
 * contract's declared schema, so a different shape would downgrade every
 * entity-thrown error to an unknown one on the web app.
 *
 * MUST RUN LAST: a `ValidationError` from `@orpc/contract` is unrelated (oRPC's
 * own input/output validation) and is handled by the NestJS branch, so checking
 * `AppError` after it keeps the two apart.
 */
export function transformAppErrorToORPCError(error: unknown): void {
    if (error instanceof AppError) {
        throw new ORPCError(toOrpcErrorCode(error.orpcCode), {
            message: error.message,
            data: {
                statusCode: error.httpStatus,
                code: error.code,
                message: error.message,
                orpcCode: error.orpcCode,
            },
            cause: error,
        })
    }
}

/** Narrow an arbitrary `orpcCode` string to the union oRPC accepts. */
function toOrpcErrorCode(code: string): ORPCErrorCode {
    return code
}

/**
 * ORPC interceptor that transforms MeshBaseDomainError and `@n0safe-labs/errors` AppError into ORPCError
 * This ensures proper HTTP status codes are returned instead of generic 500 errors. (Nothing throws a NestJS
 * `HttpException` inside a procedure any more: failures are tagged domain errors, mapped by `domainErrorInterceptor`.)
 *
 * @example
 * ```ts
 * ORPCModule.forRootAsync({
 *   useFactory: () => ({
 *     interceptors: [
 *       transformDomainErrorToOrpcError(),
 *     ],
 *   }),
 * })
 * ```
 */
// oRPC bounds `Interceptor`'s generics to its own context types, which `unknown` does not satisfy; the function is
// generic over the caller's context by construction.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function transformDomainErrorToOrpcError(): Interceptor<any, any> {
    return onError((error: unknown) => {
        transformMeshDomainErrorToORPCError(error)
        transformAppErrorToORPCError(error)
    })
}

/**
 * ORPC interceptor that logs errors to console
 * Useful for debugging and monitoring
 *
 * @example
 * ```ts
 * ORPCModule.forRootAsync({
 *   useFactory: () => ({
 *     interceptors: [
 *       logOrpcErrors(),
 *     ],
 *   }),
 * })
 * ```
 */
export function logOrpcErrors(
    logger: Logger,
    internalErrorInsightService?: InternalErrorInsightServiceShape
): StandardHandlerInterceptor<DefaultInitialContext> {
    const logError = (error: unknown, route?: string): void => {
        if (error instanceof ORPCError) {
            const isInternalServerError = error.code === 'INTERNAL_SERVER_ERROR'
            const traceId = isInternalServerError
                ? internalErrorInsightService?.capture(error, {
                      source: 'orpc',
                  }).traceId
                : undefined

            switch (error.code) {
                // ── THE CALLER'S CONDITION, NOT A SERVER FAULT ─────────────
                // A missing/expired session is normal traffic (a tab opened after
                // logout, a probe, a client retry). Logging it at ERROR drowned the
                // real faults in the console, in every service at once.
                case 'UNAUTHORIZED':
                case 'FORBIDDEN': {
                    logger.warn(
                        `Refused [${String(error.code)}]: ${error.message}`
                    )
                    break
                }
                case 'BAD_REQUEST':
                case 'INTERNAL_SERVER_ERROR': {
                    if (error.cause instanceof ValidationError) {
                        const zodError = new zod.ZodError(
                            error.cause.issues as zod.core.$ZodIssue[]
                        )
                        // NEVER spread the error: oRPC keeps the request on it, so every
                        // property dump wrote `headers.cookie` (session tokens) into the
                        // service log. Paths and messages are all an operator needs.
                        logger.error(
                            `Validation Error [${error.code === 'BAD_REQUEST' ? 'INPUT' : 'OUTPUT'}]${route === undefined ? '' : ` ${route}`}:`,
                            {
                                traceId,
                                prettified: zod.prettifyError(zodError),
                                fields: (
                                    error.cause.issues as readonly {
                                        path?: readonly PropertyKey[]
                                    }[]
                                )
                                    .map((issue) =>
                                        (issue.path ?? [])
                                            .map((part) => String(part))
                                            .join('.')
                                    )
                                    .filter((path) => path !== ''),
                            }
                        )
                    }
                    break
                }
                default:
                    // Same reason as above: log the code and the message, never the error's
                    // own properties (the request rides along, cookies included).
                    logger.error(
                        `Error [${String(error.code)}]${traceId ? ` [trace:${traceId}]` : ''}: ${error.message}`
                    )
                    break
            }
        } else if (error instanceof Error) {
            // Fallback: log any non-ORPCError that wasn't transformed
            const traceId = internalErrorInsightService?.capture(error, {
                source: 'orpc',
            }).traceId
            logger.error(
                `Unhandled error [${error.constructor.name}]${traceId ? ` [trace:${traceId}]` : ''}: ${error.message}`,
                {
                    traceId,
                    stack: error.stack,
                    name: error.constructor.name,
                    message: error.message,
                }
            )
        }
    }

    return async (options) => {
        try {
            return await options.next()
        } catch (error: unknown) {
            // The browser closing a stream is not an error; do not capture or alert on it.
            // It still has to LEAVE the interceptor. Returning `undefined` made
            // `@orpc/nest` dereference `result.response.status`, turning every
            // client abort into an internal-server-error log of its own.
            if (isClientAbort(error)) throw error
            logError(error, `${options.request.method} ${options.request.url}`)
            throw error
        }
    }
}
