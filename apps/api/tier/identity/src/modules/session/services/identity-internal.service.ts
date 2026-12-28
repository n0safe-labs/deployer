import { eq } from 'drizzle-orm'
import { Context, Effect, Option } from 'effect'

import { apiKeyCredential, permissionsOfStatement } from '@deployer/auth/authz'
import {
    SESSION_TOKEN_AUDIENCE,
    SESSION_TOKEN_TTL_SECONDS,
    apiKeyFromHeaders,
    fallbackSessionFacts,
    sessionTokenRingKeys,
    signSessionToken,
    type SessionCredentialFacts,
} from '@deployer/auth/server'
import type {
    IdentityAuthzEpoch,
    IdentityCredentialVerifyInput,
    IdentityCredentialVerifyOutput,
    IdentitySessionAccessToken,
    IdentitySessionCredentials,
    IdentitySessionIntrospection,
} from '@deployer/identity-contracts'
import { RateLimiter, type RateLimiterShape } from '@deployer/rate-limit'
import {
    apikey,
    authzEpoch,
    passkey,
    session as authSession,
} from '@deployer/schema/global/identity/index'
import { readBetterAuthSession } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-reader'
import type { SessionCredentialQuery } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthCoreService,
    type AuthCoreServiceShape,
} from '@deployer/shared/core/modules/auth/services/auth-core.service'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'
import {
    DatabasePort,
    storage,
    type DatabaseShape,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    PurposeSecrets,
    type PurposeSecretsShape,
} from '@deployer/shared/core/modules/node-state/purpose-secrets'

/**
 * The peer surface answered by the only Better Auth server: what a forwarded credential
 * means, and whether an email/password pair is real — never a session for it.
 *
 * ── FAIL CLOSED, READ-ONLY ──────────────────────────────────────────────────
 * A missing or expired session is answered anonymously; a key request whose credential
 * row cannot be read is capped at the default role with no permissions. Nothing here
 * writes, and the session token never leaves this process.
 *
 * ── WHY BETTER AUTH FAILURES ARE NOT SWALLOWED ──────────────────────────────
 * A lookup rejection is an outage, not an anonymous caller. It stays a defect so the
 * boundary answers 500 instead of silently downgrading an authenticated peer.
 */
export type IdentityInternalServiceShape = {
    readonly introspect: (
        input: IdentitySessionCredentials
    ) => Effect.Effect<
        IdentitySessionIntrospection,
        never,
        AuthCoreService | DatabasePort
    >
    /**
     * Answer yes/no for one email/password pair, WITHOUT signing in.
     *
     * `AUTH_PROVIDER=remote` peers cannot reach the auth rows, so fleet's anti-abuse
     * check for app-instance registration is asked of the process that owns them.
     * Every negative outcome (unknown email, wrong password, rate limit, over-long
     * password) is the same `{ valid: false }` answer.
     */
    readonly verifyCredential: (
        input: IdentityCredentialVerifyInput,
        source: string
    ) => Effect.Effect<IdentityCredentialVerifyOutput, never, AuthCoreService>
    /**
     * The current authorization epoch; `null` means the epoch store is unreadable
     * and callers must fail closed.
     */
    readonly authzEpoch: () => Effect.Effect<
        IdentityAuthzEpoch,
        never,
        DatabasePort
    >
}

/** One introspection per peer call (`AUTH-054`): identity decides what the forwarded credential means. */
export class IdentityInternalService extends Context.Service<
    IdentityInternalService,
    IdentityInternalServiceShape
