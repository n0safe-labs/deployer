import { createHash, type KeyObject } from 'node:crypto'

import { createORPCClient } from '@orpc/client'
import { createEffectClient, type EffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { Context, Data, Effect } from 'effect'

import {
    isPermission,
    mfaPolicyApplies,
    mfaSatisfies,
} from '@deployer/auth/authz'
import { apiKeyFromHeaders } from '@deployer/auth/server'
import {
    applySessionCredential,
    fallbackSessionFacts,
    mfaMethodsOf,
    SESSION_TOKEN_AUDIENCE,
    SESSION_TOKEN_COOKIE,
    SESSION_TOKEN_HEADER,
    sessionTokenRingKeys,
    verifySessionToken,
    type SessionCredentialFacts,
    type SessionTokenClaims,
} from '@deployer/auth/server'
import {
    identityAuthzEpochSchema,
    identityInternalContract,
    identitySessionIntrospectionSchema,
    type IdentityInternalContract,
    type IdentitySessionCredentials,
    type IdentitySessionIntrospection,
} from '@deployer/identity-contracts'

import { installedMfaPolicy } from '../../../../authz/access-policy/access-policy'
import type { PurposeKeyRing } from '../../../node-state/purpose-keys'
import {
    SYSTEM_ACTOR_HEADER,
    signSystemActorClaim,
} from '../../system-actor/system-actor'

import { readBetterAuthSession } from './session-reader'

import type { Auth } from '../../../../../auth'
import type { ActorClaim } from '@deployer/auth/server/actor-claim'
import type { UserSession } from '../auth-utils/auth-utils'
import type { SecretShape } from '../secrets'
import type { ContractRouterClient } from '@orpc/contract'

/** Better Auth could not answer; the caller treats it as "no session" and logs it. */
export class SessionLookupFailed extends Data.TaggedError(
    'SessionLookupFailed'
)<{
    readonly cause: unknown
}> {}

export type SessionResolverShape = {
    /** The caller's session from the request headers, or null when there is none. Better Auth does the check. */
    readonly resolve: (
        headers: Headers
    ) => Effect.Effect<UserSession | null, SessionLookupFailed>
}

/** What the host's credential reader is asked: the key behind an API-key request, and the account either way. */
export interface SessionCredentialQuery {
    /** The `apikey` id, when the request authenticated with a key; null for a browser session. */
    readonly keyId: string | null
    /** The Better Auth session id; lets a reader load a browser session's active organization. */
    readonly sessionId?: string | null
    readonly userId: string
    /** Better Auth's own column, already on the resolved session; saves one read per request. */
    readonly twoFactorEnabled: boolean
}

/** The reader a host supplies: the key row's ceiling plus the account's enrolled factors. */
export type SessionCredentialReader = (
    query: SessionCredentialQuery
) => Promise<SessionCredentialFacts | null>

/** What `SessionResolver.remote` needs: where identity is, the node's claim-purpose signing secret, and who is asking. */
export type RemoteSessionResolverDeps = {
    readonly origin: string
    readonly secret: SecretShape
    readonly source: string
    /** The node's session purpose-key ring; absent means no local token verification. */
    readonly sessionKeyRing?: () => Effect.Effect<PurposeKeyRing | null>
    /** Test/injection seam for the current authorization epoch. */
    readonly epoch?: () => Effect.Effect<number | null, unknown>
    /** How long an introspection answer is cached; default 10 s. */
    readonly introspectionTtlMs?: number
    /** How long the current authorization epoch is cached; default 5 s. */
    readonly epochTtlMs?: number
    readonly now?: () => Date
    /** Test seam; defaults to an OpenAPILink client bound to the contract + origin. */
    readonly client?: {
        introspect: (
            input: IdentitySessionCredentials
        ) => Effect.Effect<unknown, unknown>
        authzEpoch?: (
            input: Record<string, never>
        ) => Effect.Effect<unknown, unknown>
    }
}

/**
 * Tag and contract: how a request's session is found.
 *
 * `SessionResolver.live` verifies it locally through Better Auth (the auth authority); `SessionResolver.remote`
 * forwards it to identity, the only process that constructs Better Auth after the split.
 */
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
        constructor(
            private readonly auth: Auth,
            /** The credential facts behind a session, or null when the host cannot read them. */
            private readonly readCredential?: SessionCredentialReader
        ) {}

        resolve(headers: Headers): ReturnType<SessionResolverShape['resolve']> {
            const auth = this.auth
            const readCredential = this.readCredential
            return Effect.gen(function* () {
                const isKeyRequest = apiKeyFromHeaders(headers) !== null
                const session = yield* Effect.tryPromise({
                    try: () => readBetterAuthSession(auth, headers),
                    catch: (cause) => new SessionLookupFailed({ cause }),
                })
                if (session === null) return null
                if (typeof session.session.id !== 'string') return session

                const credential =
                    readCredential === undefined
                        ? null
                        : yield* Effect.tryPromise({
                              try: () =>
                                  readCredential({
                                      keyId: isKeyRequest
                                          ? session.session.id
                                          : null,
                                      sessionId: session.session.id,
                                      userId: session.user.id,
                                      twoFactorEnabled:
                                          session.user.twoFactorEnabled ===
                                          true,
                                  }),
                              catch: (cause) => cause,
                          }).pipe(
                              Effect.catch(() => Effect.succeed(null)),
                              Effect.catchDefect(() => Effect.succeed(null))
                          )
                const facts =
                    readCredential === undefined
                        ? fallbackSessionFacts(session)
                        : (credential ??
                          (isKeyRequest
                              ? {
                                    ...fallbackSessionFacts(session),
                                    // The key row could not be read: cap at the default role with no
                                    // permissions rather than letting the owner's session through.
                                    // The key's org is unknown; never leak the owner session's org.
                                    organizationId: null,
                                    apiKey: {
                                        role: null,
                                        scope: {
                                            type: 'platform' as const,
                                        },
                                        permissions: [],
                                    },
                                }
                              : fallbackSessionFacts(session)))

                const resolved = applySessionCredential(session, facts)
                const policy = installedMfaPolicy()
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
            }).pipe(
                Effect.catch((cause) =>
                    cause instanceof SessionLookupFailed
                        ? Effect.fail(cause)
                        : Effect.fail(new SessionLookupFailed({ cause }))
                ),
                Effect.catchDefect((cause) =>
                    Effect.fail(new SessionLookupFailed({ cause }))
                )
            )
        }
    }

    /**
     * Identity is the only Better Auth server; this process asks it for the session.
     *
     * The caller's OWN credential is forwarded (cookie, authorization, `x-api-key`) under a fresh system-actor claim.
     * Identity never trusts the claim as a session: it still verifies the credential through Better Auth. Anything that
     * is not a positive answer — unreachable, malformed, expired, null — is "no session"; the cookie is never trusted.
     *
     * An explicit session token (`x-deployer-session-token` or the `deployer.session_token` cookie) is verified locally
     * with the node's session purpose key ring and never falls back to introspection. Answers without an explicit token
     * are cached briefly: the returned EdDSA token verifies locally, or the answer is revalidated by epoch.
     */
    static readonly remote = class RemoteSessionResolverImpl implements SessionResolverShape {
        private epochCache: { value: number; expiresAtMs: number } | null = null
        private readonly introspectionCache = new Map<
            string,
            IntrospectionCacheEntry
        >()

        constructor(private readonly deps: RemoteSessionResolverDeps) {}

        resolve(headers: Headers): ReturnType<SessionResolverShape['resolve']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.deps.now?.() ?? new Date()
                const explicitToken = explicitSessionToken(headers)
                if (explicitToken !== null) {
                    return yield* this.resolveLocalToken(explicitToken, now)
                }
                return yield* this.resolveThroughIntrospection(headers, now)
            }).pipe(
                Effect.catch((cause) =>
                    Effect.fail(new SessionLookupFailed({ cause }))
                ),
                Effect.catchDefect((cause) =>
                    Effect.fail(new SessionLookupFailed({ cause }))
                )
            )
        }

        private resolveLocalToken(
            token: string,
            now: Date
        ): Effect.Effect<UserSession | null> {
            return Effect.gen({ self: this }, function* () {
                const publicKeys = yield* this.sessionPublicKeys()
                if (publicKeys === null) return null
                const currentEpoch = yield* this.currentEpoch(now)
                const verified = verifySessionToken(token, {
                    audience: SESSION_TOKEN_AUDIENCE,
                    publicKeys,
                    now,
                    currentEpoch,
                })
                if (!verified.ok) return null
                return sessionFromClaims(verified.claims)
            }).pipe(
                Effect.catch(() => Effect.succeed(null)),
                Effect.catchDefect(() => Effect.succeed(null))
            )
        }

        private sessionPublicKeys(): Effect.Effect<ReadonlyMap<
            string,
            KeyObject
        > | null> {
            const readRing = this.deps.sessionKeyRing
            if (readRing === undefined) return Effect.succeed(null)
            return Effect.gen(function* () {
                const ring = yield* readRing()
                if (ring === null) return null
                return sessionTokenRingKeys({
                    generation: ring.generation,
                    current: ring.current,
                    previous: ring.previous.map((entry) => ({
                        generation: entry.generation,
                        key: entry.key,
                    })),
                }).publicKeys
            }).pipe(
                Effect.catch(() => Effect.succeed(null)),
                Effect.catchDefect(() => Effect.succeed(null))
            )
        }

        private currentEpoch(now: Date): Effect.Effect<number | null> {
            return Effect.gen({ self: this }, function* () {
                const nowMs = now.getTime()
                if (
                    this.epochCache !== null &&
                    this.epochCache.expiresAtMs > nowMs
                ) {
                    return this.epochCache.value
                }
                const value = yield* this.fetchEpoch(now)
                if (!validEpoch(value)) return null
                this.epochCache = {
                    value,
                    expiresAtMs:
                        nowMs + (this.deps.epochTtlMs ?? DEFAULT_EPOCH_TTL_MS),
                }
                return value
            }).pipe(
                Effect.catch(() => Effect.succeed(null)),
                Effect.catchDefect(() => Effect.succeed(null))
            )
        }

        private fetchEpoch(now: Date): Effect.Effect<number | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const injectedEpoch = this.deps.epoch
                if (injectedEpoch !== undefined) return yield* injectedEpoch()
                const secret = yield* this.deps.secret.get()
                if (secret === null || secret === '') {
                    return yield* Effect.fail(
                        new Error(
                            'platform secret is not configured; cannot ask identity for the session'
                        )
                    )
                }
                const token = signSystemActorClaim(
                    { source: this.deps.source, aud: IDENTITY_AUDIENCE },
                    secret,
                    now
                )
                const injectedAuthzEpoch = this.deps.client?.authzEpoch
                const raw =
                    injectedAuthzEpoch !== undefined
                        ? yield* injectedAuthzEpoch({})
                        : yield* identityIntrospectionClient(
                              this.deps.origin,
                              token
                          ).authzEpoch({})
                return identityAuthzEpochSchema.parse(raw).value
            })
        }

        private resolveThroughIntrospection(
            headers: Headers,
            now: Date
        ): Effect.Effect<UserSession | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const cookie = headers.get('cookie')
                const authorization = headers.get('authorization')
                const apiKey = headers.get('x-api-key')
                const cacheKey = credentialsCacheKey(
                    cookie,
                    authorization,
                    apiKey
                )
                const nowMs = now.getTime()
                const cached = this.introspectionCache.get(cacheKey)

                if (cached !== undefined && cached.expiresAtMs > nowMs) {
                    if (cached.token !== null) {
                        const resolved = yield* this.resolveLocalToken(
                            cached.token,
                            now
                        )
                        if (resolved !== null) return resolved
                        this.introspectionCache.delete(cacheKey)
                        return null
                    }
                    const currentEpoch = yield* this.currentEpoch(now)
                    if (
                        currentEpoch !== null &&
                        cached.epoch !== null &&
                        currentEpoch === cached.epoch
                    ) {
                        const resolved = sessionFromIntrospection(
                            cached.answer,
                            now
                        )
                        if (resolved !== null) return resolved
                        this.introspectionCache.delete(cacheKey)
                        return null
                    }
                    this.introspectionCache.delete(cacheKey)
                }

                const secret = yield* this.deps.secret.get()
                if (secret === null || secret === '') {
                    return yield* Effect.fail(
                        new Error(
                            'platform secret is not configured; cannot ask identity for the session'
                        )
                    )
                }
                // A claim lives 60 s and belongs to one call: signed here, never cached.
                const token = signSystemActorClaim(
                    { source: this.deps.source, aud: IDENTITY_AUDIENCE },
                    secret,
                    now
                )
                const client =
                    this.deps.client ??
                    identityIntrospectionClient(this.deps.origin, token)

                const raw = yield* client.introspect({
                    cookie,
                    authorization,
                    apiKey,
                })
                const parsed = identitySessionIntrospectionSchema.parse(raw)
                const resolved = sessionFromIntrospection(parsed, now)
                if (resolved === null) return null

                const parsedEpoch = parsed.epoch
                if (validEpoch(parsedEpoch)) {
                    this.epochCache = {
                        value: parsedEpoch,
                        expiresAtMs:
                            nowMs +
                            (this.deps.epochTtlMs ?? DEFAULT_EPOCH_TTL_MS),
                    }
                }
                const ttlExpiresAtMs =
                    nowMs +
                    (this.deps.introspectionTtlMs ??
                        DEFAULT_INTROSPECTION_TTL_MS)
                const tokenExpiresAtMs = parsed.accessToken?.expiresAt.getTime()
                const expiresAtMs =
                    tokenExpiresAtMs === undefined
                        ? ttlExpiresAtMs
                        : Math.min(ttlExpiresAtMs, tokenExpiresAtMs)
                this.rememberIntrospection(cacheKey, {
                    token: parsed.accessToken?.token ?? null,
                    epoch: parsed.epoch ?? null,
                    answer: parsed,
                    expiresAtMs,
                })
                return resolved
            })
        }

        private rememberIntrospection(
            key: string,
            entry: IntrospectionCacheEntry
        ): void {
            this.introspectionCache.delete(key)
            while (
                this.introspectionCache.size >= MAX_INTROSPECTION_CACHE_ENTRIES
            ) {
                const oldest = this.introspectionCache.keys().next().value
                if (oldest === undefined) break
                this.introspectionCache.delete(oldest)
            }
            this.introspectionCache.set(key, entry)
        }
    }
}

