import { Effect } from 'effect'

import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { signSystemActorClaim } from '../modules/auth/system-actor/system-actor'

/**
 * Which peer is asking identity to use its internal contract.
 *
 * The label is fixed here so a caller cannot invent one by typo. It is audit
 * metadata only: identity verifies the signed claim's signature/audience and
 * never trusts the source for a decision.
 */
export type IdentityInternalSource = 'svc-fleet' | 'svc-bff'

export type IdentityInternalTokenDeps = {
    /** The service asking. */
    readonly source: IdentityInternalSource
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
}

export type IdentityInternalTokenWithSecretDeps = {
    /** The platform secret, or `null` when it is not configured yet. */
    readonly secret: string | null
    /**
     * The service asking. Kept as `string` here because the pure signer is also used by
     * the role-catalogue refresher, whose audit label (`role-catalogue-refresher`) is not
     * one of the typed `IdentityInternalSource` callers.
     */
    readonly source: string
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
    /** Override the fail-closed error message when the platform secret is missing. */
    readonly missingSecretMessage?: string
}

/**
 * Mint the claim that authenticates one call to identity's internal procedures.
 *
 * A DISTINCT audience (`identity`, never `health`): a claim captured on one hop
 * must not replay against another service. Never cached: a claim lives about a
 * minute and belongs to one call. A missing secret is an error, not an empty
 * answer — the caller must fail visibly instead of reporting an invalid
 * credential it never checked.
 */
export function identityInternalToken(
    deps: IdentityInternalTokenDeps
): Effect.Effect<string, Error, PlatformSecret> {
    return Effect.gen(function* () {
        const platformSecret = yield* PlatformSecret
        const value = yield* platformSecret.get()
        return yield* identityInternalTokenWithSecret({
            ...deps,
            secret: value,
        })
    })
}

/** Mint the same claim from a secret already in hand. */
export function identityInternalTokenWithSecret(
    deps: IdentityInternalTokenWithSecretDeps
): Effect.Effect<string, Error> {
    return Effect.gen(function* () {
        const secret = deps.secret
        if (secret === null || secret === '') {
            return yield* Effect.fail(
                new Error(
                    deps.missingSecretMessage ??
                        'the platform secret is not configured, so identity cannot verify a credential'
                )
            )
        }
        return signSystemActorClaim(
            { source: deps.source, aud: 'identity' },
            secret,
            deps.now?.()
        )
    })
}
