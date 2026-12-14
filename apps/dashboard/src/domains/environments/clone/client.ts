import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { environmentsCloneContract } from '@deployer/bff-contracts/modules/environments-clone'

/** The clone contract's type, derived locally (the module exports no alias). */
type EnvironmentsCloneContract = typeof environmentsCloneContract

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The environment-clone client (domain-owned), following the search
 * precedent: the contract is read through the package's wildcard subpath
 * (`@deployer/bff-contracts/modules/environments-clone`) until the primary
 * wires the barrel + central router (see
 * `docs/feature-wave/E03-B-clone-notes.md`), so this screen needs no
 * shared-file edit to read its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's
 * own `/api` origin, the session cookie, one procedure per request.
 */
const link = new OpenAPILink(environmentsCloneContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const environmentCloneClient: RouterContractClient<EnvironmentsCloneContract> =
    createORPCClient(link)

/** TanStack Query helpers: `environmentCloneOrpc.cloneManifest…`. */
export const environmentCloneOrpc = createTanstackQueryUtils(
    environmentCloneClient
)
