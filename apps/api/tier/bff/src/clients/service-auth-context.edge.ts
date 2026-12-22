import { Effect } from 'effect'

import { trustedProxyHeadersFromEnv } from '@deployer/auth/server'
import {
    claimKeyPairFromSecret,
    signActorClaim,
    type ClaimKeyPair,
} from '@deployer/auth/server/actor-claim'
import {
    apiKeyCredentialOfSession,
    mfaMethodsOf,
} from '@deployer/auth/server/session'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import type { SessionResolverShape } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'
import type { HttpEdgeEntry } from '@deployer/shared/server'

import {
    runWithServiceAuth,
    type ServiceAuthContext,
} from './service-auth-context'

import type { INestApplication } from '@nestjs/common'
import type { Request, RequestHandler, Response } from 'express'

/** The header (and the bearer prefix) a caller uses to present an API key. */
const HDR_API_KEY = 'x-api-key'
const API_KEY_PREFIX = 'dk_'
const HDR_SERVICE_ACCOUNT_TOKEN = 'x-service-account-token'
const SERVICE_ACCOUNT_TOKEN_PREFIX = 'dsa_'

/**
 * Optional environment fallback for deployments that have not provisioned the platform secret yet. The normal source
 * is the `PlatformSecret` ring resolved lazily from the app container (`AUTH-057`).
 */
const CLAIM_SECRET_ENV = 'ACTOR_CLAIM_SECRET'

/** The API key on the request, from `x-api-key` or a `Bearer dk_…` authorization. */
function headerValue(value: string | string[] | undefined): string | undefined {
    if (typeof value === 'string')
        return value.trim() === '' ? undefined : value
    if (Array.isArray(value)) {
        const first = value[0]
        return typeof first === 'string' && first.trim() !== ''
            ? first
            : undefined
    }
    return undefined
}

/** The configured trusted proxy headers as the incoming request presented them; nothing else travels. */
function trustedProxyHeadersOf(req: Request): Record<string, string> {
    const headers: Record<string, string> = {}
    for (const name of trustedProxyHeadersFromEnv()) {
        const raw = req.headers[name]
        if (typeof raw === 'string') {
            if (raw !== '') headers[name] = raw
        } else if (Array.isArray(raw)) {
            const joined = raw.join(', ')
            if (joined !== '') headers[name] = joined
        }
    }
    return headers
}

/** The raw Authorization header when it is a service-account bearer (`Bearer dsa_…`). */
function serviceAccountAuthorization(
    authorization: string | undefined
): string | undefined {
    if (authorization === undefined) return undefined
    const trimmed = authorization.trim()
    const [scheme, token] = trimmed.split(/\s+/u)
    if (
        scheme?.toLowerCase() !== 'bearer' ||
        !token?.startsWith(SERVICE_ACCOUNT_TOKEN_PREFIX)
    ) {
        return undefined
    }
    return trimmed
}

function apiKeyOf(req: Request): string | undefined {
    const direct = req.headers[HDR_API_KEY]
    if (typeof direct === 'string' && direct.length > 0) return direct
    if (Array.isArray(direct) && direct[0] !== undefined) return direct[0]

    const authorization = req.headers.authorization
    if (typeof authorization !== 'string') return undefined

    const token = authorization.replace(/^bearer\s+/iu, '')
    return token.startsWith(API_KEY_PREFIX) ? token : undefined
}

/** What the edge needs to be substitutable in a spec; production passes nothing and resolves both from the app. */
export interface ServiceAuthContextOptions {
    readonly resolveSession?: (headers: Headers) => Promise<UserSession | null>
    readonly claimKey?: ClaimKeyPair
}

/**
 * Binds the CALLER's identity to the request, so every fan-out the BFF makes on their behalf is made as them.
 *
 * ── WHY THE CLAIM IS MINTED HERE (`ARCH-054`, `SEC-030`) ────────────────────
 * The BFF no longer relays requests, so the cookie stops at it. This edge resolves the session ONCE and stores a
 * `claimFor(audience)` function in AsyncLocalStorage. `ServiceClientRegistry` reads it on each outgoing leg, so every
 * peer gets a signed claim addressed to itself. The cookie still rides beside the claim until the services' session
 * middleware verifies it (`AUTH-060`); when it does, the three transitional lines in `serviceAuthHeaders` disappear.
 *
 * ── WHY IT IS NOT A GUARD ───────────────────────────────────────────────────
 * A guard runs for CONTROLLER routes only. The fan-out happens in oRPC handlers, including paths a guard does not wrap,
 * and the identity must be in place before anything reads it. Middleware is the layer that holds both properties.
 *
 * ── WHY AN ANONYMOUS REQUEST IS NOT REJECTED ────────────────────────────────
 * Whether a caller must be authenticated is a property of the PROCEDURE, and the services enforce it on the leg they
 * receive. Refusing at the edge would break the public procedures (health, setup, login) that legitimately fan out with
 * no session. A request with no cookie skips the lookup entirely, so probes pay nothing.
 */
