/**
 * The single definition site for the dashboard's HTTP-error predicates.
 *
 * Each predicate preserves the semantics of the copy it replaces, including
 * one deliberate asymmetry: `isUnauthorized` also accepts the string status
 * `'401'` (its original query-client form did), while `isNotFound` and
 * `isForbiddenError` accept numeric statuses only. Non-objects — including
 * bare strings/numbers and `Error` instances carrying no matching fields —
 * are never a match.
 */

/**
 * True for the shapes a 401 arrives in: ORPC's `status`, a nested `data.status`,
 * or its `UNAUTHORIZED` code.
 */
export function isUnauthorized(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const { code, status, data } = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown } | null
    }
    if (code === 'UNAUTHORIZED') return true
    if (status === 401 || status === '401') return true
    return (
        typeof data === 'object' &&
        data !== null &&
        (data.status === 401 || data.status === '401')
    )
}

/**
 * Was this failure "there is no such thing" rather than "the server could not answer"?
 *
 * oRPC carries the HTTP status on the error's `data` and a `code` on the error itself. A dead
 * link (a project someone deleted, an old bookmark) used to render the retryable "couldn't
 * read … check the API is reachable" box, which invites a retry that can never succeed.
 */
export function isNotFound(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    if (candidate.code === 'NOT_FOUND') return true
    if (candidate.status === 404) return true
    if (candidate.data?.status === 404) return true
    return candidate.data?.code === 'NOT_FOUND'
}

/**
 * Did the failure mean "you may not read this" rather than "the server could not answer"?
 *
 * A denied read cannot succeed on retry, so the screen states the denial instead of the
 * retryable `ReadError` box. oRPC carries the code on the error and sometimes the HTTP status
 * under `data`.
 */
export function isForbiddenError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    if (candidate.code === 'FORBIDDEN') return true
    if (candidate.status === 403) return true
    if (candidate.data?.status === 403) return true
    return candidate.data?.code === 'FORBIDDEN'
}
