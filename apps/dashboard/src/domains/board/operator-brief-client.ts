import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { briefContract } from '@deployer/bff-contracts/modules/brief'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/** The brief contract's type, derived locally (the module exports no alias). */
type BriefContract = typeof briefContract

/**
 * The operator-brief client (domain-owned), following the
 * activity/saved-views precedent: the contract is read through the package's
 * wildcard subpath (`@deployer/bff-contracts/modules/brief`) until the
 * primary wires the barrel + central router (see
 * `docs/feature-wave/E05-integration.md`), so this domain needs no
 * shared-file edit to read its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's
 * own `/api` origin, the session cookie, one procedure per request. No
 * streams in this contract, so the Observable plugin is not mounted.
 */
const link = new OpenAPILink(briefContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const operatorBriefClient: RouterContractClient<BriefContract> =
    createORPCClient(link)

/** TanStack Query helpers: `operatorBriefOrpc.get.queryOptions({ input })`. */
export const operatorBriefOrpc = createTanstackQueryUtils(operatorBriefClient)