>()('identity/IdentityInternalService') {
    static readonly live = class IdentityInternalServiceImpl implements IdentityInternalServiceShape {
        /**
         * The readers are state a spec substitutes; the module wires nothing (the defaults read
         * the identity-owned `apikey`/`passkey` and `authz_epoch` rows from the global database
         * through Effect query builders).
         *
         * The two limiters are state the service OWNS: their buckets are per process, and a
         * spec substitutes them with a fixed clock. `source` is the peer service, so one bad
         * peer cannot spend another peer's budget.
         */
        constructor(
            private readonly readCredentialFor: (
                database: DatabaseShape,
                query: SessionCredentialQuery
            ) => Effect.Effect<
                SessionCredentialFacts | null,
                unknown
            > = readDbCredentialFacts,
            private readonly emailLimiter: RateLimiterShape = new RateLimiter.live(
                {
                    windowMs: 60_000,
                    max: 5,
                }
            ),
            private readonly sourceLimiter: RateLimiterShape = new RateLimiter.live(
                {
                    windowMs: 60_000,
                    max: 60,
                }
            ),
            private readonly readEpochFor: (
                database: DatabaseShape
            ) => Effect.Effect<
                number | null,
                unknown
            > = createDbAuthzEpochReader
        ) {}

        introspect(
            input: IdentitySessionCredentials
        ): ReturnType<IdentityInternalServiceShape['introspect']> {
            const readCredentialFor = this.readCredentialFor
            const readEpochFor = this.readEpochFor
            return Effect.gen(function* () {
                const core = yield* AuthCoreService
                const database = yield* DatabasePort

                // Only the three credential headers travel: never the peer's own request.
                const headers = credentialHeaders(input)
                // Better Auth boundary: external Promise API. A rejection stays a defect so the
                // peer answers 500 instead of silently downgrading an authenticated caller.
                const session = yield* Effect.promise(() =>
                    readBetterAuthSession(core.instance, headers)
                )
                if (session === null || isExpired(session)) {
                    return anonymousIntrospection()
                }

                const facts = yield* credentialFactsFor(
                    readCredentialFor,
                    database,
                    session,
                    apiKeyFromHeaders(headers) !== null
                )
                const introspection = introspectionOf(session, facts)
                const epoch = yield* readEpochSafely(readEpochFor, database)
                const secrets = yield* Effect.serviceOption(PurposeSecrets)
                const accessToken = yield* mintAccessTokenSafely({
                    introspection,
                    epoch,
                    secrets: Option.isSome(secrets) ? secrets.value : null,
                })
                return { ...introspection, epoch, accessToken }
            })
        }

        authzEpoch(): ReturnType<IdentityInternalServiceShape['authzEpoch']> {
            const readEpochFor = this.readEpochFor
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const value = yield* readEpochSafely(readEpochFor, database)
                return { value }
            })
        }

        verifyCredential(
            input: IdentityCredentialVerifyInput,
            source: string
        ): ReturnType<IdentityInternalServiceShape['verifyCredential']> {
            const email = input.email.trim().toLowerCase()
            const emailLimiter = this.emailLimiter
            const sourceLimiter = this.sourceLimiter

            return Effect.gen(function* () {
                // Refuse BEFORE any lookup or password work, and answer exactly what a
                // wrong password answers: a limited caller learns nothing about the email.
                if (!sourceLimiter.consumeNow(`source:${source}`).allowed)
                    return invalidCredential()
                if (!emailLimiter.consumeNow(`email:${email}`).allowed)
                    return invalidCredential()

                const core = yield* AuthCoreService
                // Better Auth boundary: external Promise API. A rejection stays a defect (500).
                return yield* Effect.promise(() =>
                    verifyAgainstBetterAuth(
                        core.instance,
                        email,
                        input.password
                    )
                )
            })
        }
    }
}

/** The only "not valid" answer: bad password, unknown email, rate limit and over-long password all return it. */
function invalidCredential(): IdentityCredentialVerifyOutput {
    return { valid: false, userId: null, role: null }
}

/**
 * Verify one email/password pair against Better Auth WITHOUT signing in.
 *
 * ── WHY THE INTERNAL PATH, NOT `signInEmail` ────────────────────────────────
 * `signInEmail` is the only public API that takes a password, and it MINTS A
 * SESSION ROW (and sets its cookie). This call must answer yes/no and nothing
 * else, so it reads the credential account and verifies the stored hash
 * directly. Nothing is written.
 *
 * ── WHY A MISS STILL HASHES ─────────────────────────────────────────────────
 * `password.hash` costs the same scrypt work as `verify`. Skipping it on an
 * unknown email would answer in microseconds where a wrong password takes
 * milliseconds — the enumeration oracle the single invalid answer forbids.
 *
 * A Better Auth rejection is an outage, not "invalid": it stays a defect so the
 * boundary fails closed with a 500 instead of telling a peer its user is wrong.
 */
