import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { bffActivityContract } from '@deployer/bff-contracts/modules/activity'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/** The activity contract's type, derived locally (the module exports no alias). */
type ActivityContract = typeof bffActivityContract

/**
 * The project-activity / watches client (domain-owned), following the
 * saved-views/search precedent: the contract is read through the package's
 * wildcard subpath (`@deployer/bff-contracts/modules/activity`) until the
 * primary wires the barrel + central router (see
 * `docs/feature-wave/D05-integration.md` §(c)), so this domain needs no
 * shared-file edit to read its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's
 * own `/api` origin, the session cookie, one procedure per request. No
 * streams in this contract, so the Observable plugin is not mounted. There
 * is deliberately no `record` procedure here: the feed's writer door is
 * tier-to-tier only and must never reach a browser.
 */
const link = new OpenAPILink(bffActivityContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const activityClient: RouterContractClient<ActivityContract> =
    createORPCClient(link)

/** TanStack Query helpers: `activityOrpc.list.queryOptions({ input })`. */
export const activityOrpc = createTanstackQueryUtils(activityClient)
