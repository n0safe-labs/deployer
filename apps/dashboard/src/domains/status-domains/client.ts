import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { statusDomainsContract } from '@deployer/bff-contracts/modules/status-domains/status-domains'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * Domain-owned client for the status-domain contract, read through the
 * package's wildcard subpath until the primary wires the barrel + BFF module
 * registration. Transport matches `lib/orpc`: same `/api` origin, session
 * cookie, one procedure per request.
 */
const link = new OpenAPILink(statusDomainsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const statusDomainsClient: RouterContractClient<
    typeof statusDomainsContract
> = createORPCClient(link)

/** TanStack Query helpers: `statusDomainsOrpc.list.queryOptions({ input })`. */
export const statusDomainsOrpc = createTanstackQueryUtils(statusDomainsClient)
