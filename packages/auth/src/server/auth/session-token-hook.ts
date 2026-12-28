import { createAuthMiddleware, isAPIError } from 'better-auth/api'

import { apiKeyFromHeaders } from '../plugins'
import {
    SESSION_TOKEN_AUDIENCE,
    SESSION_TOKEN_COOKIE,
    SESSION_TOKEN_HEADER,
    SESSION_TOKEN_TTL_SECONDS,
    sessionTokenRingKeys,
    signSessionToken,
    type SessionTokenKeyRing,
} from '../session-token'

import type { SessionCredentialFacts } from '../session'
import type { BetterAuthPlugin } from 'better-auth'

/** What the credential reader is asked when a token is minted on a Better Auth response. */
export interface SessionTokenCredentialQuery {
    readonly keyId: string | null
    readonly userId: string
    readonly twoFactorEnabled: boolean
    /** Better Auth session id; lets a reader load a browser session's active organization. */
    readonly sessionId?: string | null
}

/**
 * Ports the deployment supplies for the session-token hook.
 *
 * `packages/auth` owns no schema, so the deployment that owns `authz_epoch` and the
 * `apikey`/`passkey` rows passes the reads and the revocation bump in. Every port is
 * fail-closed: a `null` epoch/ring/facts omits the token instead of inventing claims.
 */
export interface AuthSessionTokenOptions {
    /** The session purpose ring; absent means no token can be minted. */
    readonly ring: SessionTokenKeyRing | null
    /** The current global authorization epoch; `null` means unreadable (omit the token). */
    readonly readEpoch: () => Promise<number | null>
    /** The account/key credential facts; must include accurate `mfa` (and `apiKey` for a key request). */
    readonly readCredentialFacts: (
        query: SessionTokenCredentialQuery
    ) => Promise<SessionCredentialFacts | null>
    /** Bump the global authorization epoch after a successful self-service password change/reset. */
    readonly bumpEpoch: () => Promise<void>
}

export interface SessionTokenPluginOptions extends AuthSessionTokenOptions {
    readonly secureCookies: boolean
}

/** Endpoints where a successful password change invalidates every previously minted session token. */
const PASSWORD_CHANGE_PATHS: ReadonlySet<string> = new Set([
    '/change-password',
    '/reset-password',
])

/**
 * Endpoints whose response ends the browser session represented by `deployer.session_token`.
 *
 * `revoke-other-sessions` keeps the current session alive but the client's token cookie is
 * cleared; a later `/get-session` refreshes it with the current epoch.
 */
const CLEAR_TOKEN_PATHS: ReadonlySet<string> = new Set([
    '/sign-out',
    '/revoke-session',
    '/revoke-sessions',
    '/revoke-other-sessions',
    '/reset-password',
    '/delete-user',
])

/**
 * Paths where a maintained session refreshes the token without replacing the session row.
 * Session-creating endpoints are covered by `ctx.context.newSession` on any path.
 */
const SESSION_REFRESH_PATHS: ReadonlySet<string> = new Set([
    '/get-session',
    '/change-password',
    '/device/approve',
    '/device/token',
    '/passkey/verify-authentication',
    '/passkey/verify-registration',
    // Deleting the last passkey lowers the account's enrolled factors; refresh the
    // token's MFA claim instead of letting it overstate the factor until TTL.
    '/passkey/delete-passkey',
    '/two-factor/verify-totp',
    '/two-factor/verify-otp',
    '/two-factor/verify-backup-code',
])

/**
 * Session-creating paths matched even when `newSession` is null. This keeps the hook
 * observing every sign-in/sign-up/callback response (including 2FA-pending/failed ones)
 * so the handler can safely no-op; it never mints without an active session.
 */
function isSessionCreatingPath(path: string): boolean {
    return (
        path === '/sign-in' ||
        path.startsWith('/sign-in/') ||
        path === '/sign-up' ||
        path.startsWith('/sign-up/') ||
        path.startsWith('/callback/')
    )
}

