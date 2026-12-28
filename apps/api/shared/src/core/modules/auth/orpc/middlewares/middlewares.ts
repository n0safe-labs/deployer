import { Effect } from 'effect'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    memoryClaimReplayGuard,
    verifyClaim,
} from '@deployer/auth/server/actor-claim'
import { CLAIM_HEADER } from '@deployer/auth/server/claim-header'
import { sessionOrganizationIdOf } from '@deployer/auth/server/session'
import { actorFromContext } from '@deployer/effect-orpc'
import {
    effectMiddleware,
    Forbidden,
    Unauthenticated,
} from '@deployer/nest-effect'

import { PurposeSecrets } from '../../../node-state/purpose-secrets'
import {
    explicitOrganizationIdOf,
    setCurrentOrganizationId,
} from '../../../tenant/tenant-context'
import {
    SYSTEM_ACTOR_HEADER,
    verifySystemActorClaimWithReason,
    type SystemActorClaim,
    type SystemActorClaimRejectionDetails,
    type SystemActorClaimRejectionReason,
} from '../../system-actor'
import {
    actorClaimAudienceFromEnv,
    actorClaimKeyFromEnv,
} from '../../service-auth/actor-claim-env'

import {
    authRequestDiagnostic,
    callerSourceFromHeaders,
    failureMessageOf,
    formatAuthDiagnostic,
    markRequestAuthDiagnosed,
    requestHeadersOf,
    requestOfContext,
    type AuthDiagnosticReason,
} from '../auth-diagnostic'
import { AuthUtils, AuthUtilsEmpty } from '../auth-utils/auth-utils'
import {
    SessionResolver,
    sessionFromActorClaim,
} from '../session-resolver/session-resolver'
import { assertAuthenticated, type ORPCAuthContext } from '../types/types'

/**
 * The auth middlewares, written as Effects (`effectMiddleware`, over `@orpc/effect`'s `middlewareGen`).
 *
 * Each one declares what it needs as a service (`SessionResolver`, `PurposeSecrets`), and that need is carried
 * into the procedure's requirements: a service whose module does not provide it fails to compile instead of failing at the
 * first request. A refusal is a typed domain error (`Unauthenticated`, `Forbidden`) mapped to its status by kind.
 *
 * `requireAuth()` and `requireSystemActor()` are also what GRANT the actor: they provide `CurrentActor` to everything after
 * them, so code that needs one cannot be reached without having been validated here.
 */

/** An auth face that is a real session: logged in, with a session and a user. */
function isLoggedIn(value: unknown): value is ORPCAuthContext<true> {
    return (
        value !== null &&
        typeof value === 'object' &&
        Reflect.get(value, 'isLoggedIn') === true &&
        Reflect.get(value, 'session') !== null &&
        Reflect.get(value, 'session') !== undefined &&
        Reflect.get(value, 'user') !== null &&
        Reflect.get(value, 'user') !== undefined
    )
}

/**
 * Single-use actor-claim replay protection, shared for the process lifetime. In-process only: it protects one
 * API replica; a multi-replica deployment needs a shared store (`SEC-024`).
 */
const actorClaimReplayGuard = memoryClaimReplayGuard()

/** Reject an invalid actor claim and mark the request diagnosed so no later layer logs it again. */
const refuseActorClaim = (
    context: unknown,
    headers: Headers | null,
    audience: string,
    errorMessage: string | null = null
) =>
    Effect.gen(function* () {
        markRequestAuthDiagnosed(requestOfContext(context))
        yield* Effect.logWarning(
            formatAuthDiagnostic({
                reason: 'invalid-actor-claim',
                audience,
                request: authRequestDiagnostic(context, headers),
                errorMessage,
            })
        )
        return { auth: null, lookupFailed: true } as const
    })

/**
 * Who is calling, resolved ONCE per request: a verified actor claim first; then a session the request already
 * carries (a test, the BFF's forwarded context); otherwise Better Auth answers through `SessionResolver`. A lookup
 * that fails is "no session", logged ONCE as a structured WARN and marked on the request so the interceptor does
 * not warn a second time, never a 500.
 *
 * A presented actor claim is authoritative when claim verification is configured: an invalid, expired,
 * wrong-audience, replayed or non-actor claim fails closed and never falls back to the cookie, API key, existing
 * context auth or `SessionResolver`.
 */
