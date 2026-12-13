import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import {
    billingContract,
    type BillingContract,
} from '@deployer/bff-contracts/modules/billing'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The Billing client.
 *
 * `billingContract` is exported by subpath, not by the package barrel yet (the
 * barrel entry is a handoff item in `docs/feature-wave/B08-integration.md`), so
 * this screen reads its contract through the wildcard subpath the package
 * already supports for `organizations` and `alerts`.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's own
 * `/api` origin, the session cookie, one procedure per request. This contract
 * has no streams, so the Observable plugin is not mounted.
 */
const link = new OpenAPILink(billingContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const billingClient: RouterContractClient<BillingContract> =
    createORPCClient(link)

/** TanStack Query helpers: `billing.accounts.get.queryOptions()`. */
export const billing = createTanstackQueryUtils(billingClient)
