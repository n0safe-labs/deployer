import { NextResponse, type NextRequest } from 'next/server'

import { getAuthUrl, getBaseApiUrl } from '@/lib/api/api-url'
import { createLogger } from '@/lib/system/logger'

import { isPublicPath } from '../utils/matcher/matcher'
import { signInRedirectUrl } from '../utils/redirects/redirects'
import type {
    MiddlewareFactory,
    MiddlewareModule,
    NextHandler,
} from '../utils/stackMiddlewares/stackMiddlewares'

/**
 * Auth gate — an optimistic check, not the authority.
 *
 * The dashboard never names its session cookie in code today; Better Auth's
 * defaults are `better-auth.session_token` (and `__Secure-…` on HTTPS),
 * `better-auth.session_data`, plus multi-session
 * `…session_token_multi-<id>` cookies. This gate only looks for those names
 * and forwards the WHOLE `cookie` header verbatim to
 * `GET ${API}/api/auth/get-session` (3s, no-store).
 *
 * Fail modes, deliberately split:
 * - Definitive answers fail CLOSED: no session cookie, `401`/`403`, or a
 *   `200` with no user → `/signin?redirectTo=…`.
 * - Transient answers fail OPEN: timeout, network error, `429`/5xx or a
 *   malformed body → the request proceeds and the app-level AuthGate plus
 *   API authorization remain the enforcement. Bouncing every valid user to
 *   sign-in because the BFF hiccuped would be worse than letting the real
 *   gate answer.
 *
 * `'not-checked'` in the pure decision fails closed (→ signin): the decision
 * function requires an explicit session state, and the handler never passes
 * `'not-checked'` — it checks the cookie first (no fetch), then always maps
 * the session fetch to valid/invalid/transient-error before deciding.
 *
 * No admin-role gate: the archived admin paths do not map to the new route
 * tree and the capability model (`useCan`/contract access metadata) differs
 * from role-name checks.
 */

const log = createLogger('auth-gate')
const SESSION_ENDPOINT_PATH = '/api/auth/get-session'

let lastSessionFailure: string | undefined

/** Test hook: reset the module-level session failure transition state. */
export function resetSessionCheckLogState(): void {
    lastSessionFailure = undefined
}

function errorNameOf(error: unknown): string {
    return error instanceof Error ? error.name : typeof error
}

function errorMetaOf(error: unknown): {
    errorName: string
    causeName?: string
} {
    const errorName = errorNameOf(error)
    if (!(error instanceof Error)) return { errorName }
    const cause = (error as Error & { cause?: unknown }).cause
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'name' in cause &&
        typeof (cause as { name?: unknown }).name === 'string'
    ) {
        return { errorName, causeName: (cause as { name: string }).name }
    }
    return { errorName }
}

/**
 * Detail for a transient session-check failure. Repeats of the same failure are
 * DEBUG (the request-level fail-open warning already fires); a new failure kind
 * or a failure after a resolved check warns once so production keeps the cause.
 */
function logSessionCheckFailure(fields: {
    errorName: string
    errorReason: string
    status?: number | null
    causeName?: string
}): void {
    const data = {
        method: 'GET',
        pathname: SESSION_ENDPOINT_PATH,
        session: 'transient-error',
        decision: 'fail-open',
        errorName: fields.errorName,
        errorReason: fields.errorReason,
        ...(fields.status === undefined ? {} : { status: fields.status }),
        ...(fields.causeName === undefined
            ? {}
            : { causeName: fields.causeName }),
    }
    const key = `${fields.errorReason}:${fields.errorName}:${fields.status ?? ''}`
    if (key === lastSessionFailure) {
        log.debug('session check failed', data)
        return
    }
    lastSessionFailure = key
    log.warn('session check failed', data)
}

export type SessionState =
    'valid' | 'invalid' | 'transient-error' | 'not-checked'

const SESSION_COOKIE_NAMES: ReadonlySet<string> = new Set([
    'better-auth.session_token',
    '__Secure-better-auth.session_token',
    'better-auth.session_data',
])

const MULTI_SESSION_PREFIXES: readonly string[] = [
    'better-auth.session_token_multi-',
    '__Secure-better-auth.session_token_multi-',
]

/**
 * True when the cookie header carries a Better Auth session cookie (token,
 * session data, or any multi-session token). Cookie VALUES are never read
 * beyond the name, and nothing here logs the header.
 */
export function hasSessionCookie(cookieHeader: string | null): boolean {
    if (cookieHeader === null || cookieHeader === '') return false
    for (const pair of cookieHeader.split(';')) {
        const name = pair.split('=')[0]?.trim() ?? ''
        if (name === '') continue
        if (SESSION_COOKIE_NAMES.has(name)) return true
        if (MULTI_SESSION_PREFIXES.some((p) => name.startsWith(p))) return true
    }
    return false
}

