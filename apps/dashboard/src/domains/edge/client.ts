import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import {
    edgeContract,
    type EdgeContract,
} from '@deployer/bff-contracts/modules/edge'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The edge-function client.
 *
 * `edgeContract` is exported by subpath, not by the package barrel yet (the
 * barrel entry is a handoff item in `docs/feature-wave/B10-edge-cdn-integration.md`),
 * so this screen reads its contract through the wildcard subpath the package
 * already supports for `billing` and `notifications`.
 *
 * The transport is deliberately the same as `lib/orpc/index.ts`: the app's own
 * `/api` origin, the session cookie, one procedure per request. This contract
 * has no streams, so the Observable plugin is not mounted.
 */
const link = new OpenAPILink(edgeContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const edgeClient: RouterContractClient<EdgeContract> =
    createORPCClient(link)

/** TanStack Query helpers: `edgeOrpc.list.queryOptions()`. */
export const edgeOrpc = createTanstackQueryUtils(edgeClient)
