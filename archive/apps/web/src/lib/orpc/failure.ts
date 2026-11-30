import { COMMON_ERROR_STATUS_MAP, ORPCError } from '@orpc/client'

import { getDomainErrorPayload } from './typed-errors'

/**
 * One failure copy deck for every read and write that is not auth
 * (wave-4/27 §3). Auth keeps its own table because Better Auth reports stable
 * codes, not HTTP statuses; everything else resolves here so the tree stops
 * shipping 38 "Could not/Failed to/Unable to" variants and four retry labels.
 *
 * The resolver answers three questions and nothing else:
 *
 *   - what happened, in the operator's words (never `error.message`, a stack or
 *     a typed code — the digest stays the only correlator);
 *   - which action recovers it: `retry` refetches in place, `reload` fetches the
 *     newer revision before the edit is applied again, `wait` is the 429
 *     cool-off, `request-access` is a missing capability (no fake control: the
 *     sentence names the ask and the surface decides whether a request flow
 *     exists);
 *   - how long the server asked us to wait, when it said so.
 *
 * 4xx is a verdict, 5xx/timeout a condition (§3.6). A 409 is never rendered as
 * a generic 500: the value changed under the operator and the copy says so.
 */

export type FailureAction = 'retry' | 'reload' | 'wait' | 'request-access' | 'none'

export interface FailureCopy {
    /** Sentence naming what did not happen. */
    title: string
    /** One actionable sentence. */
    message: string
    action: FailureAction
    /** Label for the action's control. */
    actionLabel: string
    /** Seconds the server asked for (429), when it supplied them. */
    waitSeconds?: number
    /** HTTP status when the failure carried one. */
    status?: number
}

/** Numeric field probe — the wire payload may carry `retryAfter` on a 429. */
function readPositiveNumber(
    source: unknown,
    keys: readonly string[]
): number | undefined {
    if (typeof source !== 'object' || source === null) return undefined
    for (const key of keys) {
        const value: unknown = Reflect.get(source, key)
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
            return value
        }
    }
    return undefined
}

/**
 * HTTP status of any thrown error, or null when the failure never reached HTTP.
 *
 * The domain payload carries the API's own status. A bare `ORPCError` has no
 * `status` field in this client version — the status is derived from its code —
 * so the common map is consulted next, and a wrapper that does carry `status` is
 * read reflectively last.
 */
export function failureStatus(error: unknown): number | null {
    const payload = getDomainErrorPayload(error)
    if (payload) return payload.statusCode
    if (error instanceof ORPCError) {
        const mapped: unknown = Reflect.get(
            COMMON_ERROR_STATUS_MAP,
            error.code
        )
        if (typeof mapped === 'number') return mapped
    }
    return readPositiveNumber(error, ['status', 'statusCode']) ?? null
}

function isTimeout(error: unknown): boolean {
    return (
        error instanceof Error &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    )
}

/** `fetch` rejects with a `TypeError` when the request never left (offline, DNS, CORS). */
function isUnreachable(error: unknown): boolean {
    return error instanceof TypeError
}

/** The API's own sentence when it sent one; never a client-side `error.message`. */
function domainSentence(error: unknown): string | undefined {
    return getDomainErrorPayload(error)?.message
}

const GENERIC: FailureCopy = {
    title: 'Failed to load',
    message:
        'This did not answer as expected. Try again — if it keeps happening, copy the error id for support.',
    action: 'retry',
    actionLabel: 'Try again',
}

export function failureCopy(error: unknown, scope?: string): FailureCopy {
    const status = failureStatus(error)
    const domain = domainSentence(error)
    const what = scope ?? 'this page'

    if (status === 401) {
        return {
            title: 'Your session expired',
            message: 'Sign in again to continue where you left off.',
            action: 'none',
            actionLabel: 'Sign in',
            status,
        }
    }

    if (status === 403) {
        return {
            title: 'Not for this account',
            message: `Loading ${what} needs a capability this account does not have. Ask an administrator to grant it.`,
            action: 'request-access',
            actionLabel: 'Request access',
            status,
        }
    }

    if (status === 404) {
        return {
            title: 'Not found',
            message:
                'This does not exist, or the address changed. Go back to the list and open it again.',
            action: 'none',
            actionLabel: 'Back to list',
            status,
        }
    }

    if (status === 409) {
        return {
            title: 'This changed while you were editing',
            message: `${
                domain ??
                'Someone saved a newer version before this one was written.'
            } Reload the latest before applying your change again.`,
            action: 'reload',
            actionLabel: 'Reload latest',
            status,
        }
    }

    if (status === 429) {
        const data: unknown = error instanceof ORPCError ? error.data : undefined
        const waitSeconds =
            readPositiveNumber(error, ['retryAfter', 'retryAfterSeconds']) ??
            readPositiveNumber(data, ['retryAfter', 'retryAfterSeconds'])
        return {
            title: 'Too many requests',
            message:
                waitSeconds === undefined
                    ? (domain ??
                      'The server is throttling this action. Wait a moment, then try again.')
                    : `The server is throttling this action. Try again in ${String(waitSeconds)} second${waitSeconds === 1 ? '' : 's'}.`,
            action: 'wait',
            actionLabel: 'Try again',
            waitSeconds,
            status,
        }
    }

    if (
        status !== null &&
        status >= 400 &&
        status < 500 &&
        status !== 408 &&
        status !== 424
    ) {
        return {
            title: 'That request was refused',
            message: `${
                domain ?? 'The server refused this request.'
            } Check the values, then try again — a repeat will not help until they change.`,
            action: 'none',
            actionLabel: 'Try again',
            status,
        }
    }

    if (status !== null && status >= 500) {
        return {
            title: 'Temporarily unavailable',
            message: `The platform API did not answer while loading ${what}. This is usually temporary — try again in a moment.`,
            action: 'retry',
            actionLabel: 'Try again',
            status,
        }
    }

    if (isTimeout(error) || status === 408) {
        return {
            title: 'The server took too long',
            message: `Waiting for ${what} was cancelled. Try again; the read is safe to repeat.`,
            action: 'retry',
            actionLabel: 'Try again',
            status: status ?? undefined,
        }
    }

    if (isUnreachable(error)) {
        return {
            title: 'The server did not answer',
            message: `The platform API could not be reached while loading ${what}. Check that it is running, then try again.`,
            action: 'retry',
            actionLabel: 'Try again',
            status: status ?? undefined,
        }
    }

    if (domain) {
        return {
            title: GENERIC.title,
            message: `${domain} Try again — if it keeps happening, copy the error id for support.`,
            action: 'retry',
            actionLabel: 'Try again',
            status: status ?? undefined,
        }
    }

    return status === null ? GENERIC : { ...GENERIC, status }
}

/** The one sentence for a toast description or a degraded row. */
export function failureMessage(error: unknown): string {
    return domainSentence(error) ?? failureCopy(error).message
}

/**
 * Whether repeating the read/write is the right control. A 403 needs a
 * capability no retry supplies, and a refused request repeats its refusal — a
 * surface must not paint a button that cannot succeed.
 */
export function isRecoverable(action: FailureAction): boolean {
    return action === 'retry' || action === 'reload' || action === 'wait'
}