type IntrospectionCacheEntry = {
    readonly token: string | null
    readonly epoch: number | null
    readonly answer: IdentitySessionIntrospection
    readonly expiresAtMs: number
}

const DEFAULT_EPOCH_TTL_MS = 5_000
const DEFAULT_INTROSPECTION_TTL_MS = 10_000
const MAX_INTROSPECTION_CACHE_ENTRIES = 1_000

function validEpoch(value: unknown): value is number {
    return (
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    )
}

function explicitSessionToken(headers: Headers): string | null {
    const headerToken = headers.get(SESSION_TOKEN_HEADER)
    if (headerToken !== null && headerToken !== '') return headerToken
    const cookieHeader = headers.get('cookie')
    if (cookieHeader === null || cookieHeader === '') return null
    for (const part of cookieHeader.split(';')) {
        const trimmed = part.trim()
        if (trimmed === '') continue
        const separator = trimmed.indexOf('=')
        if (separator <= 0) continue
        const name = trimmed.slice(0, separator).trim()
        if (name !== SESSION_TOKEN_COOKIE) continue
        const rawValue = trimmed.slice(separator + 1).trim()
        if (rawValue === '') return null
        let value: string
        try {
            value = decodeURIComponent(rawValue)
        } catch {
            value = rawValue
        }
        return value === '' ? null : value
    }
    return null
}

