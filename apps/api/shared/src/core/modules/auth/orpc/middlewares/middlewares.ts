import { fromNodeHeaders } from 'better-auth/node'
import { Effect, Option } from 'effect'
import z from 'zod/v4'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    actorFromClaim,
    claimPublicKeyFromSecret,
    memoryClaimReplayGuard,
    verifyClaim,
    type ActorClaim,
    type Claim,
} from '@deployer/auth/server/actor-claim'
import { CLAIM_HEADER } from '@deployer/auth/server/claim-header'
import { actorFromContext } from '@deployer/effect-orpc'
import {
    effectMiddleware,
    Forbidden,
    Unauthenticated,
} from '@deployer/nest-effect'

import { SYSTEM_ACTOR_HEADER, verifySystemActorClaim } from '../../system-actor'
import { AuthUtils, AuthUtilsEmpty } from '../auth-utils/auth-utils'
import { PlatformSecret } from '../secrets'
import { SessionResolver } from '../session-resolver/session-resolver'
import { assertAuthenticated, type ORPCAuthContext } from '../types/types'

import type { UserSession } from '../auth-utils/auth-utils'

/**
 * The auth middlewares, written as Effects (`effectMiddleware`, over `@orpc/effect`'s `middlewareGen`).
 *
 * Each one declares what it needs as a service (`SessionResolver`, `PlatformSecret`), and that need is carried
 * into the procedure's requirements: a service whose module does not provide it fails to compile instead of failing at the
 * first request. A refusal is a typed domain error (`Unauthenticated`, `Forbidden`) mapped to its status by kind.
 *
 * `requireAuth()` and `requireSystemActor()` are also what GRANT the actor: they provide `CurrentActor` to everything after
 * them, so code that needs one cannot be reached without having been validated here.
 */

const headerRecord = z.record(
    z.string(),
    z.union([z.string(), z.array(z.string()), z.undefined()])
)

/** The request's headers as web standard `Headers`, whichever shape the transport handed over. */
function headersOf(context: unknown): Headers | null {
    if (context === null || typeof context !== 'object') return null
    // The context carries the request headers directly (`headers`), and older hosts
    // nested them under `request`. Reading only the latter made every oRPC call
    // anonymous — including the dev master token, which is resolved from these headers.
    const request: unknown = Reflect.get(context, 'request')
    const headers: unknown =
        request !== null && typeof request === 'object'
            ? Reflect.get(request, 'headers')
            : Reflect.get(context, 'headers')
    if (headers instanceof Headers) return headers
    const parsed = headerRecord.safeParse(headers)
    return parsed.success ? fromNodeHeaders(parsed.data) : null
}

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
 * The service audience an actor claim must be addressed to: `SERVICE_NAME` or `OTEL_SERVICE_NAME` with the compose
 * `svc-` prefix stripped, matching the audience the BFF signs per fan-out leg (`AUTH-057`). An unset or blank value
 * resolves to null so verification fails closed instead of accepting a claim for the wrong peer.
 */
export function serviceAudienceFromEnv(
    env: Readonly<Record<string, string | undefined>> = process.env
): string | null {
    const serviceName = env.SERVICE_NAME?.trim()
    const raw =
        serviceName !== undefined && serviceName !== ''
            ? serviceName
            : env.OTEL_SERVICE_NAME?.trim()
    if (raw === undefined || raw === '') return null
    const stripped = raw.toLowerCase().startsWith('svc-') ? raw.slice(4) : raw
    const normalized = stripped.toLowerCase()
    return normalized.length > 0 ? normalized : null
}

/** Single-use replay protection for every verified actor claim in this process (`AUTH-057`). */
const actorClaimReplayGuard = memoryClaimReplayGuard()

/**
 * The synthetic session a verified actor claim stands for. No `SessionResolver` call happens on this path: the BFF
 * already resolved the session and signed the facts the services need, including the API-key ceiling and enrolled MFA
 * factors (`AUTH-056`, `AUTH-064`).
 */
export function sessionFromActorClaim(claim: ActorClaim): UserSession {
    const actor = actorFromClaim(claim)
    return {
        user: {
            id: actor.id,
            role: actor.role,
            name: actor.id,
            email: '',
            emailVerified: false,
            ...(actor.credential === undefined
                ? {}
                : { credential: actor.credential }),
            ...(actor.mfa === undefined ? {} : { mfa: actor.mfa }),
        },
        session: {
            id: claim.sid,
            userId: claim.sub,
            expiresAt: new Date(claim.exp * 1000),
            ...(claim.authTime === undefined
                ? {}
                : { authTime: claim.authTime }),
            ...(claim.stepUpAt === undefined
                ? {}
                : { stepUpAt: claim.stepUpAt }),
        },
    } as unknown as UserSession
}

/**
 * Verify an `x-actor-claim` header fail-closed against the platform secret ring (current first, earlier generations
 * still accepted) with the `ACTOR_CLAIM_SECRET` environment value as a fallback only when the ring has no secret.
 * Invalid, expired, wrong-audience or replayed claims are 401; missing verifier configuration is 403. Never returns
 * null for a present header, so callers never fall back to the cookie or an existing session.
 */
