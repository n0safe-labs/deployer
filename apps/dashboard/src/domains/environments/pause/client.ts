import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { environmentsPauseContract } from '@deployer/bff-contracts/modules/environments-pause'

/** The pause contract's type, derived locally (the module exports no alias). */
type EnvironmentsPauseContract = typeof environmentsPauseContract

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The environment pause/resume client (domain-owned), following the search
 * precedent: the contract is read through the package's wildcard subpath
 * (`@deployer/bff-contracts/modules/environments-pause`) until the primary
 * wires the barrel + central router (see
 * `docs/feature-wave/E03-A-pause-notes.md`), so this panel needs no
 * shared-file edit to call its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's
 * own `/api` origin, the session cookie, one procedure per request.
 */
const link = new OpenAPILink(environmentsPauseContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const environmentsPauseClient: RouterContractClient<EnvironmentsPauseContract> =
    createORPCClient(link)

/** TanStack Query helpers: `environmentsPauseOrpc.pause.queryOptions({ input })`. */
export const environmentsPauseOrpc = createTanstackQueryUtils(
    environmentsPauseClient
)
