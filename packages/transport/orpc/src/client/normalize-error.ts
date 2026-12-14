import {
    COMMON_ERROR_STATUS_MAP,
    MalformedResponseError,
    ORPCError,
    ResponseError,
} from '@orpc/client'

import { isObjectLike } from '@n0safe-labs/type-guards'

import { redactValue } from './redact'

/**
 * The shared classification core for transport failures.
 *
 * Every SDK client reads the same upstream shapes — a caller abort, a deadline,
 * a DOM abort/timeout, an `ORPCError`, a malformed or bare response error, a
 * JSON `SyntaxError`, or a fetch-level network failure — so the *reading* of
 * those shapes lives here once. What each SDK does with the reading does not:
 * the public error classes, kinds, messages and retryable rules stay per-SDK,
 * and the two known divergences are carried as flags rather than papered over:
 *
 *  - **`malformed` below 400.** The canonical outcome is `invalid-response`
 *    (the BFF SDK's reading). The Runtime SDK has no such kind and reports it
 *    as an HTTP failure with code `MALFORMED_RESPONSE`; it branches on
 *    `malformed` to do so.
 *  - **`syntaxError`.** The canonical outcome is `invalid-response` with no
 *    status (the BFF SDK's reading). The Runtime SDK reports the same failure
 *    as HTTP 200 with code `MALFORMED_RESPONSE`; it branches on `syntaxError`.
 *
 * Classification order is: caller-aborted → timed-out → DOM abort → DOM
 * timeout → `ORPCError` → `MalformedResponseError` (before its superclass
 * `ResponseError`) → `ResponseError` → `SyntaxError` → network.
 */

export type NormalizedErrorOutcome =
    'http' | 'network' | 'timeout' | 'aborted' | 'invalid-response'

export type ErrorClassificationContext = {
    readonly token?: string | undefined
    readonly timedOut?: boolean | undefined
    readonly callerSignal?: AbortSignal | undefined
    readonly procedure?: readonly string[] | undefined
}

export type ErrorClassification = {
    /** The canonical reading; SDKs remap the flagged divergences above. */
    readonly outcome: NormalizedErrorOutcome
    readonly status: number | undefined
    readonly code: string | undefined
    /** The response body, already passed through `redactValue`. */
    readonly body: unknown
    /** The failure was a `MalformedResponseError` (see module doc). */
    readonly malformed: boolean
    /** The failure was a bare `SyntaxError` from decoding a body. */
    readonly syntaxError: boolean
    /** The message of the underlying `Error`, when there was one. */
    readonly originalMessage: string | undefined
    /** A string `code` carried by an `Error` (e.g. a Node `errno` such as `ENOENT`). */
    readonly errorCode: string | undefined
}

const numberOrUndefined = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined

/** The HTTP status an `ORPCError` answers with: response, data, code map, 500. */
export function statusFromOrpcError(
    error: ORPCError<string, unknown>
): number {
    const cause = (error as { cause?: unknown }).cause
    if (cause instanceof ResponseError) return cause.response.status
    if (isObjectLike(error.data)) {
        const fromData = numberOrUndefined(error.data.statusCode)
        if (fromData !== undefined) return fromData
    }
    const fromCode = numberOrUndefined(
        (COMMON_ERROR_STATUS_MAP as Record<string, number | undefined>)[
            error.code
        ]
    )
    return fromCode ?? 500
}

/** What an `ORPCError`'s wire body looks like, as a plain record. */
export function bodyFromOrpcError(
    error: ORPCError<string, unknown>
): {
    readonly defined: boolean
    readonly code: string
    readonly message: string
    readonly data: unknown
} {
    return {
        defined: error.defined,
        code: error.code,
        message: error.message,
        data: error.data,
    }
}

/** ` for meta.whoami` when a procedure path is known, otherwise empty. */
export function procedureLabel(
    procedure: readonly string[] | undefined
): string {
    return procedure !== undefined && procedure.length > 0
        ? ` for ${procedure.join('.')}`
        : ''
}

function domExceptionName(error: unknown): string | undefined {
    if (typeof DOMException === 'undefined') return undefined
    return error instanceof DOMException ? error.name : undefined
}

/**
 * Whether `error` is an abort. A `DOMException` is matched by instance; any
 * other object carrying `name: 'AbortError'` (older runtimes surface aborts
 * that way, as do some fetch implementations) counts too.
 */
export function isAbortError(error: unknown): boolean {
    if (domExceptionName(error) !== undefined) {
        return domExceptionName(error) === 'AbortError'
    }
    return isObjectLike(error) && error.name === 'AbortError'
}

/** Whether `error` is a timeout (`AbortSignal.timeout` rejects this way). */
export function isTimeoutError(error: unknown): boolean {
    if (domExceptionName(error) !== undefined) {
        return domExceptionName(error) === 'TimeoutError'
    }
    return isObjectLike(error) && error.name === 'TimeoutError'
}

function codeFromBody(body: unknown): string | undefined {
    return isObjectLike(body) && typeof body.code === 'string'
        ? body.code
        : undefined
}

/**
 * Classify one transport failure. `body` in the result is already redacted
 * against `context.token`; messages stay the caller's to build, because their
 * wording is part of each SDK's public surface.
 */
export function classifyError(
    error: unknown,
    context: ErrorClassificationContext = {}
): ErrorClassification {
    const base = {
        status: undefined,
        code: undefined,
        body: undefined,
        malformed: false,
        syntaxError: false,
        originalMessage: undefined,
        errorCode: undefined,
    } as const

    if (context.callerSignal?.aborted === true) {
        return { ...base, outcome: 'aborted' }
    }
    if (context.timedOut === true) {
        return { ...base, outcome: 'timeout' }
    }
    if (isAbortError(error)) {
        return { ...base, outcome: 'aborted' }
    }
    if (isTimeoutError(error)) {
        return { ...base, outcome: 'timeout' }
    }

    if (error instanceof ORPCError) {
        const orpcError = error as ORPCError<string, unknown>
        return {
            ...base,
            outcome: 'http',
            status: statusFromOrpcError(orpcError),
            code: orpcError.code,
            body: redactValue(bodyFromOrpcError(orpcError), context.token),
            originalMessage: orpcError.message,
        }
    }

    // `MalformedResponseError` extends `ResponseError`, so it must be matched
    // first: a 200 whose body cannot be parsed is not a successful answer.
    if (error instanceof MalformedResponseError) {
        const status = error.response.status
        return {
            ...base,
            outcome: status >= 400 ? 'http' : 'invalid-response',
            status,
            code: codeFromBody(error.response.body),
            body: redactValue(error.response.body, context.token),
            malformed: true,
            originalMessage: error.message,
        }
    }

    if (error instanceof ResponseError) {
        const status = error.response.status
        return {
            ...base,
            outcome: 'http',
            status,
            code: codeFromBody(error.response.body),
            body: redactValue(error.response.body, context.token),
            originalMessage: error.message,
        }
    }

    // The OpenAPI link does not wrap a JSON parse failure in every runtime; a
    // SyntaxError at this boundary can only come from reading a response body.
    if (error instanceof SyntaxError) {
        return { ...base, outcome: 'invalid-response', syntaxError: true }
    }

    if (error instanceof Error) {
        return {
            ...base,
            outcome: 'network',
            originalMessage: error.message,
            errorCode:
                isObjectLike(error) && typeof error.code === 'string'
                    ? error.code
                    : undefined,
        }
    }

    return { ...base, outcome: 'network' }
}
