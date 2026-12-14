import { authzCatalogueContract } from '@deployer/identity-contracts/modules/authz-catalogue/index'

import { signSystemActorClaim } from '../modules/auth/system-actor/system-actor'

import type { FetchCatalogue } from './remote-permission-store'
import type { ServiceClientShape } from '../../server/service-client/service-client'

export type IdentityCatalogueFetcherDeps = {
    /** The service client: only the call that reaches a sibling AS THE SYSTEM is needed. */
    readonly clients: Pick<ServiceClientShape, 'systemActorClientFor'>
    /** The platform secret the claim is signed with, or `null` when it is not configured yet. */
    readonly secret: () => Promise<string | null>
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
    return async () => {
        const secret = await deps.secret()
        if (secret === null || secret === '') {
            throw new Error(
                'the platform secret is not configured, so identity cannot be asked for the role catalogue'
            )
        }
        const token = signSystemActorClaim(
            { source: deps.source, aud: 'identity' },
            secret,
            deps.now?.()
        )
        const client = deps.clients.systemActorClientFor(
            'identity',
            authzCatalogueContract,
            token
        )
        return client.snapshot({})
    }
}
