import { Effect } from 'effect'

import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { signSystemActorClaim } from '../modules/auth/system-actor/system-actor'

/**
 * Which peer is asking project for its internal reads.
 *
 * Only the BFF reads project internal state; the label is fixed here so a caller
 * cannot invent another source by typo.
 */
export type ProjectInternalSource = 'svc-bff'

export type ProjectInternalTokenDeps = {
    /** The service asking. */
    readonly source: ProjectInternalSource
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
}

export type ProjectInternalTokenWithSecretDeps = {
    /** The platform secret, or `null` when it is not configured yet. */
    readonly secret: string | null
    /** The service asking. */
    readonly source: ProjectInternalSource
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
}

/**
 * Mint the claim that authenticates one call to project's internal procedures.
 *
 * Never cached: a claim lives about a minute and belongs to one call, so a stored
 * token is a replay waiting for the clock. A missing secret is an error, not an
 * empty answer.
 */
export function projectInternalToken(
    deps: ProjectInternalTokenDeps
): Effect.Effect<string, Error, PlatformSecret> {
    return Effect.gen(function* () {
        const platformSecret = yield* PlatformSecret
        const value = yield* platformSecret.get()
        return yield* projectInternalTokenWithSecret({
            ...deps,
            secret: value,
        })
    })
}

/** Mint the same claim from a secret already in hand. */
export function projectInternalTokenWithSecret(
    deps: ProjectInternalTokenWithSecretDeps
): Effect.Effect<string, Error> {
    return Effect.gen(function* () {
        const secret = deps.secret
        if (secret === null || secret === '') {
            return yield* Effect.fail(
                new Error(
                    'the platform secret is not configured, so project cannot be asked for internal reads'
                )
            )
        }
        return signSystemActorClaim(
            { source: deps.source, aud: 'project' },
            secret,
            deps.now?.()
        )
    })
}