function credentialsCacheKey(
    cookie: string | null,
    authorization: string | null,
    apiKey: string | null
): string {
    return createHash('sha256')
        .update(
            JSON.stringify([cookie ?? '', authorization ?? '', apiKey ?? ''])
        )
        .digest('hex')
}

type SessionMapInput = {
    readonly session: {
        readonly id: string
        readonly userId: string
        readonly expiresAt: Date
    }
    readonly user: {
        readonly id: string
        readonly role: string | null
        readonly twoFactorEnabled: boolean
        readonly banned: boolean | null
        readonly impersonatedBy: string | null
    }
    readonly mfa: { readonly totp: boolean; readonly passkey: boolean }
    readonly apiKey: {
        readonly role: string | null
        readonly scope: NonNullable<SessionCredentialFacts['apiKey']>['scope']
        readonly permissions: readonly string[]
    } | null
    readonly organizationId?: string | null
}

function sessionFromClaims(claims: SessionTokenClaims): UserSession {
    return mapSession({
        session: {
            id: claims.sid,
            userId: claims.sub,
            expiresAt: new Date(claims.sidExpiresAt * 1000),
        },
        user: {
            id: claims.sub,
            role: claims.role,
            twoFactorEnabled: claims.twoFactorEnabled,
            banned: claims.banned,
            impersonatedBy: claims.impersonatedBy,
        },
        mfa: claims.mfa,
        apiKey:
            claims.apiKey === null
                ? null
                : {
                      role: claims.apiKey.role,
                      scope: claims.apiKey.scope,
                      permissions: claims.apiKey.permissions,
                  },
        organizationId: claims.org ?? claims.apiKey?.organizationId ?? null,
    })
}

