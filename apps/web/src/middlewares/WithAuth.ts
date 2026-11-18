/* eslint-disable @typescript-eslint/no-unnecessary-condition */
import { getSessionCookie } from 'better-auth/cookies'
import { NextFetchEvent, NextProxy, NextRequest } from 'next/server'

import { isPlatformAdministrator } from '@deployer/auth/authz'

import { getBaseApiUrl } from '@/lib/api-url'
import { createContextFilterDebugLogger } from '@/lib/logging/context-filter-debug'
import { AuthDashboard, AuthSignin } from '@/routes/index'

import { redirectSameOrigin } from './utils/redirects'
import { nextjsRegexpPageOnly, nextNoApi } from './utils/static'
import { ConfigFactory, Matcher, MiddlewareFactory } from './utils/types'

import { validateEnvSafe } from '#/env'

const debugAuth = createContextFilterDebugLogger(
    'WithAuth',
    'middleware:[WithAuth]'
)
const debugAuthError = createContextFilterDebugLogger(
    'WithAuth',
    'middleware:[WithAuth]:error'
)

const env = validateEnvSafe(process.env).data

const dashboardRegexpAndChildren = /^\/dashboard(\/.*)?$/

/** The management console, including every page below it. */
const manageRegexpAndChildren = /^\/manage(\/.*)?$/

/**
 * Pages only an administrator may open.
 *
 * The server is the boundary — every mutation checks the role itself — so this is UX: a viewer who follows a stale link
 * should see "not for you" instead of a page whose every button fails. It is enforced here because the role is read from
 * the same verified session the page would use.
 *
 * The paths are the ones that EXIST and carry a platform-wide permission (`settings:manage`,
 * `platform.secret:read`). `/settings/users` and `/settings/roles` used to be listed here and had no page at that address
 * (`/dashboard/settings/...` did); both are deleted in favour of `/settings/access`, which wave 2 gates on the capability
 * itself. A matcher for a path nobody serves is a gate that protects nothing.
 */
const ADMIN_ONLY_PATHS: readonly RegExp[] = [
    /^\/dashboard\/settings\/(node|secrets)(\/.*)?$/,
]

/** What the gate decided for one request. */
export type AuthGateDecision = 'allow' | 'signin' | 'forbidden'

export interface AuthGateInput {
    /** A session cookie is present (signed by the API, but not verified here on its own). */
    readonly hasSessionCookie: boolean
    /** The session the API verified. */
    readonly session: {
        readonly user?: { readonly role?: string | null }
    } | null
    readonly path: string
}

/**
 * The decision, as data.
 *
 * A cookie alone is not authentication: it proves a value was issued, not that the session still exists. The caller
 * therefore passes the resolved session, and `null` means "not authenticated" whether that came from a missing cookie
 * or from an API that refused it.
 */
export function authGateDecision(input: AuthGateInput): AuthGateDecision {
    // Both are required: the cookie is the credential, the session is the proof it still means something.
    if (!input.hasSessionCookie || input.session === null) return 'signin'

    if (ADMIN_ONLY_PATHS.some((pattern) => pattern.test(input.path))) {
        return isPlatformAdministrator(input.session.user?.role)
            ? 'allow'
            : 'forbidden'
    }

    return 'allow'
}

/**
 * The session, as the API verifies it.
 *
 * The web app holds no copy of the platform secret (the API generates it on first boot, SEC-100), so it cannot read the
 * cookie cache itself: it asks the API, which is the server-side validation anyway. A failed call answers `null` — an
 * unreachable API must not look like an authenticated user.
 */
async function verifyWithApi(
    request: NextRequest,
    baseUrl: string
): Promise<SessionLike | null> {
    try {
        const response = await fetch(`${baseUrl}/api/auth/get-session`, {
            headers: { cookie: request.headers.get('cookie') ?? '' },
            cache: 'no-store',
        })
        if (!response.ok) return null
        const body = (await response.json()) as SessionLike | null
        return body !== null && typeof body === 'object' && 'user' in body
            ? body
            : null
    } catch (error) {
        debugAuthError('Session verification failed', {
            error: error instanceof Error ? error.message : error,
        })
        return null
    }
}

interface SessionLike {
    readonly user?: { readonly role?: string | null }
}

const withAuth: MiddlewareFactory = (next: NextProxy) => {
    if (!env) {
        debugAuthError('Environment variables are not valid', {
            env: process.env,
            error: validateEnvSafe(process.env).error,
        })
        throw new Error('env is not valid')
    }

    return async (request: NextRequest, _next: NextFetchEvent) => {
        const path = request.nextUrl.pathname
        debugAuth(`Checking authentication for ${path}`, { path })

        const masterTokenEnabled =
            env.NODE_ENV === 'development'
                ? request.cookies.get('master-token-enabled')?.value === 'true'
                : false

        if (masterTokenEnabled) {
            return next(request, _next)
        }

        const sessionCookie = getSessionCookie(request)

        // ── THE INTERNAL URL, BECAUSE THIS FETCH RUNS ON THE SERVER ──────────
        // `NEXT_PUBLIC_API_URL` is the address the BROWSER uses
        // (`http://api.deployer.localhost`), which does not resolve inside this
        // container: it names the host's Traefik, and resolving it here answered
        // "connection refused", so every verification returned null and every
        // signed-in visit bounced back to /auth/signin. `getBaseApiUrl()` returns
        // `API_URL` (`http://bff:3005`) here and the public URL in the browser,
        // which is exactly the split this call needs.
        const session =
            sessionCookie !== null && env.NEXT_PUBLIC_API_URL
                ? await verifyWithApi(request, getBaseApiUrl())
                : null

        const decision = authGateDecision({
            hasSessionCookie: sessionCookie !== null,
            session,
            path,
        })
        debugAuth(`Session result - decision: ${decision}`, { path, decision })

        if (decision === 'allow') return next(request, _next)

        if (decision === 'forbidden') {
            // Same-origin redirect into the app, not a 403 page: the viewer keeps their session and can navigate.
            return redirectSameOrigin(request, AuthDashboard({}, {}))
        }

        debugAuth(`Redirecting unauthenticated user from ${path} to signin`)
        return redirectSameOrigin(
            request,
            AuthSignin(
                {},
                { redirectTo: path + (request.nextUrl.search ?? '') }
            )
        )
    }
}

export default withAuth

export const matcher: Matcher = [
    {
        and: [
            nextNoApi,
            nextjsRegexpPageOnly,
            {
                or: [
                    dashboardRegexpAndChildren,
                    manageRegexpAndChildren,
                    '/settings',
                    // The device-authorisation page: approving a CLI login requires a real, signed-in user, and a
                    // signed-out visitor must be sent to sign-in rather than to a page that cannot act.
                    '/device',
                ],
            },
        ],
    },
]

export const config: ConfigFactory = {
    name: 'withAuth',
    matcher: true,
}
