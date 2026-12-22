import { Context, Data, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { mfaPolicyApplies, mfaSatisfies } from '@deployer/auth/authz'
import {
    apiKeyFromHeaders,
    applySessionCredential,
    clientIpFromTrustedProxyHeaders,
    evaluateIpAllowlist,
    fallbackSessionFacts,
    mfaMethodsOf,
    parseTrustedProxyHeaders,
    type SessionCredentialFacts,
} from '@deployer/auth/server'

import { effectiveMfaPolicyFor } from '../../../../authz/access-policy/access-policy'
import {
    evaluateServiceAccountTokenRecord,
    hashServiceAccountToken,
    isServiceAccountToken,
    SERVICE_ACCOUNT_TOKEN_PREFIX,
    serviceAccountSessionShape,
    type ServiceAccountTokenRecord,
} from '../../../../authz/service-account-token'
import { currentOrganizationId } from '../../../tenant/tenant-context'

import type { Auth } from '../../../../../auth'
import type { UserSession } from '../auth-utils/auth-utils'

/** Better Auth could not answer; the caller treats it as "no session" and logs it. */
export class SessionLookupFailed extends Data.TaggedError(
    'SessionLookupFailed'
)<{
    readonly cause: unknown
}> {}

/** An API key's persisted network allowlist refused this request; mapped to 403, never a silent 401. */
export class SessionIpRefused extends Data.TaggedError('SessionIpRefused')<{
    readonly code: 'client_ip_unavailable' | 'ip_not_allowed'
    readonly reason: string
}> {}

/** A service-account bearer token was refused; mapped to 403, never a silent 401 or a fallback to Better Auth. */
export class SessionServiceAccountRefused extends Data.TaggedError(
    'SessionServiceAccountRefused'
)<{
    readonly code:
        | 'service_account_forbidden'
        | 'service_account_revoked'
        | 'service_account_expired'
        | 'service_account_not_found'
    readonly reason: string
}> {}

export type SessionResolverShape = {
    /** The caller's session from the request headers, or null when there is none. Better Auth does the check. */
    readonly resolve: (
        headers: Headers
    ) => Effect.Effect<
        UserSession | null,
        SessionLookupFailed | SessionIpRefused | SessionServiceAccountRefused
    >
}

/** What the host's credential reader is asked: the key behind an API-key request, and the account either way. */
export interface SessionCredentialQuery {
    /** The `apikey` id, when the request authenticated with a key; null for a browser session. */
    readonly keyId: string | null
    readonly userId: string
    /** Better Auth's own column, already on the resolved session; saves one read per request. */
    readonly twoFactorEnabled: boolean
    /** The original request headers, for readers that need request facts (client IP etc.). */
    readonly headers: Headers
    /** The client address extracted from configured trusted proxy headers, or null when unavailable. */
    readonly clientIp: string | null
}

export interface SessionResolverOptions {
    /**
     * Trusted proxy header names (or the raw comma-separated env value). Absent reads
     * `API_KEY_TRUSTED_PROXY_HEADERS`; default trusts no header, so allowlisted keys fail closed.
     */
    readonly trustedProxyHeaders?: string | readonly string[] | null | undefined
    /**
     * Looks up a service-account token by its SHA-256 hex digest. Absent refuses `dsa_` requests instead of falling
     * through to Better Auth; the token row belongs to identity, so the runtime receives a port from its host.
     */
    readonly resolveServiceAccountToken?: (
        tokenHash: string
    ) => Promise<ServiceAccountTokenRecord | null>
    /** Best-effort `last_used_at` update after a verified service-account token request. */
    readonly markServiceAccountTokenUsed?: (
        tokenId: string
    ) => void | Promise<void>
}

const SERVICE_ACCOUNT_TOKEN_HEADER = 'x-service-account-token'

/** A presented service-account credential: direct header first, then `Authorization: Bearer dsa_…`. */
function serviceAccountTokenFromHeaders(headers: Headers): {
    readonly present: boolean
    readonly token: string | null
} {
    const direct = headers.get(SERVICE_ACCOUNT_TOKEN_HEADER)
    if (direct !== null && direct.trim() !== '') {
        return { present: true, token: direct.trim() }
    }
    const authorization = headers.get('authorization')
    if (authorization === null) return { present: false, token: null }
    const [scheme, ...rest] = authorization.trim().split(/\s+/u)
    if (scheme?.toLowerCase() !== 'bearer') {
        return { present: false, token: null }
    }
    const token = rest.join(' ')
    return token.startsWith(SERVICE_ACCOUNT_TOKEN_PREFIX)
        ? { present: true, token }
        : { present: false, token: null }
}

function hasApiKeyCredential(headers: Headers): boolean {
    const direct = headers.get('x-api-key')
    if (direct !== null && direct.trim() !== '') return true
    return apiKeyFromHeaders(headers) !== null
}

/** The active organisation for MFA enforcement: the session's tenant, else the request's tenant context. */
function organizationIdOfSession(session: unknown): string {
    if (session !== null && typeof session === 'object') {
        const row: unknown = Reflect.get(session, 'session')
        if (row !== null && typeof row === 'object') {
            const active: unknown = Reflect.get(row, 'activeOrganizationId')
            if (typeof active === 'string' && active.trim() !== '') {
                return active.trim()
            }
        }
    }
    return currentOrganizationId()
}

/** The reader a host supplies: the key row's ceiling plus the account's enrolled factors. */
export type SessionCredentialReader = (
    query: SessionCredentialQuery
) => Promise<SessionCredentialFacts | null>

/** Tag and contract: how a request's session is found. Better Auth is the implementation (`SessionResolver.live`). */
export class SessionResolver extends Context.Service<
    SessionResolver,
    SessionResolverShape
>()('auth/SessionResolver') {
    /**
     * Resolves the session through Better Auth's `getSession`, which verifies the signed cookie and reads the
     * session row. Its answer comes back in one of three shapes (a wrapped `Response`, a bare `Response`, or the
     * session itself), all of which are read here.
     *
     * An API-KEY session is capped to the key's recorded role (`AUTH-056`): Better Auth mints it for the key's
     * owner, so without the cap a `viewer` key authenticates as its `superAdmin` owner. The reader also supplies the
     * key's resource scope and recorded permissions, which the access-policy seam enforces, and the account's enrolled
     * factors for the organisation MFA policy (`AUTH-064`). The reader is supplied by the app that owns the `apikey`
     * table; absent, the session is left uncapped (a host without the table) but still gets its factor facts from
     * Better Auth's own column.
     */
    static readonly live = class SessionResolverImpl implements SessionResolverShape {
        private readonly trustedProxyHeaders: readonly string[]

        private readonly resolveServiceAccountToken?: (
            tokenHash: string
        ) => Promise<ServiceAccountTokenRecord | null>
        private readonly markServiceAccountTokenUsed?: (
            tokenId: string
        ) => void | Promise<void>

        constructor(
            private readonly auth: Auth,
            /** The credential facts behind a session, or null when the host cannot read them. */
            private readonly readCredential?: SessionCredentialReader,
            options: SessionResolverOptions = {}
        ) {
            this.trustedProxyHeaders = parseTrustedProxyHeaders(
                options.trustedProxyHeaders ??
                    // eslint-disable-next-line turbo/no-undeclared-env-vars -- deployment fallback, not a build input
                    process.env.API_KEY_TRUSTED_PROXY_HEADERS
            )
            this.resolveServiceAccountToken = options.resolveServiceAccountToken
            this.markServiceAccountTokenUsed =
                options.markServiceAccountTokenUsed
        }

        resolve(headers: Headers): ReturnType<SessionResolverShape['resolve']> {
            const auth = this.auth
            const readCredential = this.readCredential
            const trustedProxyHeaders = this.trustedProxyHeaders
            const resolveServiceAccountToken = this.resolveServiceAccountToken
            const markServiceAccountTokenUsed = this.markServiceAccountTokenUsed
            return fromAbortable(
                async (): Promise<UserSession | null> => {
                    const serviceToken = serviceAccountTokenFromHeaders(headers)
                    if (serviceToken.present) {
                        // A request carries one credential. Both an API key and a service-account token is ambiguous:
                        // fail closed rather than pick one authority.
                        if (hasApiKeyCredential(headers)) {
                            throw new SessionServiceAccountRefused({
                                code: 'service_account_forbidden',
                                reason: 'ambiguous credentials: both an API key and a service-account token were presented',
                            })
                        }
                        if (
                            serviceToken.token === null ||
                            !isServiceAccountToken(serviceToken.token)
                        ) {
                            return null
                        }
                        if (resolveServiceAccountToken === undefined)
                            return null
                        const record = await resolveServiceAccountToken(
                            hashServiceAccountToken(serviceToken.token)
                        )
                        if (record === null) {
                            throw new SessionServiceAccountRefused({
                                code: 'service_account_not_found',
                                reason: 'service account token was not found',
                            })
                        }
                        const now = new Date()
                        const evaluation = evaluateServiceAccountTokenRecord({
                            record,
                            now,
                        })
                        if (!evaluation.ok) {
                            throw new SessionServiceAccountRefused({
                                code: evaluation.code,
                                reason: evaluation.reason,
                            })
                        }
                        if (markServiceAccountTokenUsed !== undefined) {
                            void Promise.resolve()
                                .then(() =>
                                    markServiceAccountTokenUsed(
                                        evaluation.actor.tokenId
                                    )
                                )
                                .catch(() => undefined)
                        }
                        const resolved = serviceAccountSessionShape(
                            evaluation.actor,
                            now
                        ) as unknown as UserSession
                        const policy = effectiveMfaPolicyFor(
                            organizationIdOfSession(resolved)
                        )
                        if (policy?.enabled === true) {
                            const role = resolved.user.role ?? 'user'
                            const methods = mfaMethodsOf(resolved)
                            if (
                                mfaPolicyApplies(policy, { role }) &&
                                !mfaSatisfies(policy, methods)
                            ) {
                                resolved.user.mfaRequired = true
                            }
                        }
                        return resolved
                    }

                    const isKeyRequest = apiKeyFromHeaders(headers) !== null
                    const session = await getSession(auth, headers)
                    if (session === null) return null
                    if (typeof session.session.id !== 'string') return session

                    const clientIp = clientIpFromTrustedProxyHeaders(
                        headers,
                        trustedProxyHeaders
                    )
                    const facts =
                        readCredential === undefined
                            ? fallbackSessionFacts(session)
                            : ((await readCredential({
                                  keyId: isKeyRequest
                                      ? session.session.id
                                      : null,
                                  userId: session.user.id,
                                  twoFactorEnabled:
                                      session.user.twoFactorEnabled === true,
                                  headers,
                                  clientIp,
                              }).catch(() => null)) ??
                              (isKeyRequest
                                  ? {
                                        ...fallbackSessionFacts(session),
                                        // The key row could not be read: cap at the default role with no
                                        // permissions rather than letting the owner's session through.
                                        apiKey: {
                                            role: null,
                                            scope: {
                                                type: 'platform' as const,
                                            },
                                            permissions: [],
                                        },
                                    }
                                  : fallbackSessionFacts(session)))

                    // Enforce the key's network allowlist BEFORE any capability is granted. A missing or
                    // unparseable trusted client IP fails closed when the key restricts sources.
                    const allowlist = facts.ipAllowlist ?? []
                    if (allowlist.length > 0) {
                        const verdict = evaluateIpAllowlist({
                            allowlist,
                            clientIp,
                        })
                        if (!verdict.allowed) {
                            throw new SessionIpRefused({
                                code: verdict.code,
                                reason: verdict.reason,
                            })
                        }
                    }

                    const resolved = applySessionCredential(session, facts)
                    const policy = effectiveMfaPolicyFor(
                        organizationIdOfSession(resolved)
                    )
                    if (policy?.enabled === true) {
                        const role = resolved.user.role ?? 'user'
                        const methods = mfaMethodsOf(resolved)
                        if (
                            mfaPolicyApplies(policy, { role }) &&
                            !mfaSatisfies(policy, methods)
                        ) {
                            resolved.user.mfaRequired = true
                        }
                    }
                    return resolved
                },
                (cause) =>
                    cause instanceof SessionIpRefused ||
                    cause instanceof SessionServiceAccountRefused ||
                    cause instanceof SessionLookupFailed
                        ? cause
                        : new SessionLookupFailed({ cause })
            )
        }
    }
}

/** Better Auth's three answer shapes, read as one session or null. */
async function getSession(
    auth: Auth,
    headers: Headers
): Promise<UserSession | null> {
    const raw: unknown = await auth.api.getSession({
        headers,
        asResponse: false,
    })
    if (raw === null || typeof raw !== 'object') return null

    const response =
        raw instanceof Response
            ? raw
            : 'response' in raw && raw.response instanceof Response
              ? raw.response
              : null
    if (response !== null) {
        return response.ok
            ? ((await response.json().catch(() => null)) as UserSession | null)
            : null
    }
    return 'session' in raw && 'user' in raw ? (raw as UserSession) : null
}
