import { Effect } from 'effect'

import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { signSystemActorClaim } from '../modules/auth/system-actor/system-actor'

/**
 * Who is asking health for its probe rows.
 *
 * Two processes read the store through the internal contract, and the claim says
 * which one: identity's analytics and the BFF's screens. The label is fixed here
 * so a consumer cannot invent a third one by typo.
 */
export type HealthInternalSource = 'svc-bff' | 'svc-identity'

export type HealthInternalTokenDeps = {
    /** The service asking. */
    readonly source: HealthInternalSource
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
}

export type HealthInternalTokenWithSecretDeps = {
    /** The platform secret, or `null` when it is not configured yet. */
    readonly secret: string | null
    /** The service asking. */
    readonly source: HealthInternalSource
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
}

/**
 * Mint the claim that authenticates one call to health's internal procedures.
 *
 * Never cached: a claim lives about a minute and belongs to one call, so a stored
 * token is a replay waiting for the clock. A missing secret is an error, not an
 * empty answer — the consumer must fail visibly instead of reporting no probes.
 */
export function healthInternalToken(
    deps: HealthInternalTokenDeps
): Effect.Effect<string, Error, PlatformSecret> {
    return Effect.gen(function* () {
        const platformSecret = yield* PlatformSecret
        const value = yield* platformSecret.get()
        return yield* healthInternalTokenWithSecret({
            ...deps,
            secret: value,
        })
    })
}

/** Mint the same claim from a secret already in hand. */
export function healthInternalTokenWithSecret(
    deps: HealthInternalTokenWithSecretDeps
): Effect.Effect<string, Error> {
    return Effect.gen(function* () {
        const secret = deps.secret
        if (secret === null || secret === '') {
            return yield* Effect.fail(
                new Error(
                    'the platform secret is not configured, so health cannot be asked for probe history'
                )
            )
        }
        return signSystemActorClaim(
            { source: deps.source, aud: 'health' },
            secret,
            deps.now?.()
        )
    })
}
