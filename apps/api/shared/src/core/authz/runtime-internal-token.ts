import { Effect } from 'effect'

import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { signSystemActorClaim } from '../modules/auth/system-actor/system-actor'

/**
 * Which peer is asking runtime for its internal reads.
 *
 * Only the BFF reads runtime internal state; the label is fixed here so a caller
 * cannot invent another source by typo.
 */
export type RuntimeInternalSource = 'svc-bff'

export type RuntimeInternalTokenDeps = {
    /** The service asking. */
    readonly source: RuntimeInternalSource
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
}

export type RuntimeInternalTokenWithSecretDeps = {
    /** The platform secret, or `null` when it is not configured yet. */
    readonly secret: string | null
    /** The service asking. */
    readonly source: RuntimeInternalSource
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
}

/**
 * Mint the claim that authenticates one call to runtime's internal procedures.
 *
 * Never cached: a claim lives about a minute and belongs to one call, so a stored
 * token is a replay waiting for the clock. A missing secret is an error, not an
 * empty answer.
 */
export function runtimeInternalToken(
    deps: RuntimeInternalTokenDeps
): Effect.Effect<string, Error, PlatformSecret> {
    return Effect.gen(function* () {
        const platformSecret = yield* PlatformSecret
        const value = yield* platformSecret.get()
        return yield* runtimeInternalTokenWithSecret({
            ...deps,
            secret: value,
        })
    })
}

/** Mint the same claim from a secret already in hand. */
export function runtimeInternalTokenWithSecret(
    deps: RuntimeInternalTokenWithSecretDeps
): Effect.Effect<string, Error> {
    return Effect.gen(function* () {
        const secret = deps.secret
        if (secret === null || secret === '') {
            return yield* Effect.fail(
                new Error(
                    'the platform secret is not configured, so runtime cannot be asked for internal reads'
                )
            )
        }
        return signSystemActorClaim(
            { source: deps.source, aud: 'runtime' },
            secret,
            deps.now?.()
        )
    })
}
