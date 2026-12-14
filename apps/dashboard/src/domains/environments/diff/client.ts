import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { environmentsDiffContract } from '@deployer/bff-contracts/modules/environments-diff'

/** The diff contract's type, derived locally (the module exports no alias). */
type EnvironmentsDiffContract = typeof environmentsDiffContract

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The environment-diff client (domain-owned), following the search
 * precedent: the contract is read through the package's wildcard subpath
 * (`@deployer/bff-contracts/modules/environments-diff`) until the primary
 * wires the barrel + central router (see
 * `docs/feature-wave/E03-B-clone-notes.md`), so this screen needs no
 * shared-file edit to read its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's
 * own `/api` origin, the session cookie, one procedure per request.
 */
const link = new OpenAPILink(environmentsDiffContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const environmentDiffClient: RouterContractClient<EnvironmentsDiffContract> =
    createORPCClient(link)

/** TanStack Query helpers: `environmentDiffOrpc.diff…`. */
export const environmentDiffOrpc = createTanstackQueryUtils(
    environmentDiffClient
)