/**
 * Emit the short-lived session token to the client on session creation/refresh, clear it on
 * sign-out/revocation/password-reset, and bump the revocation epoch after password changes.
 *
 * ── ORDERING MATTERS ────────────────────────────────────────────────────────
 * Registered as the LAST Better Auth plugin so its after hook runs after the two-factor
 * plugin's after hook. On a 2FA-gated sign-in that plugin deletes the freshly created
 * session and resets `ctx.context.newSession` to `null`; reading `newSession` only after
 * it has run is what keeps a token for a half-authenticated session from ever being sent.
 *
 * ── FAIL CLOSED, NEVER FAIL THE AUTH RESPONSE ───────────────────────────────
 * A missing ring, unreadable epoch, unreadable/incomplete credential facts, or a signing
 * error simply omits the header and cookie. Claims are mirrored from identity's
 * introspection minter (`IdentityInternalService.introspect`): the token's `sid`,
 * `sidExpiresAt`, `mfa`, `apiKey`, `role`, `banned`, `impersonatedBy` and `epoch` mean the
 * same thing to `SessionResolver.remote` and `verifySessionToken`.
 *
 * ── NO GLOBAL EPOCH BUMP ON SIGN-OUT/REVOKE ─────────────────────────────────
 * Sign-out and Better Auth's self-service revocations do not bump `authz_epoch`: the epoch
 * is global, so one user signing out would invalidate every other user's live tokens.
 * Deleting the session row plus the 60-second token TTL bounds replay instead. Admin
 * `UserRepository` revocations and password changes do bump the epoch.
 */
export const sessionTokenPlugin = (
    options: SessionTokenPluginOptions
): BetterAuthPlugin => ({
    id: 'deployer-session-token',
    hooks: {
        after: [
            {
                matcher: (context) => {
                    const path = context.path
                    if (path === undefined) return false
                    if (
                        PASSWORD_CHANGE_PATHS.has(path) ||
                        CLEAR_TOKEN_PATHS.has(path) ||
                        SESSION_REFRESH_PATHS.has(path) ||
                        isSessionCreatingPath(path)
                    ) {
                        return true
                    }
                    return context.context.newSession !== null
                },
                handler: createAuthMiddleware(async (ctx) => {
                    try {
                        const returned = (
                            ctx.context as { returned?: unknown }
                        ).returned
                        // Better Auth runs after hooks even when the handler returned an
                        // API error; only a successful endpoint may mint, bump or clear.
                        // A 302 redirect (SSO callback, verify-email) is a successful
                        // session-creating endpoint that signalled redirect via `ctx.redirect`.
                        if (isFailedAuthResponse(returned)) return

                        const path = ctx.path
                        if (typeof path !== 'string' || path.length === 0) return

                        if (PASSWORD_CHANGE_PATHS.has(path)) {
                            try {
                                await options.bumpEpoch()
                            } catch {
                                // The deployment callback owns logging; never fail the
                                // response after the password was already written.
                            }
                        }

                        if (CLEAR_TOKEN_PATHS.has(path)) {
                            clearSessionTokenCookie(
                                ctx,
                                options.secureCookies
                            )
                            return
                        }

                        // `/get-session` refreshes only when it actually returned a session;
                        // a cached/stale context session from a null answer must not mint.
                        const returnedPair =
                            path === '/get-session'
                                ? asSessionPair(returned)
                                : null
                        if (path === '/get-session' && returnedPair === null) {
                            return
                        }

                        const active =
                            asSessionPair(ctx.context.newSession) ??
                            returnedPair ??
                            (SESSION_REFRESH_PATHS.has(path)
                                ? asSessionPair(ctx.context.session)
                                : null)
                        if (active === null) return

                        await issueSessionToken(ctx, active, options)
                    } catch {
                        // Fail closed: omit the token/cookie and leave the auth response.
                    }
                }),
            },
        ],
    },
})

interface TokenSessionPair {
    readonly session: {
        readonly id: string
        readonly userId: string | null
        readonly expiresAt: Date
    }
    readonly user: {
        readonly id: string
        readonly role: string | null
        readonly twoFactorEnabled: boolean
        readonly banned: boolean | null
        readonly impersonatedBy: string | null
    }
}

function isFailedAuthResponse(returned: unknown): boolean {
    if (!isAPIError(returned)) return false
    const response = returned as {
        readonly statusCode?: unknown
        readonly status?: unknown
    }
    return response.statusCode !== 302 && response.status !== 'FOUND'
}

