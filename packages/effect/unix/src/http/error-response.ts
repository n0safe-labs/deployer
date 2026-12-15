import {
    AUDIT_UNAVAILABLE_MESSAGE,
    AuditUnavailableError,
} from '../audit/audit.errors'
import { UnixAuthError } from '../auth/auth.errors'
import {
    RATE_LIMIT_UNAVAILABLE_MESSAGE,
    RateLimitUnavailableError,
} from '../rate-limit/rate-limit.errors'
import {
    canonicalCodeForStatus,
    canonicalWireCode,
    UNIX_ERROR_STATUS,
    unixOrpcErrorStatus,
} from '../unix-protocol'

import type { UnixErrorCode } from '../unix-protocol'

/**
 * The JSON body of an error this transport answers.
 *
 * Required fields are the canonical `code` and caller-safe `message`; the
 * rest are additive and only present when relevant. A caller reporting a
 * failure quotes `requestId`.
 */
export type UnixErrorBody = {
    readonly code: UnixErrorCode
    readonly message: string
    readonly requestId?: string
    readonly reason?: string
    readonly retryable?: boolean
    readonly retryAfterMs?: number
    readonly minVersion?: number
    readonly maxVersion?: number
    readonly actualVersion?: string | number
    readonly details?: Record<string, unknown>
    readonly data?: unknown
}

export type UnixErrorBodyExtras = Omit<
    UnixErrorBody,
    'code' | 'message' | 'requestId'
>

/**
 * A status and the body to write for it.
 *
 * `unixErrorBody` makes the bodies for this mapper and for the service's
 * explicit 400/401/404/413/426/429/503/504 paths, so one shape covers every
 * rejection.
 */
export type UnixErrorResponse = {
    readonly status: number
    readonly body: UnixErrorBody
}

/**
 * Builds an error body.
 *
 * A plain constructor on purpose: the routing, body-limit and version branches
 * know their status and code up front, and constructing the same shape by hand
 * would let it drift from the mapper's.
 */
export function unixErrorBody(
    code: UnixErrorCode,
    message: string,
    requestId?: string,
    extras: UnixErrorBodyExtras = {}
): UnixErrorBody {
    return {
        code,
        message,
        ...(requestId === undefined ? {} : { requestId }),
        ...extras,
    }
}

/**
 * Maps any thrown value to a response that is safe to send.
 *
 * A `UnixAuthError` is a deliberate rejection by the auth layer: its status is
 * used when it is a 4xx/5xx, and anything else becomes a 500, because a
 * provider must not answer 200 or 302 on a refusal. Detailed verifier codes
 * become the canonical wire code with the original in `reason`.
 *
 * Every other value becomes a generic 500 `INTERNAL`. Its message, stack, the
 * token and the headers are dropped: an unknown dependency can throw anything,
 * and none of it was written for this caller. The request id is the only way to
 * correlate the response with the server log.
 */
export function toErrorResponse(
    error: unknown,
    requestId: string
): UnixErrorResponse {
    if (error instanceof UnixAuthError) {
        const status = rejectionStatus(error.status)
        const code =
            canonicalWireCode(error.code, status) ??
            canonicalCodeForStatus(status)
        const reason = error.code === code ? undefined : error.code
        return {
            status,
            body: unixErrorBody(code, error.message, requestId, {
                ...(reason === undefined ? {} : { reason }),
            }),
        }
    }
    if (error instanceof AuditUnavailableError) {
        return {
            status: 503,
            body: unixErrorBody(
                'UNAVAILABLE',
                AUDIT_UNAVAILABLE_MESSAGE,
                requestId,
                { reason: 'AUDIT_UNAVAILABLE' }
            ),
        }
    }
    if (error instanceof RateLimitUnavailableError) {
        return {
            status: 503,
            body: unixErrorBody(
                'UNAVAILABLE',
                RATE_LIMIT_UNAVAILABLE_MESSAGE,
                requestId,
                { reason: 'RATE_LIMIT_UNAVAILABLE' }
            ),
        }
    }

    return {
        status: 500,
        body: unixErrorBody('INTERNAL', 'Internal server error', requestId),
    }
}

type OrpcErrorLike = {
    readonly code: unknown
    readonly message: string
    readonly data?: unknown
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined
}

function stringValue(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined
}

function booleanValue(value: unknown): boolean | undefined {
    return typeof value === 'boolean' ? value : undefined
}

function numberValue(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined
}

/**
 * Build the canonical wire response for an oRPC contract error. The typed
 * payload stays available under `data` and its safe metadata (`details`,
 * `retryable`, ...) is lifted onto the envelope so every SDK reads the same
 * top-level shape.
 */
export function buildUnixOrpcErrorResponse(
    error: OrpcErrorLike,
    requestId?: string
): UnixErrorResponse {
    const rawCode = String(error.code)
    const status = unixOrpcErrorStatus(rawCode)
    const code = canonicalWireCode(rawCode, status) ?? 'INTERNAL'
    const data = recordOf(error.data)
    const dataDetails = recordOf(data?.details)
    const dataReason = stringValue(data?.reason)
    const reason = dataReason ?? (rawCode === code ? undefined : rawCode)
    const retryable = booleanValue(data?.retryable)
    const retryAfterMs = numberValue(data?.retryAfterMs)
    const minVersion = numberValue(data?.minVersion)
    const maxVersion = numberValue(data?.maxVersion)
    const actualVersion =
        typeof data?.actualVersion === 'string' ||
        typeof data?.actualVersion === 'number'
            ? data.actualVersion
            : undefined
    const body = unixErrorBody(code, error.message, requestId, {
        ...(reason === undefined ? {} : { reason }),
        ...(retryable === undefined ? {} : { retryable }),
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
        ...(minVersion === undefined ? {} : { minVersion }),
        ...(maxVersion === undefined ? {} : { maxVersion }),
        ...(actualVersion === undefined ? {} : { actualVersion }),
        ...(dataDetails === undefined ? {} : { details: dataDetails }),
        ...(error.data === undefined ? {} : { data: error.data }),
    })
    return { status, body }
}

/**
 * A rejection is never a success: a provider that sets `status` below 400,
 * above 599 or to a non-integer fails as a 500, not as a redirect or a 200.
 */
function rejectionStatus(status: number): number {
    if (!Number.isInteger(status) || status < 400 || status > 599) return 500
    return status
}

/** Keep the canonical status lookup in one place for callers that need it. */
export function canonicalErrorStatus(code: UnixErrorCode): number {
    return UNIX_ERROR_STATUS[code]
}
