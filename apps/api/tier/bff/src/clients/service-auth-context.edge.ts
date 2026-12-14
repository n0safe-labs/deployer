import { Effect } from 'effect'

import {
    claimKeyPairFromSecret,
    signActorClaim,
    type ClaimKeyPair,
} from '@deployer/auth/server/actor-claim'
import {
    apiKeyCredentialOfSession,
    mfaMethodsOf,
} from '@deployer/auth/server/session'
import type { HttpEdgeEntry } from '@deployer/shared/server'

import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import type { SessionResolverShape } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'

import {
    runWithServiceAuth,
    type ServiceAuthContext,
} from './service-auth-context'

import type { INestApplication } from '@nestjs/common'
import type { Request, RequestHandler, Response } from 'express'

/** The header (and the bearer prefix) a caller uses to present an API key. */
const HDR_API_KEY = 'x-api-key'
const API_KEY_PREFIX = 'dk_'

/** Where the actor-claim signing key comes from (`AUTH-057`). Unset means the claim path is off, not broken. */
const CLAIM_SECRET_ENV = 'ACTOR_CLAIM_SECRET'

/** The API key on the request, from `x-api-key` or a `Bearer dk_…` authorization. */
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
export function serviceAuthContextEdge(
    options: ServiceAuthContextOptions = {}
): HttpEdgeEntry {
    return {
        name: 'service-auth-context',
        mount: (app: INestApplication) => {
            const resolveSession =
                options.resolveSession ?? lazySessionResolver(app)
            const claimKey = options.claimKey ?? claimKeyFromEnv()
            app.use(handlerFor(resolveSession, claimKey))
        },
    }
}

function handlerFor(
    resolveSession: (headers: Headers) => Promise<UserSession | null>,
    claimKey: ClaimKeyPair | undefined
): RequestHandler {
    return (req: Request, _res: Response, next: () => void): void => {
        const context: ServiceAuthContext = {
            // `req.headers.cookie` is a string on Node's request; Better Auth's session lookup needs the raw header.
            cookie: req.headers.cookie,
            authorization: req.headers.authorization,
            apiKey: apiKeyOf(req),
        }

        // Every fan-out of a session-less request is anonymous: nothing to resolve, nothing to mint.
        const cookie = req.headers.cookie
        if (claimKey === undefined || cookie === undefined) {
            runWithServiceAuth(context, next)
            return
        }

        let handed = false
        const proceed = (session: UserSession | null): void => {
            if (handed) return
            handed = true
            runWithServiceAuth(
                session === null
                    ? context
                    : {
                          ...context,
                          claimFor: claimIssuer(
                              session,
                              claimKey,
                              context.apiKey !== undefined
                          ),
                      },
                next
            )
        }

        void resolveSession(headersWith(cookie, context.apiKey))
            .then(proceed)
            .catch(() => {
                // A lookup failure is "no session", logged by the resolver, never a 500 on a public route.
                proceed(null)
            })
    }
}

function headersWith(cookie: string, apiKey?: string): Headers {
    const headers = new Headers()
    headers.set('cookie', cookie)
    // The ceiling reader keys off this header: without it an API-key request that ALSO carries a cookie resolves as a
    // plain session and the claim loses the key's scope (`AUTH-056`).
    if (apiKey !== undefined && apiKey !== '') headers.set('x-api-key', apiKey)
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

function claimKeyFromEnv(): ClaimKeyPair | undefined {
    const secret = process.env[CLAIM_SECRET_ENV]
    if (secret === undefined || secret.length === 0) return undefined
    return claimKeyPairFromSecret(secret)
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