/**
 * The claim signing key: a static pair for specs, or resolved per request from the app's `PlatformSecret` ring.
 * `ACTOR_CLAIM_SECRET` is only a fallback when the platform secret is absent.
 */
type ClaimKeySource =
    ClaimKeyPair | undefined | (() => Promise<ClaimKeyPair | undefined>)

export function serviceAuthContextEdge(
    options: ServiceAuthContextOptions = {}
): HttpEdgeEntry {
    return {
        name: 'service-auth-context',
        mount: (app: INestApplication) => {
            const resolveSession =
                options.resolveSession ?? lazySessionResolver(app)
            const claimKey = options.claimKey ?? lazyClaimKey(app)
            app.use(handlerFor(resolveSession, claimKey))
        },
    }
}

function handlerFor(
    resolveSession: (headers: Headers) => Promise<UserSession | null>,
    claimKey: ClaimKeySource
): RequestHandler {
    return (req: Request, _res: Response, next: () => void): void => {
        const proxyHeaders = trustedProxyHeadersOf(req)
        const serviceAccountToken = headerValue(
            req.headers[HDR_SERVICE_ACCOUNT_TOKEN]
        )
        const context: ServiceAuthContext = {
            // `req.headers.cookie` is a string on Node's request; Better Auth's session lookup needs the raw header.
            cookie: req.headers.cookie,
            authorization: req.headers.authorization,
            apiKey: apiKeyOf(req),
            ...(serviceAccountToken === undefined
                ? {}
                : { serviceAccountToken }),
            ...(Object.keys(proxyHeaders).length === 0
                ? {}
                : { trustedProxyHeaders: proxyHeaders }),
        }

        // Every fan-out of a session-less request is anonymous: nothing to resolve, nothing to mint.
        const cookie = req.headers.cookie
        if (cookie === undefined) {
            runWithServiceAuth(context, next)
            return
        }

        let handed = false
        const proceed = (
            session: UserSession | null,
            key: ClaimKeyPair
        ): void => {
            if (handed) return
            handed = true
            runWithServiceAuth(
                session === null
                    ? context
                    : {
                          ...context,
                          claimFor: claimIssuer(
                              session,
                              key,
                              context.apiKey !== undefined
                          ),
                      },
                next
            )
        }
        const anonymous = (): void => {
            if (handed) return
            handed = true
            runWithServiceAuth(context, next)
        }

        const keyPromise =
            typeof claimKey === 'function'
                ? claimKey()
                : Promise.resolve(claimKey)
        void keyPromise
            .then((key) => {
                if (key === undefined) {
                    anonymous()
                    return
                }
                const lookup = resolveSession(
                    headersWith({
                        cookie,
                        apiKey: context.apiKey,
                        serviceAccountToken,
                        serviceTokenAuthorization: serviceAccountAuthorization(
                            req.headers.authorization
                        ),
                        trustedProxyHeaders: proxyHeaders,
                    })
                )
                return lookup
                    .then((session) => {
                        proceed(session, key)
                    })
                    .catch(() => {
                        // A lookup failure is "no session", logged by the resolver, never a 500 on a public route.
                        proceed(null, key)
                    })
            })
            .catch(() => {
                anonymous()
            })
    }
}

function headersWith(input: {
    readonly cookie: string
    readonly apiKey?: string | undefined
    readonly serviceAccountToken?: string | undefined
    readonly serviceTokenAuthorization?: string | undefined
    readonly trustedProxyHeaders?: Readonly<Record<string, string>> | undefined
}): Headers {
    const headers = new Headers()
    headers.set('cookie', input.cookie)
    // The ceiling reader keys off this header: without it an API-key request that ALSO carries a cookie resolves as a
    // plain session and the claim loses the key's scope (`AUTH-056`).
    if (input.apiKey !== undefined && input.apiKey !== '')
        headers.set('x-api-key', input.apiKey)
    if (input.serviceAccountToken !== undefined) {
        headers.set(HDR_SERVICE_ACCOUNT_TOKEN, input.serviceAccountToken)
    }
    if (input.serviceTokenAuthorization !== undefined) {
        headers.set('authorization', input.serviceTokenAuthorization)
    }
    // Trusted proxy headers let the BFF's own SessionResolver see the same client IP as the browser's edge.
    if (input.trustedProxyHeaders !== undefined) {
        for (const [name, value] of Object.entries(input.trustedProxyHeaders)) {
            headers.set(name, value)
        }
    }
    return headers
}

