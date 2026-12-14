'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { maintenanceContract } from '@deployer/bff-contracts/modules/attention'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/** The maintenance contract's type, derived locally (the module exports an alias, kept explicit). */
type MaintenanceContract = typeof maintenanceContract

/**
 * The maintenance-windows client (domain-owned), following the activity
 * precedent: the contract is read through the package's wildcard subpath
 * (`@deployer/bff-contracts/modules/attention`) until the primary wires it
 * into the central router, so this domain needs no shared-file edit. The
 * transport is the app's own `/api` origin with the session cookie.
 */
const link = new OpenAPILink(maintenanceContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const maintenanceClient: RouterContractClient<MaintenanceContract> =
    createORPCClient(link)

/** TanStack Query helpers: `maintenanceOrpc.overview.queryOptions({ input })`. */
export const maintenanceOrpc = createTanstackQueryUtils(maintenanceClient)