async function verifyAgainstBetterAuth(
    auth: AuthCoreServiceShape['instance'],
    email: string,
    password: string
): Promise<IdentityCredentialVerifyOutput> {
    const ctx = await auth.$context

    // Reject BEFORE hashing: a 1024-char password must not become scrypt work.
    if (password.length > ctx.password.config.maxPasswordLength)
        return invalidCredential()

    const record = await ctx.internalAdapter.findUserByEmail(email, {
        includeAccounts: true,
    })
    if (record === null) {
        await ctx.password.hash(password)
        return invalidCredential()
    }

    const account = record.accounts.find(
        (candidate) =>
            candidate.providerId === 'credential' &&
            candidate.accountId === record.user.id
    )
    const hash = account?.password
    if (typeof hash !== 'string' || hash.length === 0) {
        await ctx.password.hash(password)
        return invalidCredential()
    }

    // `role` is a platform column on the auth user, not part of Better Auth's base type.
    const role = (record.user as { readonly role?: unknown }).role
    const valid = await ctx.password.verify({ hash, password })
    if (!valid) return invalidCredential()
    return {
        valid: true,
        userId: record.user.id,
        role: typeof role === 'string' ? role : null,
    }
}

/** The contract's "not authenticated" answer, the only shape that means it. */
function anonymousIntrospection(): IdentitySessionIntrospection {
    return {
        session: null,
        user: null,
        mfa: { totp: false, passkey: false },
        apiKey: null,
    }
}

/** A browser session must not outlive its row: identity re-checks the expiry it just read. */
function isExpired(session: UserSession): boolean {
    return new Date(session.session.expiresAt).getTime() <= Date.now()
}

/** The credentials a peer forwarded, as the headers Better Auth verifies. */
function credentialHeaders(input: IdentitySessionCredentials): Headers {
    const headers = new Headers()
    if (input.cookie !== null) headers.set('cookie', input.cookie)
    if (input.authorization !== null)
        headers.set('authorization', input.authorization)
    if (input.apiKey !== null) headers.set('x-api-key', input.apiKey)
    return headers
}

/** Same opaque id shape as tenant-context: a letter or digit first, then `_`/`-`, at most 64 chars. */
const ORGANIZATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

function normalizedOrganizationId(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return ORGANIZATION_ID_PATTERN.test(trimmed) ? trimmed : null
}

/**
 * Read the identity-owned credential rows through Effect query builders.
 *
 * The same facts as the shared async reader: the `apikey` row's recorded ceiling and scope plus
 * whether the account has an enrolled passkey. The default stays fail-closed in the caller.
 */