/** The claim per audience: the actor facts are fixed for the request, only the `aud` changes. */
function claimIssuer(
    session: UserSession,
    key: ClaimKeyPair,
    apiKey: boolean
): (audience: string) => string {
    // The key's ceiling (`AUTH-056`) travels with the claim: a service resolves GRANTS from the shared database, but the
    // `apikey` row is identity's, so the scope and the recorded permission set have to come from the BFF that read it.
    const credentialCeiling = apiKeyCredentialOfSession(session)
    const subject = {
        id: session.user.id,
        role: session.user.role ?? 'user',
        sessionId: session.session.id,
        credential: apiKey ? ('api_token' as const) : ('session' as const),
        aal: 1 as const,
        mfa: mfaMethodsOf(session),
        ...(credentialCeiling === null
            ? {}
            : {
                  credentialCeiling: {
                      role: credentialCeiling.role,
                      scope: credentialCeiling.scope,
                      permissions: credentialCeiling.permissions,
                  },
              }),
    }
    return (audience) => signActorClaim(subject, audience, key)
}

/**
 * Resolve the actor-claim signing key from the app's `PlatformSecret` provider on the FIRST request (the edge mounts
 * before Nest init), preferring the current ring value and falling back to the oldest available accepted value; the
 * `ACTOR_CLAIM_SECRET` environment value is only a fallback when the provider has no secret. A missing key is logged
 * once and the transitional cookie/API-key path continues; it is never silently treated as an invalid claim.
 */
function lazyClaimKey(
    app: INestApplication
): () => Promise<ClaimKeyPair | undefined> {
    let secretService: PlatformSecretShape | null | undefined
    let cachedSecret: string | null = null
    let cachedPair: ClaimKeyPair | undefined
    let warned = false
    const warnOnce = (message: string): void => {
        if (warned) return
        warned = true
        console.warn(message)
    }
    return async () => {
        if (secretService === undefined) {
            try {
                secretService =
                    app.get<PlatformSecretShape | undefined>(PlatformSecret, {
                        strict: false,
                    }) ?? null
            } catch {
                secretService = null
            }
        }
        let secret: string | null = null
        if (secretService !== null) {
            try {
                const current = await Effect.runPromise(secretService.get())
                if (typeof current === 'string' && current.trim().length > 0)
                    secret = current
            } catch {
                // The provider exists but its value could not be read; try its accepted ring below.
            }
            if (secret === null) {
                try {
                    const accepted = await Effect.runPromise(
                        secretService.accepted()
                    )
                    secret =
                        accepted.find(
                            (value): value is string =>
                                typeof value === 'string' &&
                                value.trim().length > 0
                        ) ?? null
                } catch {
                    secret = null
                }
            }
        }
        if (secret === null) {
            const fallback = process.env[CLAIM_SECRET_ENV]
            if (typeof fallback === 'string' && fallback.trim().length > 0)
                secret = fallback
        }
        if (secret === null) {
            warnOnce(
                'service-auth-context: no actor-claim signing key available (platform secret missing and ACTOR_CLAIM_SECRET unset); fan-out legs keep using the transitional forwarded credentials'
            )
            return undefined
        }
        if (secret !== cachedSecret) {
            cachedSecret = secret
            try {
                cachedPair = claimKeyPairFromSecret(secret)
            } catch {
                cachedPair = undefined
                warnOnce(
                    'service-auth-context: the actor-claim signing key could not be derived from the platform secret'
                )
            }
        }
        return cachedPair
    }
}

/**
 * The app's `SessionResolver`, resolved on the FIRST request and then remembered.
 *
 * Lazy because the edge is mounted between `create()` and `init()`: asking the container for a provider with an async
 * factory before init either throws or hands back an unresolved instance. A request only arrives after `listen()`, so the
 * first call is the first moment the container can answer. Tolerant on purpose: a spec mounts this edge on a stub app,
 * and an app without `AuthModule` still has to boot — no resolver means no claim, which is the honest state until both
 * the auth module and the secret are present.
 */
function lazySessionResolver(
    app: INestApplication
): (headers: Headers) => Promise<UserSession | null> {
    let resolver: SessionResolverShape | null | undefined
    return (headers) => {
        if (resolver === undefined) {
            try {
                resolver = app.get<SessionResolverShape>(SessionResolver, {
                    strict: false,
                })
            } catch {
                resolver = null
            }
        }
        if (resolver === null) return Promise.resolve(null)
        return Effect.runPromise(resolver.resolve(headers)).catch(() => null)
    }
}
