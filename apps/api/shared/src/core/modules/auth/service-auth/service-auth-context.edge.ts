import { Effect } from 'effect'

import {
    signActorClaim,
    type ClaimKeyPair,
} from '@deployer/auth/server/actor-claim'
import {
    apiKeyCredentialOfSession,
    mfaMethodsOf,
    sessionOrganizationIdOf,
} from '@deployer/auth/server/session'
import { SESSION_TOKEN_HEADER } from '@deployer/auth/server/session-token'

import { setCurrentOrganizationId } from '../../tenant/tenant-context'
import { SessionResolver } from '../orpc/session-resolver/session-resolver'

import { actorClaimKeyFromEnv } from './actor-claim-env'
import {
    runWithServiceAuth,
    type ServiceAuthContext,
} from './service-auth-context'

import type { HttpEdgeEntry } from '../../../../server/http-edge/http-edge'
import type { UserSession } from '../orpc/auth-utils/auth-utils'
import type { SessionResolverShape } from '../orpc/session-resolver/session-resolver'
import type { INestApplication } from '@nestjs/common'
import type { Request, RequestHandler, Response } from 'express'

/** The header (and the bearer prefix) a caller uses to present an API key. */
const HDR_API_KEY = 'x-api-key'
const API_KEY_PREFIX = 'dk_'

/** The explicit session token on the request, when one was presented in the header (never parsed from the cookie). */
function sessionTokenOf(req: Request): string | undefined {
    const direct = req.headers[SESSION_TOKEN_HEADER]
    const raw = Array.isArray(direct) ? direct[0] : direct
    if (typeof raw !== 'string') return undefined
    const trimmed = raw.trim()
    return trimmed === '' ? undefined : trimmed
}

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
 * An explicit `x-deployer-session-token` header is forwarded as presented (never synthesized from the cookie) so a
 * peer's resolver can verify it locally; an absent header stays absent.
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
            const claimKey = options.claimKey ?? actorClaimKeyFromEnv()
            app.use(handlerFor(resolveSession, claimKey))
        },
    }
}

function handlerFor(
    resolveSession: (headers: Headers) => Promise<UserSession | null>,
    claimKey: ClaimKeyPair | undefined
): RequestHandler {
    return (req: Request, _res: Response, next: () => void): void => {
        const cookie = req.headers.cookie
        const sessionToken = sessionTokenOf(req)
        const apiKey = apiKeyOf(req)
        const context: ServiceAuthContext = {
            // `req.headers.cookie` is a string on Node's request; Better Auth's session lookup needs the raw header.
            cookie,
            authorization: req.headers.authorization,
            apiKey,
            sessionToken,
        }

        // Every fan-out of a session-less request is anonymous: nothing to resolve, nothing to mint. An explicit
        // session-token header or API key can resolve a session without a cookie, so it keeps the lookup alive.
        if (
            claimKey === undefined ||
            (cookie === undefined &&
                sessionToken === undefined &&
                apiKey === undefined)
        ) {
            runWithServiceAuth(context, next)
            return
        }

        let handed = false
        const proceed = (session: UserSession | null): void => {
            if (handed) return
            handed = true
            if (session === null) {
                runWithServiceAuth(context, next)
                return
            }
            const organizationId = sessionOrganizationIdOf(session)
            if (organizationId !== null)
                setCurrentOrganizationId(organizationId)
            runWithServiceAuth(
                {
                    ...context,
                    ...(organizationId === null ? {} : { organizationId }),
                    claimFor: claimIssuer(
                        session,
                        claimKey,
                        context.apiKey !== undefined,
                        organizationId
                    ),
                },
                next
            )
        }

        void resolveSession(headersWith(cookie, context.apiKey, sessionToken))
            .then(proceed)
            .catch(() => {
                // A lookup failure is "no session", logged by the resolver, never a 500 on a public route.
                proceed(null)
            })
    }
}

function headersWith(
    cookie: string | undefined,
    apiKey?: string,
    sessionToken?: string
): Headers {
    const headers = new Headers()
    if (cookie !== undefined) headers.set('cookie', cookie)
    // The ceiling reader keys off this header: without it an API-key request that ALSO carries a cookie resolves as a
    // plain session and the claim loses the key's scope (`AUTH-056`).
    if (apiKey !== undefined && apiKey !== '') headers.set('x-api-key', apiKey)
    // Only an explicitly presented token travels: the resolver verifies it authoritatively and fails closed rather
    // than falling back to introspection when it is stale.
    if (sessionToken !== undefined) {
        headers.set(SESSION_TOKEN_HEADER, sessionToken)
    }
    return headers
}

/** The claim per audience: the actor facts are fixed for the request, only the `aud` changes. */
function claimIssuer(
    session: UserSession,
    key: ClaimKeyPair,
    apiKey: boolean,
    organizationId: string | null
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
        ...(organizationId === null ? {} : { organizationId }),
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
