import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import {
    organizationsContract,
    type OrganizationsContract,
} from '@deployer/bff-contracts/modules/organizations'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The Organizations (tenancy) client.
 *
 * The screen-shaped `bffContract` composition is owned by the shared contract package and is
 * edited outside this workstream, so the organizations screen reads its own contract through the
 * package's wildcard subpath. The transport is deliberately the same as `lib/orpc/index.ts`: the
 * app's own `/api` origin, the session cookie, one procedure per request. There are no streams in
 * this contract, so the Observable plugin is not mounted.
 */
const link = new OpenAPILink(organizationsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const organizationsClient: RouterContractClient<OrganizationsContract> =
    createORPCClient(link)

/** TanStack Query helpers: `organizations.context.queryOptions()`. */
export const organizations = createTanstackQueryUtils(organizationsClient)
