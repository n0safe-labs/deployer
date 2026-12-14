import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import {
    savedViewsContract,
    type SavedViewsContract,
} from '@deployer/bff-contracts/modules/saved-views'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The saved-views / recents / favourites client (domain-owned), following
 * the billing/organizations precedent: the contract is read through the
 * package's wildcard subpath
 * (`@deployer/bff-contracts/modules/saved-views`) until the primary wires
 * the barrel + central router (see
 * `docs/feature-wave/D06-integration.md`), so no shared file needs an
 * edit for this domain to read its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the
 * app's own `/api` origin, the session cookie, one procedure per
 * request. No streams in this contract, so the Observable plugin is
 * not mounted.
 */
const link = new OpenAPILink(savedViewsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const savedViewsClient: RouterContractClient<SavedViewsContract> =
    createORPCClient(link)

/** TanStack Query helpers: `savedViewsOrpc.list.queryOptions({ input })`. */
export const savedViewsOrpc = createTanstackQueryUtils(savedViewsClient)