function verifyActorClaimHeader(
    token: string
): Effect.Effect<Claim, Unauthenticated | Forbidden> {
    return Effect.gen(function* () {
        const audience = serviceAudienceFromEnv()
        if (audience === null) {
            return yield* new Forbidden({
                reason: 'Cannot verify actor claim: service audience is not configured',
            })
        }
        const secretService = yield* Effect.serviceOption(PlatformSecret)
        let secrets: string[] = []
        if (Option.isSome(secretService)) {
            const accepted = yield* secretService.value
                .accepted()
                .pipe(Effect.catch(() => Effect.succeed([])))
            secrets = accepted.filter(
                (value): value is string =>
                    typeof value === 'string' && value.trim().length > 0
            )
        }
        if (secrets.length === 0) {
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- deployment fallback, not a build input
            const fallback = process.env.ACTOR_CLAIM_SECRET
            if (typeof fallback === 'string' && fallback.trim().length > 0) {
                secrets = [fallback]
            }
        }
        if (secrets.length === 0) {
            return yield* new Forbidden({
                reason: 'Cannot verify actor claim: platform secret is not configured',
            })
        }
        const uniqueSecrets = [...new Set(secrets)]
        const claim = yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                for (const secret of uniqueSecrets) {
                    const publicKey = claimPublicKeyFromSecret(secret)
                    const verified = await verifyClaim(token, {
                        audience,
                        publicKey,
                        replay: actorClaimReplayGuard,
                    })
                    if (verified !== null) return verified
                }
                return null
            },
            catch: () => null,
        }).pipe(Effect.catch(() => Effect.succeed(null)))
        if (claim === null) {
            return yield* new Unauthenticated({
                reason: 'Invalid or expired actor claim',
            })
        }
        return claim
    })
}

/**
 * Who is calling, resolved ONCE per request.
 *
 * An `x-actor-claim` header is checked before anything else: a valid actor claim reconstructs the session without
 * calling `SessionResolver`; an invalid/replayed/wrong-audience one fails closed and never falls back to a cookie,
 * an API key or an existing `context.auth`. A service-kind claim is refused on user authentication with a typed 401
 * (services reach system-actor procedures through `requireSystemActor` instead). Without the header the pre-cutover
 * cookie/API-key session resolution is unchanged (`AUTH-060` transitional path).
 */
const sessionOf = (context: unknown) =>
    Effect.gen(function* () {
        const headers = headersOf(context)
        const claimToken = headers?.get(CLAIM_HEADER) ?? null
        if (claimToken !== null) {
            const claim = yield* verifyActorClaimHeader(claimToken)
            if (claim.kind !== 'actor') {
                return yield* new Unauthenticated({
                    reason: 'Service actor claims cannot authenticate a user session',
                })
            }
            return assertAuthenticated(
                new AuthUtils(sessionFromActorClaim(claim))
            )
        }
        const existing: unknown =
            context !== null && typeof context === 'object'
                ? Reflect.get(context, 'auth')
                : undefined
        if (isLoggedIn(existing)) return existing
        if (headers === null) return null
        const sessions = yield* SessionResolver
        const session = yield* sessions.resolve(headers).pipe(
            Effect.catch((failure) => {
                if (failure._tag === 'SessionIpRefused') {
                    return Effect.fail(
                        new Forbidden({
                            reason: `${failure.code}: ${failure.reason}`,
                        })
                    )
                }
                if (failure._tag === 'SessionServiceAccountRefused') {
                    return Effect.fail(
                        new Forbidden({
                            reason: `${failure.code}: ${failure.reason}`,
                        })
                    )
                }
                return Effect.logWarning(
                    `session lookup failed, treating the caller as anonymous: ${String(failure.cause)}`
                ).pipe(Effect.as(null))
            })
        )
        return session === null
            ? null
            : assertAuthenticated(new AuthUtils(session))
    })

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
        const auth = yield* sessionOf(context)
        if (auth === null) return yield* new Unauthenticated({})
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
        const auth = yield* sessionOf(context)
        if (auth === null) {
            return yield* next({ context: { auth: new AuthUtilsEmpty() } })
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
        PlatformSecret,
        {
            readonly systemActor: NonNullable<
                ReturnType<typeof verifySystemActorClaim>
            >
        }
    >(function* ({ context, next }) {
        const token = headersOf(context)?.get(SYSTEM_ACTOR_HEADER) ?? null
        if (token === null || token === '') {
            return yield* new Unauthenticated({
                reason: 'System actor claim required',
            })
        }
        const secrets = yield* PlatformSecret
        const accepted = yield* secrets.accepted()
        if (accepted.length === 0) {
            return yield* new Forbidden({
                reason: 'Platform secret is not configured',
            })
        }
        // A claim signed just before a rotation is still good: try every generation that is still accepted.
        let claim: ReturnType<typeof verifySystemActorClaim> = null
        for (const secret of accepted) {
            claim = verifySystemActorClaim(token, secret, audience)
            if (claim !== null) break
        }
        if (claim === null) {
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
