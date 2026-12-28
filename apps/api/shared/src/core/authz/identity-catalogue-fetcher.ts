import { Effect } from 'effect'

import { authzCatalogueContract } from '@deployer/identity-contracts'

import { identityInternalTokenWithSecret } from './identity-internal-token'

import type { FetchCatalogue } from './remote-permission-store'
import type { ServiceClientRegistry } from '../../server/service-client/service-client'

export type IdentityCatalogueFetcherDeps = {
    /** The service client: only the call that reaches a sibling AS THE SYSTEM is needed. */
    readonly clients: Pick<ServiceClientRegistry, 'systemActorEffectFor'>
    /** The platform secret the claim is signed with, read fresh on every call; `null` when not configured yet. */
    readonly secret: () => Effect.Effect<string | null>
    /** Who is asking, recorded on the claim (`svc-runtime`, `svc-fleet`, …). */
    readonly source: string
    /** Injectable clock, so a spec can pin the claim's expiry. */
    readonly now?: () => Date
}

/**
 * Builds the `FetchCatalogue` a non-identity service hands to `RemotePermissionStore`.
 *
 * Every call signs a fresh claim addressed to `identity`: a claim lives about a minute and belongs to one call, so a cached
 * one would be replayed after it expired. A missing platform secret is an error, never a silent empty answer: the refresher
 * then keeps its previous snapshot instead of installing nothing.
 */
export function identityCatalogueFetcher(
    deps: IdentityCatalogueFetcherDeps
): FetchCatalogue {
    return () =>
        Effect.gen(function* () {
            const secret = yield* Effect.suspend(() => deps.secret())
            const token = yield* identityInternalTokenWithSecret({
                secret,
                source: deps.source,
                missingSecretMessage:
                    'the platform secret is not configured, so identity cannot be asked for the role catalogue',
                ...(deps.now === undefined ? {} : { now: deps.now }),
            })
            return yield* deps.clients
                .systemActorEffectFor('identity', authzCatalogueContract, token)
                .snapshot({})
        })
}
