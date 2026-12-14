import { NextResponse, type NextRequest } from 'next/server'

import { getAuthUrl, getBaseApiUrl } from '@/lib/api/api-url'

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
    if (getBaseApiUrl().trim() === '') return 'transient-error'
    let url: string
    try {
        url = getAuthUrl('/get-session')
        new URL(url)
    } catch {
        return 'transient-error'
    }
    try {
        const response = await fetch(url, {
            headers: { cookie: cookieHeader },
            cache: 'no-store',
            signal: AbortSignal.timeout(3_000),
        })
        if (response.status === 401 || response.status === 403) {
            return 'invalid'
        }
        if (!response.ok) return 'transient-error'

        let body: unknown
        try {
            body = await response.json()
        } catch {
            return 'transient-error'
        }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) {
            return 'transient-error'
        }
        const user = (body as { user?: unknown }).user
        return user !== null && user !== undefined ? 'valid' : 'invalid'
    } catch {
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
            if (hasCookie) {
                try {
                    session = await checkSession(cookieHeader ?? '')
                } catch {
                    session = 'transient-error'
                }
            }

            const decision = decideAuthGate({
                pathname,
                hasSessionCookie: hasCookie,
                session,
            })
            if (decision === 'allow') return next(req, ctx)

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
