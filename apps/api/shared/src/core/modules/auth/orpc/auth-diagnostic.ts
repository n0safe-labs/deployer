import { fromNodeHeaders } from 'better-auth/node'
import z from 'zod/v4'

import {
    getInternalErrorRequestContext,
    sanitizeInternalErrorId,
} from '../../../middlewares/internal-error/internal-error-context'
import {
    SYSTEM_ACTOR_HEADER,
    type SystemActorClaimRejectionReason,
} from '../system-actor/system-actor'

import type { IncomingMessage } from 'node:http'

/**
 * Shared auth-diagnostic machinery (DL-039).
 *
 * One structured auth event per failed authentication: the middleware that knows the reason logs it (WARN for a
 * refusal/lookup failure, DEBUG for an expected anonymous caller) and marks the request object. The oRPC error
 * interceptor checks that mark so it does not emit a second WARN for the same request. If there is no request
 * object the mark cannot be attached and the interceptor may still log its own refusal.
 */

export type AuthCallerSource =
    'api-key' | 'session-token' | 'cookie' | 'system-actor' | 'anonymous'

export type AuthDiagnosticReason =
    | SystemActorClaimRejectionReason
    | 'session-lookup-failed'
    | 'invalid-api-key'
    | 'invalid-session'
    | 'invalid-actor-claim'
    | 'anonymous'

export type AuthRequestDiagnostic = {
    readonly method: string | null
    readonly path: string | null
    readonly requestId: string | null
    readonly correlationId: string | null
    readonly caller: AuthCallerSource
}

const diagnosedRequests = new WeakSet<object>()

const headerRecord = z.record(
    z.string(),
    z.union([z.string(), z.array(z.string()), z.undefined()])
)

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

/** The raw request object on an oRPC context (`context.request`), if the transport supplied one. */
export function requestOfContext(context: unknown): object | undefined {
    if (!isObject(context)) return undefined
    const request = Reflect.get(context, 'request')
    return isObject(request) ? request : undefined
}

/** Mark the current request as already diagnosed, so the interceptor does not log a duplicate WARN. */
export function markRequestAuthDiagnosed(request: unknown): void {
    if (isObject(request)) diagnosedRequests.add(request)
}

export function isRequestAuthDiagnosed(request: unknown): boolean {
    return isObject(request) && diagnosedRequests.has(request)
}

/** The request's headers as web standard `Headers`, whichever shape the transport handed over. */
export function requestHeadersOf(context: unknown): Headers | null {
    if (!isObject(context)) return null
    // The context carries the request headers directly (`headers`), and older hosts
    // nested them under `request`. Reading only the latter made every oRPC call
    // anonymous — including the dev master token, which is resolved from these headers.
    const request: unknown = Reflect.get(context, 'request')
    const headers: unknown = isObject(request)
        ? Reflect.get(request, 'headers')
        : Reflect.get(context, 'headers')
    if (headers instanceof Headers) return headers
    const parsed = headerRecord.safeParse(headers)
    return parsed.success ? fromNodeHeaders(parsed.data) : null
}

/** Safely derive which kind of credential the caller presented, from header names/presence only. */
export function callerSourceFromHeaders(
    headers: Headers | null
): AuthCallerSource {
    const present = (name: string): boolean => {
        const value = headers?.get(name)
        return typeof value === 'string' && value.trim() !== ''
    }
    if (present('x-api-key')) return 'api-key'
    if (present('x-deployer-session-token')) return 'session-token'
    if (present('cookie')) return 'cookie'
    if (present(SYSTEM_ACTOR_HEADER)) return 'system-actor'
    return 'anonymous'
}

/** Strip control characters, collapse whitespace and cap the result before it reaches a log line. */
export function sanitizeAuthLogText(
    value: unknown,
    maxLength = 200
): string | null {
    if (typeof value !== 'string') return null
    const collapsed = value
        // eslint-disable-next-line no-control-regex -- intentional control-character sanitization
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    if (collapsed === '') return null
    return collapsed.length <= maxLength
        ? collapsed
        : `${collapsed.slice(0, maxLength - 3)}...`
}