export function readDbCredentialFacts(
    database: DatabaseShape,
    query: SessionCredentialQuery
): Effect.Effect<SessionCredentialFacts | null, StorageFailure> {
    return storage(database, (db) =>
        Effect.gen(function* () {
            const keyId = query.keyId
            const keyRequest = keyId !== null
            const keyRow =
                keyId === null
                    ? undefined
                    : (yield* db
                          .select({
                              metadata: apikey.metadata,
                              permissions: apikey.permissions,
                              organizationId: apikey.organizationId,
                          })
                          .from(apikey)
                          .where(eq(apikey.id, keyId))
                          .limit(1))[0]
            const browserSessionId =
                !keyRequest &&
                typeof query.sessionId === 'string' &&
                query.sessionId.length > 0
                    ? query.sessionId
                    : null
            const sessionRow =
                browserSessionId === null
                    ? undefined
                    : (yield* db
                          .select({
                              activeOrganizationId:
                                  authSession.activeOrganizationId,
                          })
                          .from(authSession)
                          .where(eq(authSession.id, browserSessionId))
                          .limit(1))[0]
            const enrolledPasskey = (yield* db
                .select({ id: passkey.id })
                .from(passkey)
                .where(eq(passkey.userId, query.userId))
                .limit(1))[0]

            const parse = (raw: unknown): unknown => {
                if (typeof raw !== 'string') return raw
                try {
                    return JSON.parse(raw) as unknown
                } catch {
                    return null
                }
            }

            // Key request: the key's org, or null when the row is missing/unreadable (fail closed).
            // Browser session: the session row's active org, omitted when no session id was supplied.
            const organizationId = keyRequest
                ? normalizedOrganizationId(keyRow?.organizationId)
                : browserSessionId === null
                  ? undefined
                  : normalizedOrganizationId(sessionRow?.activeOrganizationId)

            return {
                ...(keyRow === undefined
                    ? {}
                    : {
                          apiKey: apiKeyCredential({
                              metadata: parse(keyRow.metadata),
                              permissions: permissionsOfStatement(
                                  parse(keyRow.permissions)
                              ),
                          }),
                      }),
                mfa: {
                    totp: query.twoFactorEnabled,
                    passkey: enrolledPasskey !== undefined,
                },
                ...(organizationId === undefined ? {} : { organizationId }),
            } satisfies SessionCredentialFacts
        })
    )
}

/**
 * The credential facts behind a resolved session, copied from the local resolver's
 * semantics: a key row's ceiling and scope, plus the account's enrolled factors.
 *
 * The read is fail-closed: absent or unreadable facts fall back to Better Auth's own
 * `twoFactorEnabled`, and a KEY request is additionally capped at the default role
 * with no permissions — never the key owner's session.
 */
function credentialFactsFor(
    readCredentialFor: (
        database: DatabaseShape,
        query: SessionCredentialQuery
    ) => Effect.Effect<SessionCredentialFacts | null, unknown>,
    database: DatabaseShape,
    session: UserSession,
    keyRequest: boolean
): Effect.Effect<SessionCredentialFacts> {
    const fallback = fallbackFacts(session, keyRequest)
    return Effect.suspend(() =>
        readCredentialFor(database, {
            keyId: keyRequest ? session.session.id : null,
            sessionId: session.session.id,
            userId: session.user.id,
            twoFactorEnabled: session.user.twoFactorEnabled === true,
        })
    ).pipe(
        Effect.map((facts) => facts ?? fallback),
        Effect.catch(() => Effect.succeed(fallback)),
        Effect.catchDefect(() => Effect.succeed(fallback))
    )
}

/** `fallbackSessionFacts`, plus the local resolver's stricter cap for an unreadable key row. */
function fallbackFacts(
    session: UserSession,
    keyRequest: boolean
): SessionCredentialFacts {
    const fallback = fallbackSessionFacts(session)
    if (!keyRequest) return fallback
    return {
        ...fallback,
        // The key row could not be read: its org is unknown, never the owner's session org.
        organizationId: null,
        apiKey: {
            role: null,
            scope: { type: 'platform' as const },
            permissions: [],
        },
    }
}

/** Better Auth's session plus its credential facts, mapped onto the peer contract. */
function introspectionOf(
    session: UserSession,
    facts: SessionCredentialFacts
): IdentitySessionIntrospection {
    const mfa = facts.mfa ??
        fallbackSessionFacts(session).mfa ?? {
            totp: false,
            passkey: false,
        }
    return {
        session: {
            id: session.session.id,
            userId: session.session.userId,
            expiresAt: new Date(session.session.expiresAt),
        },
        user: {
            id: session.user.id,
            role:
                typeof session.user.role === 'string'
                    ? session.user.role
                    : null,
            twoFactorEnabled: session.user.twoFactorEnabled === true,
            banned:
                typeof session.user.banned === 'boolean'
                    ? session.user.banned
                    : null,
            impersonatedBy:
                typeof session.user.impersonatedBy === 'string'
                    ? session.user.impersonatedBy
                    : null,
        },
        mfa: { totp: mfa.totp, passkey: mfa.passkey },
        ...(facts.organizationId === undefined
            ? {}
            : { organizationId: facts.organizationId }),
        apiKey: facts.apiKey
            ? {
                  role: facts.apiKey.role,
                  scope: facts.apiKey.scope,
                  permissions: [...(facts.apiKey.permissions ?? [])],
                  ...(facts.organizationId === undefined
                      ? {}
                      : { organizationId: facts.organizationId }),
              }
            : null,
    }
}

