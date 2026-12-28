// oRPC v2 moved these from `@orpc/nest` to `@orpc/server`. `@orpc/nest` no
// longer re-exports them, so the import must name the package that declares
// them.
import { ValidationError } from '@orpc/contract'
import { onError, ORPCError, type DefaultInitialContext } from '@orpc/server'
import zod from 'zod/v4'

import { AppError } from '@n0safe-labs/errors'

import {
    buildInternalErrorRequestContext,
    ensureInternalErrorRequestContext,
    sanitizeInternalErrorId,
    type InternalErrorRequestContext,
} from '../../../../middlewares/internal-error/internal-error-context'
import { isClientAbort } from '../../../../utils/client-abort'
import { MeshBaseDomainError } from '../../../mesh/shared/domain/mesh-base-error'
import { isRequestAuthDiagnosed } from '../auth-diagnostic'

import type {
    InternalErrorCaptureResult,
    InternalErrorInsightServiceShape,
} from '../../../../middlewares/internal-error/internal-error-insight.service'
import type { Logger } from '@nestjs/common'
import type { ORPCErrorCode } from '@orpc/client'
import type { StandardHandlerInterceptor } from '@orpc/server/standard'
import type { Interceptor } from '@orpc/shared'
import type { Request } from 'express'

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
    const capture = (
        error: unknown,
        resolved: ResolvedErrorContext
    ): InternalErrorCaptureResult | undefined => {
        if (internalErrorInsightService === undefined) {
            return undefined
        }
        return internalErrorInsightService.capture(error, {
            source: 'orpc',
            requestContext: resolved.requestContext,
            ...(resolved.expressRequest === undefined
                ? {}
                : { request: resolved.expressRequest }),
            ...(resolved.route === undefined
                ? {}
                : { route: resolved.route }),
            correlationId: resolved.correlationId,
        })
    }

    const logValidationError = (
        code: string,
        cause: ValidationError,
        resolved: ResolvedErrorContext
    ): void => {
        const { route, correlationId, requestContext } = resolved
        const zodError = new zod.ZodError(
            cause.issues as zod.core.$ZodIssue[]
        )
        const method = requestContext.method
        const location = [method, route ?? requestContext.path]
            .filter((part) => typeof part === 'string' && part !== '')
            .join(' ')
        const traceId =
            typeof correlationId === 'string' && correlationId.trim() !== ''
                ? correlationId
                : undefined
        // NEVER spread the error: oRPC keeps the request on it, so every
        // property dump wrote `headers.cookie` (session tokens) into the
        // service log. Paths and messages are all an operator needs.
        logger.warn(
            `Validation Error [${code === 'BAD_REQUEST' ? 'INPUT' : 'OUTPUT'}]${location === '' ? '' : ` ${location}`}:`,
            {
                ...(traceId === undefined ? {} : { traceId }),
                method,
                ...(route === undefined || route === ''
                    ? {}
                    : { route }),
                prettified: zod.prettifyError(zodError),
                fields: (
                    cause.issues as readonly {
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

    const logError = (
        error: unknown,
        resolved: ResolvedErrorContext
    ): void => {
        const { route, correlationId, requestContext } = resolved
        const routeSuffix =
            route === undefined || route === '' ? '' : ` ${route}`
        const traceSuffix =
            correlationId === '' ? '' : ` [trace:${correlationId}]`

        if (error instanceof ORPCError) {
            const message = oneLine(error.message)
            const validationCause =
                error.cause instanceof ValidationError ? error.cause : undefined

            if (error.code === 'INTERNAL_SERVER_ERROR') {
                if (internalErrorInsightService !== undefined) {
                    capture(error, resolved)
                    return
                }
                if (validationCause !== undefined) {
                    logValidationError(
                        String(error.code),
                        validationCause,
                        resolved
                    )
                } else {
                    logger.error(
                        `Error [${String(error.code)}]${routeSuffix}${traceSuffix}: ${message}`
                    )
                }
                return
            }

            switch (error.code) {
                // ── THE CALLER'S CONDITION, NOT A SERVER FAULT ─────────────
                // A missing/expired session is normal traffic (a tab opened after
                // logout, a probe, a client retry). Logging it at ERROR drowned the
                // real faults in the console, in every service at once.
                case 'UNAUTHORIZED':
                case 'FORBIDDEN': {
                    if (isRequestAuthDiagnosed(resolved.expressRequest)) return
                    const method =
                        requestContext.method === 'UNKNOWN'
                            ? ''
                            : requestContext.method
                    const location = [method, route ?? requestContext.path]
                        .filter((part) => part !== '')
                        .join(' ')
                    const locationSuffix =
                        location === '' ? '' : ` ${location}`
                    const requestSuffix =
                        requestContext.requestId === ''
                            ? ''
                            : ` [request:${requestContext.requestId}]`
                    logger.warn(
                        `Refused [${String(error.code)}]${locationSuffix}${requestSuffix}${traceSuffix}: ${message}`
                    )
                    return
                }
                case 'BAD_REQUEST': {
                    if (validationCause !== undefined) {
                        logValidationError(
                            String(error.code),
                            validationCause,
                            resolved
                        )
                    } else {
                        logger.error(
                            `Error [${String(error.code)}]${routeSuffix}${traceSuffix}: ${message}`
                        )
                    }
                    return
                }
                default:
                    // Same reason as above: log the code and the message, never the error's
                    // own properties (the request rides along, cookies included).
                    logger.error(
                        `Error [${String(error.code)}]${routeSuffix}${traceSuffix}: ${message}`
                    )
            }
            return
        }

        if (error instanceof Error) {
            if (internalErrorInsightService !== undefined) {
                capture(error, resolved)
                return
            }
            logger.error(
                `Unhandled error [${error.constructor.name}]${routeSuffix}${traceSuffix}: ${oneLine(error.message)}`
            )
            if (typeof logger.debug === 'function' && error.stack !== undefined) {
                logger.debug(error.stack)
            }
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
            const resolved = resolveErrorContext(error, options)
            echoRequestIdHeader(resolved.expressRequest, resolved.requestContext)
            logError(error, resolved)
            throw error
        }
    }
}

type ResolvedErrorContext = {
    route: string | undefined
    requestContext: InternalErrorRequestContext
    correlationId: string
    expressRequest: Request | undefined
}

type OrpcErrorContextOptions = {
    path?: readonly string[]
    request?: {
        method?: string
        url?: string | URL
        headers?: unknown
    }
    context?: unknown
}

function resolveErrorContext(
    error: unknown,
    options: OrpcErrorContextOptions
): ResolvedErrorContext {
    const route =
        Array.isArray(options.path) && options.path.length > 0
            ? options.path.map((part) => String(part)).join('.')
            : undefined
    const request = options.request
    const method =
        typeof request?.method === 'string' ? request.method : undefined
    const context = isRecord(options.context) ? options.context : undefined
    const rawRequest = context?.request
    const expressRequest =
        typeof rawRequest === 'object' && rawRequest !== null
            ? (rawRequest as Request)
            : undefined

    let requestContext: InternalErrorRequestContext
    if (expressRequest !== undefined) {
        const stored = ensureInternalErrorRequestContext(expressRequest)
        const fallback = buildInternalErrorRequestContext({
            headers: request?.headers,
            method,
            url: request?.url,
        })
        const effectiveRoute = route ?? stored.route
        const storedMethod =
            typeof stored.method === 'string' &&
            stored.method.length > 0 &&
            stored.method !== 'UNKNOWN'
                ? stored.method
                : (method ?? stored.method)
        const storedPath =
            typeof stored.path === 'string' && stored.path.length > 0
                ? stored.path
                : fallback.path
        requestContext = {
            requestId: stored.requestId,
            correlationId: stored.correlationId,
            method: storedMethod,
            path: storedPath,
            ...(effectiveRoute === undefined
                ? {}
                : { route: effectiveRoute }),
            ...(stored.ip === undefined ? {} : { ip: stored.ip }),
            ...(stored.userAgent === undefined
                ? {}
                : { userAgent: stored.userAgent }),
        }
    } else {
        const derived = buildInternalErrorRequestContext({
            headers: request?.headers,
            method,
            url: request?.url,
        })
        requestContext = {
            ...derived,
            ...(route === undefined ? {} : { route }),
        }
    }

    const errorCorrelationId = getOrpcCorrelationId(error)
    return {
        route: route ?? requestContext.route,
        requestContext,
        correlationId: errorCorrelationId ?? requestContext.correlationId,
        expressRequest,
    }
}

function getOrpcCorrelationId(error: unknown): string | undefined {
    if (!(error instanceof ORPCError)) {
        if (!isRecord(error)) {
            return undefined
        }
        if (
            typeof error.code !== 'string' &&
            typeof error.status !== 'number'
        ) {
            return undefined
        }
    }
    const data = isRecord(error) ? error.data : undefined
    return isRecord(data)
        ? sanitizeInternalErrorId(data.correlationId)
        : undefined
}

function echoRequestIdHeader(
    expressRequest: Request | undefined,
    context: InternalErrorRequestContext
): void {
    if (expressRequest === undefined) {
        return
    }
    const response = (expressRequest as unknown as { res?: unknown }).res
    if (!isRecord(response) || response.headersSent === true) {
        return
    }
    if (typeof response.setHeader !== 'function') {
        return
    }
    if (typeof response.getHeader === 'function') {
        try {
            const existing = (
                response as { getHeader(name: string): unknown }
            ).getHeader('x-request-id')
            if (existing !== undefined) {
                return
            }
        } catch {
            // Fall through and try to set the header below.
        }
    }
    try {
        ;(response as { setHeader(name: string, value: string): void }).setHeader(
            'x-request-id',
            context.requestId
        )
    } catch {
        // Headers already flushed; keep the original error propagating.
    }
}

function oneLine(value: string, maxLength = 500): string {
    const collapsed = value
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    return collapsed.length <= maxLength
        ? collapsed
        : `${collapsed.slice(0, maxLength - 3)}...`
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}