const sessionOf = (context: unknown) =>
    Effect.gen(function* () {
        const headers = requestHeadersOf(context)
        if (headers !== null) {
            const token = headers.get(CLAIM_HEADER)
            if (token !== null) {
                let key: ReturnType<typeof actorClaimKeyFromEnv>
                try {
                    key = actorClaimKeyFromEnv()
                } catch (cause) {
                    return yield* refuseActorClaim(
                        context,
                        headers,
                        actorClaimAudienceFromEnv(),
                        failureMessageOf(cause)
                    )
                }
                if (key !== undefined) {
                    const audience = actorClaimAudienceFromEnv()
                    const claim = yield* Effect.tryPromise({
                        try: () =>
                            verifyClaim(token, {
                                audience,
                                publicKey: key.publicKey,
                                replay: actorClaimReplayGuard,
                            }),
                        catch: () => null,
                    }).pipe(Effect.catchDefect(() => Effect.succeed(null)))
                    if (claim?.kind !== 'actor') {
                        return yield* refuseActorClaim(
                            context,
                            headers,
                            audience
                        )
                    }
                    return {
                        auth: assertAuthenticated(
                            new AuthUtils(sessionFromActorClaim(claim))
                        ),
                        lookupFailed: false,
                    }
                }
            }
        }
        const existing: unknown =
            context !== null && typeof context === 'object'
                ? Reflect.get(context, 'auth')
                : undefined
        if (isLoggedIn(existing)) {
            return { auth: existing, lookupFailed: false }
        }
        if (headers === null) return { auth: null, lookupFailed: false }
        const sessions = yield* SessionResolver
        const resolved = yield* sessions.resolve(headers).pipe(
            Effect.map((session) => ({ session, failed: false as const })),
            Effect.catch((failure) =>
                Effect.gen(function* () {
                    markRequestAuthDiagnosed(requestOfContext(context))
                    yield* Effect.logWarning(
                        formatAuthDiagnostic({
                            reason: 'session-lookup-failed',
                            request: authRequestDiagnostic(context, headers),
                            errorMessage: failureMessageOf(failure),
                        })
                    )
                    return { session: null, failed: true as const }
                })
            )
        )
        return {
            auth:
                resolved.session === null
                    ? null
                    : assertAuthenticated(new AuthUtils(resolved.session)),
            lookupFailed: resolved.failed,
        }
    })

/**
 * Make an authenticated session's organization authoritative for this request.
 *
 * A conflicting valid `x-organization-id` header is refused; a conflicting cookie is ignored. When the session
 * has no organization (legacy/rolling tokens), the request's header/cookie/default tenant is left untouched.
 */
function adoptSessionOrganization(
    context: unknown,
    auth: ORPCAuthContext
): 'ok' | 'conflict' {
    const organizationId = sessionOrganizationIdOf(auth)
    if (organizationId === null) return 'ok'
    const headers = requestHeadersOf(context)
    const explicit = headers === null ? null : explicitOrganizationIdOf(headers)
    if (explicit !== null && explicit !== organizationId) return 'conflict'
    setCurrentOrganizationId(organizationId)
    return 'ok'
}

/** The `Actor` a verified session stands for, with the same impersonation downgrade the boundary applies. */
const actorOfAuth = (auth: ORPCAuthContext<true>): Actor =>
    actorFromContext({ auth: { user: auth.user, session: auth.session } }) ??
    Actor.user(auth.user.id, auth.user.role ?? 'user', auth.session.id)

/**
 * Require a logged-in caller, and let validation be what grants the actor.
 *
 * Narrows `context.auth` to the authenticated face (non-null `user` and `session`) and provides `CurrentActor`. Without a
 * session it fails with `Unauthenticated` before the handler, or anything after this middleware, runs.
 */
export function requireAuth() {
    return effectMiddleware<
        SessionResolver,
        { readonly auth: ORPCAuthContext<true> }
    >(function* ({ context, next }) {
        const { auth, lookupFailed } = yield* sessionOf(context)
        if (auth === null) {
            if (!lookupFailed) {
                const headers = requestHeadersOf(context)
                const caller = callerSourceFromHeaders(headers)
                const reason: AuthDiagnosticReason =
                    caller === 'api-key'
                        ? 'invalid-api-key'
                        : caller === 'session-token' || caller === 'cookie'
                          ? 'invalid-session'
                          : 'anonymous'
                markRequestAuthDiagnosed(requestOfContext(context))
                yield* Effect.logDebug(
                    formatAuthDiagnostic({
                        reason,
                        request: authRequestDiagnostic(context, headers),
                    })
                )
            }
            return yield* new Unauthenticated({})
        }
        if (adoptSessionOrganization(context, auth) === 'conflict') {
            return yield* new Forbidden({
                reason: 'Organization does not match the authenticated session',
            })
        }
        return yield* next({ context: { auth } }).pipe(
            Effect.provideService(CurrentActor, actorOfAuth(auth))
        )
    })
}

/**
 * Mark a procedure as public (no authentication required). `context.auth` is still the caller's session when there is one
 * (`isLoggedIn` may be false), and the actor is provided only when there is one: public code that needs an actor is a
 * requirement nothing satisfies.
 */