/** Build the session a verified actor claim stands for. */
export function sessionFromActorClaim(claim: ActorClaim): UserSession {
    const mfa = claim.mfa ?? { totp: false, passkey: false }
    return mapSession({
        session: {
            id: claim.sid,
            userId: claim.sub,
            expiresAt: new Date(claim.exp * 1000),
        },
        user: {
            id: claim.sub,
            role: claim.role,
            twoFactorEnabled: mfa.totp,
            banned: false,
            impersonatedBy: null,
        },
        mfa,
        apiKey:
            claim.credential === undefined
                ? null
                : {
                      role: claim.credential.role,
                      scope: claim.credential.scope,
                      permissions: claim.credential.permissions ?? [],
                  },
        organizationId: claim.org ?? null,
    })
}

function sessionFromIntrospection(
    parsed: IdentitySessionIntrospection,
    now: Date
): UserSession | null {
    if (parsed.session === null || parsed.user === null) return null
    if (parsed.session.expiresAt.getTime() <= now.getTime()) return null
    return mapSession({
        session: parsed.session,
        user: parsed.user,
        mfa: parsed.mfa,
        apiKey: parsed.apiKey,
        organizationId:
            parsed.organizationId ?? parsed.apiKey?.organizationId ?? null,
    })
}

function mapSession(input: SessionMapInput): UserSession {
    const facts: SessionCredentialFacts = {
        ...(input.organizationId === undefined
            ? {}
            : { organizationId: input.organizationId }),
        ...(input.apiKey === null
            ? {}
            : {
                  apiKey: {
                      role: input.apiKey.role,
                      scope: input.apiKey.scope,
                      permissions:
                          input.apiKey.permissions.filter(isPermission),
                  },
              }),
        mfa: input.mfa,
    }
    const resolved = applySessionCredential(
        {
            session: { id: input.session.id },
            user: input.user,
        },
        facts
    )
    const user: {
        role?: string | null
        twoFactorEnabled?: boolean | null
        [key: string]: unknown
    } = { ...resolved.user }
    const resolvedSession = resolved.session as typeof resolved.session & {
        readonly activeOrganizationId?: string | null
    }
    const policy = installedMfaPolicy()
    if (policy?.enabled === true) {
        const role = typeof user.role === 'string' ? user.role : 'user'
        const methods = mfaMethodsOf({
            session: resolved.session,
            user,
        })
        if (
            mfaPolicyApplies(policy, { role }) &&
            !mfaSatisfies(policy, methods)
        ) {
            user.mfaRequired = true
        }
    }

    // Only id/role/credential/mfa/impersonatedBy are read downstream (verified: `rg "auth\.user\."`).
    // The required Better Auth columns are inert placeholders so this stays one cast, at the boundary.
    return {
        session: {
            id: input.session.id,
            token: '',
            userId: input.session.userId,
            expiresAt: input.session.expiresAt,
            createdAt: new Date(0),
            updatedAt: new Date(0),
            ipAddress: null,
            userAgent: null,
            impersonatedBy: input.user.impersonatedBy,
            ...(resolvedSession.activeOrganizationId === undefined
                ? {}
                : {
                      activeOrganizationId:
                          resolvedSession.activeOrganizationId,
                  }),
        },
        user: {
            name: '',
            email: '',
            emailVerified: false,
            image: null,
            createdAt: new Date(0),
            updatedAt: new Date(0),
            ...user,
        },
    } as unknown as UserSession
}

const IDENTITY_AUDIENCE = 'identity'

/**
 * The client identity's internal router is reached through: a signed claim per call, bound to the contract + origin.
 * The 5 s timeout keeps a hung peer from holding a request open; a timeout is a failed lookup, never a trusted cookie.
 */
function identityIntrospectionClient(
    origin: string,
    token: string
): EffectClient<ContractRouterClient<IdentityInternalContract>> {
    return createEffectClient(
        createORPCClient<ContractRouterClient<IdentityInternalContract>>(
            new OpenAPILink(identityInternalContract, {
                origin,
                headers: { [SYSTEM_ACTOR_HEADER]: token },
                fetch: (url, init) =>
                    fetch(url, {
                        ...init,
                        signal: AbortSignal.timeout(5_000),
                    }),
            })
        )
    )
}
