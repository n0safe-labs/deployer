import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { searchContract } from '@deployer/bff-contracts/modules/search'

/** The search contract's type, derived locally (the module exports no alias). */
type SearchContract = typeof searchContract

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The global-search client (domain-owned), following the billing/organizations
 * precedent: the contract is read through the package's wildcard subpath
 * (`@deployer/bff-contracts/modules/search`) until the primary wires the
 * barrel + central router (see `docs/feature-wave/D06-integration.md`), so
 * this screen needs no shared-file edit to read its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's
 * own `/api` origin, the session cookie, one procedure per request. The
 * search procedure is a plain read, so the Observable plugin is not mounted.
 */
const link = new OpenAPILink(searchContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const searchClient: RouterContractClient<SearchContract> =
    createORPCClient(link)

/** TanStack Query helpers: `searchOrpc.get.queryOptions({ input })`. */
export const searchOrpc = createTanstackQueryUtils(searchClient)