function asSessionPair(value: unknown): TokenSessionPair | null {
    if (typeof value !== 'object' || value === null) return null
    const candidate = value as {
        readonly session?: unknown
        readonly user?: unknown
    }
    if (
        typeof candidate.session !== 'object' ||
        candidate.session === null ||
        typeof candidate.user !== 'object' ||
        candidate.user === null
    ) {
        return null
    }
    const session = candidate.session as {
        readonly id?: unknown
        readonly userId?: unknown
        readonly expiresAt?: unknown
    }
    const user = candidate.user as {
        readonly id?: unknown
        readonly role?: unknown
        readonly twoFactorEnabled?: unknown
        readonly banned?: unknown
        readonly impersonatedBy?: unknown
    }
    if (typeof session.id !== 'string' || session.id.length === 0) return null
    if (typeof user.id !== 'string' || user.id.length === 0) return null
    const sessionUserId =
        typeof session.userId === 'string' ? session.userId : null
    if (sessionUserId !== null && sessionUserId !== user.id) return null

    const expiresAt =
        session.expiresAt instanceof Date
            ? session.expiresAt
            : typeof session.expiresAt === 'string'
              ? new Date(session.expiresAt)
              : null
    if (expiresAt === null || !Number.isFinite(expiresAt.getTime())) return null

    return {
        session: { id: session.id, userId: sessionUserId, expiresAt },
        user: {
            id: user.id,
            role: typeof user.role === 'string' ? user.role : null,
            twoFactorEnabled: user.twoFactorEnabled === true,
            banned: typeof user.banned === 'boolean' ? user.banned : null,
            impersonatedBy:
                typeof user.impersonatedBy === 'string'
                    ? user.impersonatedBy
                    : null,
        },
    }
}

async function issueSessionToken(
    ctx: {
        readonly headers?: Headers
        setHeader: (name: string, value: string) => void
        setCookie: (
            name: string,
            value: string,
            options: {
                readonly httpOnly?: boolean
                readonly sameSite?: 'lax' | 'strict' | 'none'
                readonly path?: string
                readonly secure?: boolean
                readonly maxAge?: number
            }
        ) => unknown
    },
    active: TokenSessionPair,
    options: SessionTokenPluginOptions
): Promise<void> {
    if (options.ring === null) return
    const now = new Date()
    if (active.session.expiresAt.getTime() <= now.getTime()) return

    const epoch = await readEpochSafely(options.readEpoch)
    if (epoch === null) return

    const keyRequest = apiKeyFromHeaders(ctx.headers) !== null
    const facts = await readFactsSafely(options.readCredentialFacts, {
        keyId: keyRequest ? active.session.id : null,
        sessionId: active.session.id,
        userId: active.user.id,
        twoFactorEnabled: active.user.twoFactorEnabled,
    })
    if (facts === null) return
    const mfa = facts.mfa
    if (
        mfa === undefined ||
        typeof mfa.totp !== 'boolean' ||
        typeof mfa.passkey !== 'boolean'
    ) {
        return
    }
    // A token for an API-key request without its recorded ceiling would elevate.
    if (keyRequest && facts.apiKey === undefined) return

    const { signing } = sessionTokenRingKeys(options.ring)
    const token = signSessionToken(
        {
            sub: active.user.id,
            role: active.user.role,
            org: facts.organizationId ?? null,
            sid: active.session.id,
            sidExpiresAt: Math.floor(active.session.expiresAt.getTime() / 1000),
            epoch,
            twoFactorEnabled: active.user.twoFactorEnabled,
            banned: active.user.banned,
            impersonatedBy: active.user.impersonatedBy,
            mfa: { totp: mfa.totp, passkey: mfa.passkey },
            apiKey:
                facts.apiKey === undefined
                    ? null
                    : {
                          role: facts.apiKey.role,
                          scope: facts.apiKey.scope,
                          permissions: [...(facts.apiKey.permissions ?? [])],
                          organizationId: facts.organizationId ?? null,
                      },
        },
        signing,
        { now, audience: SESSION_TOKEN_AUDIENCE }
    )

    ctx.setHeader(SESSION_TOKEN_HEADER, token)
    ctx.setCookie(SESSION_TOKEN_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: options.secureCookies,
        maxAge: SESSION_TOKEN_TTL_SECONDS,
    })
}

function clearSessionTokenCookie(
    ctx: {
        setCookie: (
            name: string,
            value: string,
            options: {
                readonly httpOnly?: boolean
                readonly sameSite?: 'lax' | 'strict' | 'none'
                readonly path?: string
                readonly secure?: boolean
                readonly maxAge?: number
            }
        ) => unknown
    },
    secureCookies: boolean
): void {
    ctx.setCookie(SESSION_TOKEN_COOKIE, '', {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: secureCookies,
        maxAge: 0,
    })
}

async function readEpochSafely(
    readEpoch: () => Promise<number | null>
): Promise<number | null> {
    try {
        const value = await readEpoch()
        return typeof value === 'number' &&
            Number.isSafeInteger(value) &&
            value >= 0
            ? value
            : null
    } catch {
        return null
    }
}

async function readFactsSafely(
    readCredentialFacts: (
        query: SessionTokenCredentialQuery
    ) => Promise<SessionCredentialFacts | null>,
    query: SessionTokenCredentialQuery
): Promise<SessionCredentialFacts | null> {
    try {
        return await readCredentialFacts(query)
    } catch {
        return null
    }
}