export interface AuthGateInput {
    pathname: string
    hasSessionCookie: boolean
    session: SessionState
}

/** Pure auth decision: `'allow'` through, or `'signin'` redirect. */
export function decideAuthGate(input: AuthGateInput): 'allow' | 'signin' {
    if (isPublicPath(input.pathname)) return 'allow'
    if (!input.hasSessionCookie) return 'signin'
    switch (input.session) {
        case 'valid':
            return 'allow'
        case 'transient-error':
            // Fail open: AuthGate + API auth still enforce downstream.
            return 'allow'
        case 'invalid':
        case 'not-checked':
            return 'signin'
    }
}

/** Maps a resolved session state (never `'not-checked'`). */
export type ResolvedSessionState = Exclude<SessionState, 'not-checked'>

/** The session checker the handler calls (injectable for tests). */
export type SessionChecker = (
    cookieHeader: string
) => Promise<ResolvedSessionState>

/**
 * Default checker: `GET` the session endpoint with the whole cookie header
 * verbatim, 3s timeout, no-store. `401`/`403` and a userless `200` are
 * definitive (`'invalid'`); every other outcome is `'transient-error'`.
 */
export async function checkSessionWithApi(
    cookieHeader: string
): Promise<ResolvedSessionState> {
    if (getBaseApiUrl().trim() === '') {
        logSessionCheckFailure({
            errorName: 'MissingApiBaseUrl',
            errorReason: 'missing-api-base',
        })
        return 'transient-error'
    }
    let url: string
    try {
        url = getAuthUrl('/get-session')
        new URL(url)
    } catch (error) {
        logSessionCheckFailure({
            ...errorMetaOf(error),
            errorReason: 'invalid-session-url',
        })
        return 'transient-error'
    }
    try {
        const response = await fetch(url, {
            headers: { cookie: cookieHeader },
            cache: 'no-store',
            signal: AbortSignal.timeout(3_000),
        })
        if (response.status === 401 || response.status === 403) {
            lastSessionFailure = undefined
            return 'invalid'
        }
        if (!response.ok) {
            logSessionCheckFailure({
                errorName: 'SessionHttpError',
                errorReason: 'non-ok-status',
                status: response.status,
            })
            return 'transient-error'
        }

        let body: unknown
        try {
            body = await response.json()
        } catch (error) {
            logSessionCheckFailure({
                ...errorMetaOf(error),
                errorReason: 'invalid-json',
                status: response.status,
            })
            return 'transient-error'
        }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) {
            logSessionCheckFailure({
                errorName: 'InvalidSessionBody',
                errorReason: 'invalid-body',
                status: response.status,
            })
            return 'transient-error'
        }
        const user = (body as { user?: unknown }).user
        lastSessionFailure = undefined
        return user !== null && user !== undefined ? 'valid' : 'invalid'
    } catch (error) {
        logSessionCheckFailure({
            ...errorMetaOf(error),
            errorReason: 'fetch-failed',
        })
        return 'transient-error'
    }
}

export interface WithAuthOptions {
    /** Injectable for tests; defaults to {@link checkSessionWithApi}. */
    checkSession?: SessionChecker
}

export function createWithAuth(
    options: WithAuthOptions = {}
): MiddlewareFactory {
    const checkSession = options.checkSession ?? checkSessionWithApi
    return (next: NextHandler): NextHandler =>
        async (req: NextRequest, ctx?: unknown) => {
            const { pathname, search } = req.nextUrl

            if (isPublicPath(pathname)) return next(req, ctx)

            const cookieHeader = req.headers.get('cookie')
            const hasCookie = hasSessionCookie(cookieHeader)

            let session: SessionState = 'not-checked'
            let errorName: string | undefined
            if (hasCookie) {
                try {
                    session = await checkSession(cookieHeader ?? '')
                } catch (error) {
                    session = 'transient-error'
                    errorName = errorNameOf(error)
                }
            }

            const decision = decideAuthGate({
                pathname,
                hasSessionCookie: hasCookie,
                session,
            })
            if (decision === 'allow') {
                if (hasCookie) {
                    if (session === 'valid') {
                        log.debug('auth gate decision', {
                            pathname,
                            decision,
                            session,
                        })
                    } else if (session === 'transient-error') {
                        log.warn('auth gate fail-open', {
                            pathname,
                            decision,
                            session,
                            errorName:
                                errorName ?? 'TransientSessionError',
                        })
                    }
                }
                return next(req, ctx)
            }

            log.info('auth gate decision', {
                pathname,
                decision,
                session,
                errorName:
                    errorName ??
                    (hasCookie ? undefined : 'MissingSessionCookie'),
            })
            return NextResponse.redirect(
                signInRedirectUrl(req, `${pathname}${search}`)
            )
        }
}

const withAuthModule: MiddlewareModule = {
    default: createWithAuth(),
    config: { name: 'auth' },
}

export default withAuthModule
