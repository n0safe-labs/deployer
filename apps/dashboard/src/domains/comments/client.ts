import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { bffCommentsContract } from '@deployer/bff-contracts/modules/comments'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/** The comments contract's type, derived locally (the module exports no alias). */
type CommentsContract = typeof bffCommentsContract

/**
 * The resource-comments client (domain-owned), following the
 * saved-views/search precedent: the contract is read through the package's
 * wildcard subpath (`@deployer/bff-contracts/modules/comments`) until the
 * primary wires the barrel + central router (see
 * `docs/feature-wave/D05-integration.md` §(c)), so this domain needs no
 * shared-file edit to read its own contract.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's
 * own `/api` origin, the session cookie, one procedure per request. No
 * streams in this contract, so the Observable plugin is not mounted.
 */
const link = new OpenAPILink(bffCommentsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const commentsClient: RouterContractClient<CommentsContract> =
    createORPCClient(link)

/** TanStack Query helpers: `commentsOrpc.list.queryOptions({ input })`. */
export const commentsOrpc = createTanstackQueryUtils(commentsClient)