function readString(value: unknown, key: string): string | undefined {
    if (!isObject(value)) return undefined
    const field = Reflect.get(value, key)
    return typeof field === 'string' && field !== '' ? field : undefined
}

function pathOnly(raw: string): string {
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
        try {
            return new URL(raw).pathname
        } catch {
            // Fall through to the plain string split.
        }
    }
    const withoutQuery = raw.split(/[?#]/, 1)[0] ?? ''
    return withoutQuery
}

function storedRequestContext(
    request: object | undefined
): ReturnType<typeof getInternalErrorRequestContext> {
    if (request === undefined) return undefined
    try {
        return getInternalErrorRequestContext(request as IncomingMessage)
    } catch {
        return undefined
    }
}

/** Safe request metadata (method/path/ids/caller source) for one structured auth log line. */
export function authRequestDiagnostic(
    context: unknown,
    headers: Headers | null = requestHeadersOf(context)
): AuthRequestDiagnostic {
    const request = requestOfContext(context)
    const stored = storedRequestContext(request)

    const rawMethod = readString(request, 'method') ?? stored?.method
    const method = sanitizeAuthLogText(rawMethod, 32)

    const rawPath =
        readString(request, 'originalUrl') ??
        readString(request, 'url') ??
        readString(request, 'path') ??
        stored?.route ??
        stored?.path
    const path = sanitizeAuthLogText(
        rawPath === undefined ? null : pathOnly(rawPath),
        300
    )

    const headerRequestId = sanitizeInternalErrorId(
        headers?.get('x-request-id') ?? undefined
    )
    const headerCorrelationId = sanitizeInternalErrorId(
        headers?.get('x-correlation-id') ?? undefined
    )
    const requestId =
        sanitizeInternalErrorId(stored?.requestId) ?? headerRequestId ?? null
    const correlationId =
        sanitizeInternalErrorId(stored?.correlationId) ??
        headerCorrelationId ??
        null

    return {
        method,
        path,
        requestId,
        correlationId,
        caller: callerSourceFromHeaders(headers),
    }
}

export type AuthDiagnosticInput = {
    readonly reason: AuthDiagnosticReason
    readonly audience?: string | null
    /** Claimed `source` from an untrusted but schema-valid payload, if any. */
    readonly source?: string | null
    readonly claimedAudience?: string | null
    readonly expiresAt?: number | null
    readonly request?: AuthRequestDiagnostic | null
    readonly errorMessage?: string | null
}

function serviceName(): string {
    const name =
        [
            process.env.SERVICE_NAME?.trim(),
            process.env.OTEL_SERVICE_NAME?.trim(),
        ].find((value) => value !== undefined && value !== '') ?? 'unknown'
    return sanitizeAuthLogText(name, 100) ?? 'unknown'
}

/** Build the single structured JSON line for an auth diagnostic. Never accepts or logs tokens/secrets. */
export function formatAuthDiagnostic(input: AuthDiagnosticInput): string {
    const request = input.request
    const expiresAt =
        typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt)
            ? input.expiresAt
            : null
    return JSON.stringify({
        event: 'auth.refused',
        service: serviceName(),
        audience: sanitizeAuthLogText(input.audience ?? null, 100),
        reason: input.reason,
        source: sanitizeAuthLogText(input.source ?? null, 200),
        claimedAudience: sanitizeAuthLogText(
            input.claimedAudience ?? null,
            100
        ),
        expiresAt,
        method: request?.method ?? null,
        path: request?.path ?? null,
        requestId: request?.requestId ?? null,
        correlationId: request?.correlationId ?? null,
        caller: request?.caller ?? 'anonymous',
        errorMessage: sanitizeAuthLogText(input.errorMessage ?? null, 300),
    })
}

/** A bounded, safe one-line failure message for lookup errors. */
export function failureMessageOf(failure: unknown): string | null {
    const cause = isObject(failure) ? Reflect.get(failure, 'cause') : failure
    if (cause instanceof Error) return sanitizeAuthLogText(cause.message, 300)
    if (typeof cause === 'string') return sanitizeAuthLogText(cause, 300)
    if (isObject(cause)) {
        const message = readString(cause, 'message')
        if (message !== undefined) return sanitizeAuthLogText(message, 300)
    }
    return null
}
