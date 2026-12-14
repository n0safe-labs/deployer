'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { bffEnvironmentsMatrixContract } from '@deployer/bff-contracts/modules/environments-matrix'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/** The environments-matrix contract's type, derived locally. */
type EnvironmentsMatrixContract = typeof bffEnvironmentsMatrixContract

/**
 * The environment override matrix client (domain-owned), following the
 * search precedent: the contract is read through the package's wildcard
 * subpath (`@deployer/bff-contracts/modules/environments-matrix`) until
 * the primary wires the barrel + central router (see
 * `docs/feature-wave/E03-C-matrix-notes.md`), so this screen needs no
 * shared-file edit to read its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the
 * app's own `/api` origin, the session cookie, one procedure per request.
 * A write body may carry a new secret value; it goes only to the BFF and
 * the project service over this authenticated link, never to a log.
 */
const link = new OpenAPILink(bffEnvironmentsMatrixContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const environmentsMatrixClient: RouterContractClient<EnvironmentsMatrixContract> =
    createORPCClient(link)

/** TanStack Query helpers: `environmentsMatrixOrpc.get.queryOptions({ input })`. */
export const environmentsMatrixOrpc = createTanstackQueryUtils(
    environmentsMatrixClient
)