export function publicAccess() {
    return effectMiddleware<
        SessionResolver,
        { readonly auth: ORPCAuthContext }
    >(function* ({ context, next }) {
        const { auth } = yield* sessionOf(context)
        if (auth === null) {
            return yield* next({ context: { auth: new AuthUtilsEmpty() } })
        }
        if (adoptSessionOrganization(context, auth) === 'conflict') {
            return yield* new Forbidden({
                reason: 'Organization does not match the authenticated session',
            })
        }
        return yield* next({ context: { auth } }).pipe(
            Effect.provideService(CurrentActor, actorOfAuth(auth))
        )
    })
}

/**
 * Require a SYSTEM ACTOR: a call that no person made (a webhook, a schedule), vouched for by a peer service with a signed
 * claim in `X-Deployer-System-Actor`. Use it instead of `requireAuth()` on a procedure only a peer service should call.
 * It narrows `context.systemActor` to the verified claim and provides the system `CurrentActor`.
 *
 * @param audience - the service name the claim must be addressed to (e.g. `"runtime"`)
 *
 * Failures: `Unauthenticated` (no claim, a bad signature, a wrong audience, an expired claim), `Forbidden` (the platform
 * secret is not configured, so no claim can be verified).
 */
export function requireSystemActor(audience: string) {
    return effectMiddleware<
        PurposeSecrets,
        {
            readonly systemActor: SystemActorClaim
        }
    >(function* ({ context, next }) {
        const headers = requestHeadersOf(context)
        const token = headers?.get(SYSTEM_ACTOR_HEADER) ?? null
        const request = requestOfContext(context)
        const diagnostic = (
            reason: SystemActorClaimRejectionReason,
            details?: SystemActorClaimRejectionDetails
        ) =>
            Effect.logWarning(
                formatAuthDiagnostic({
                    audience,
                    reason,
                    source: details?.source ?? null,
                    claimedAudience: details?.audience ?? null,
                    expiresAt: details?.expiresAt ?? null,
                    request: authRequestDiagnostic(context, headers),
                })
            )
        if (token === null || token.trim() === '') {
            markRequestAuthDiagnosed(request)
            yield* diagnostic('missing-token')
            return yield* new Unauthenticated({
                reason: 'System actor claim required',
            })
        }
        const secrets = yield* PurposeSecrets
        const accepted = yield* secrets.accepted('claim')
        const usable = accepted.filter(
            (secret) => typeof secret === 'string' && secret.trim() !== ''
        )
        if (usable.length === 0) {
            const result = verifySystemActorClaimWithReason(token, '', audience)
            markRequestAuthDiagnosed(request)
            yield* diagnostic(
                'no-secret',
                result.ok ? undefined : result.details
            )
            return yield* new Forbidden({
                reason: 'Platform secret is not configured',
            })
        }
        // A claim signed just before a rotation is still good: try every generation that is still accepted.
        let claim: SystemActorClaim | null = null
        let rejection: {
            readonly reason: SystemActorClaimRejectionReason
            readonly details?: SystemActorClaimRejectionDetails
        } | null = null
        for (const secret of usable) {
            const result = verifySystemActorClaimWithReason(
                token,
                secret,
                audience
            )
            if (result.ok) {
                claim = result.claim
                break
            }
            if (
                rejection === null ||
                (rejection.reason === 'no-secret' &&
                    result.reason !== 'no-secret')
            ) {
                rejection = {
                    reason: result.reason,
                    ...(result.details === undefined
                        ? {}
                        : { details: result.details }),
                }
            }
        }
        if (claim === null) {
            markRequestAuthDiagnosed(request)
            yield* diagnostic(
                rejection?.reason ?? 'bad-signature',
                rejection?.details
            )
            return yield* new Unauthenticated({
                reason: 'Invalid or expired system actor claim',
            })
        }
        return yield* next({ context: { systemActor: claim } }).pipe(
            Effect.provideService(CurrentActor, Actor.system(claim.source))
        )
    })
}

/**
 * Require specific platform role(s). Use it after `requireAuth()`: the role is read off the authenticated session. A caller
 * with none of the allowed roles fails with `Forbidden`.
 *
 * Interim: roles are data and the code should name permissions (`AUTHZ-024`); this stays until the routes that use it declare
 * a requirement instead.
 */
export function requirePlatformRole(allowedRoles: string[]) {
    return effectMiddleware<never>(function* ({ context, next }) {
        const auth: unknown = Reflect.get(context, 'auth')
        if (!isLoggedIn(auth)) return yield* new Unauthenticated({})
        const role = auth.user.role
        if (role === undefined || !allowedRoles.includes(role)) {
            return yield* new Forbidden({
                reason: `Insufficient permissions. Required role: ${allowedRoles.join(', ')}`,
            })
        }
        return yield* next()
    })
}