/**
 * Read the authorization epoch. Unreadable storage returns `null` (fail closed),
 * while a missing row is epoch `0` so the first bump to `1` invalidates tokens.
 * A fake DB without `select` is treated as an empty store and answers `0`.
 */
export function createDbAuthzEpochReader(
    database: DatabaseShape
): Effect.Effect<number | null> {
    return Effect.suspend((): Effect.Effect<number | null, StorageFailure> => {
        const selectable = database.db as { readonly select?: unknown }
        if (typeof selectable.select !== 'function') return Effect.succeed(0)
        return storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select({ value: authzEpoch.value })
                    .from(authzEpoch)
                    .where(eq(authzEpoch.id, 'global'))
                    .limit(1)
                return row?.value ?? 0
            })
        )
    }).pipe(
        Effect.catch(() => Effect.succeed(null)),
        Effect.catchDefect(() => Effect.succeed(null))
    )
}

function readEpochSafely(
    readEpochFor: (
        database: DatabaseShape
    ) => Effect.Effect<number | null, unknown>,
    database: DatabaseShape
): Effect.Effect<number | null> {
    return Effect.suspend(() => readEpochFor(database)).pipe(
        Effect.catch(() => Effect.succeed(null)),
        Effect.catchDefect(() => Effect.succeed(null))
    )
}

/**
 * Mint the short-lived local-verification token. Every failure (missing ring,
 * unreadable secrets, signing error) yields `null`; never the secret or token.
 */
function mintAccessTokenSafely(args: {
    readonly introspection: IdentitySessionIntrospection
    readonly epoch: number | null
    readonly secrets: PurposeSecretsShape | null
}): Effect.Effect<IdentitySessionAccessToken | null> {
    if (args.epoch === null || args.secrets === null)
        return Effect.succeed(null)
    const epoch = args.epoch
    const secrets = args.secrets
    return Effect.gen(function* () {
        const ring = yield* Effect.suspend(() => secrets.ring('session')).pipe(
            Effect.catch(() => Effect.succeed(null)),
            Effect.catchDefect(() => Effect.succeed(null))
        )
        if (ring === null) return null
        const user = args.introspection.user
        const session = args.introspection.session
        if (user === null || session === null) return null
        return yield* Effect.sync(() => {
            const { signing } = sessionTokenRingKeys(ring)
            const now = new Date()
            const token = signSessionToken(
                {
                    sub: user.id,
                    role: user.role,
                    org: args.introspection.organizationId ?? null,
                    sid: session.id,
                    sidExpiresAt: Math.floor(
                        session.expiresAt.getTime() / 1000
                    ),
                    epoch,
                    twoFactorEnabled: user.twoFactorEnabled,
                    banned: user.banned,
                    impersonatedBy: user.impersonatedBy,
                    mfa: {
                        totp: args.introspection.mfa.totp,
                        passkey: args.introspection.mfa.passkey,
                    },
                    apiKey:
                        args.introspection.apiKey === null
                            ? null
                            : {
                                  role: args.introspection.apiKey.role,
                                  scope: args.introspection.apiKey.scope,
                                  permissions: [
                                      ...args.introspection.apiKey.permissions,
                                  ],
                                  organizationId:
                                      args.introspection.apiKey
                                          .organizationId ?? null,
                              },
                },
                signing,
                { now, audience: SESSION_TOKEN_AUDIENCE }
            )
            return {
                token,
                expiresAt: new Date(
                    (Math.floor(now.getTime() / 1000) +
                        SESSION_TOKEN_TTL_SECONDS) *
                        1000
                ),
            }
        }).pipe(Effect.catchDefect(() => Effect.succeed(null)))
    })
}
