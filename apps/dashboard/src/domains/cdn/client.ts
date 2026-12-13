import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import {
    cdnContract,
    type CdnContract,
} from '@deployer/bff-contracts/modules/cdn'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The CDN client.
 *
 * `cdnContract` is exported by subpath, not by the package barrel yet (the
 * barrel entry is a handoff item in `docs/feature-wave/B10-edge-cdn-integration.md`).
 * The transport is the app's own `/api` origin with the session cookie, the
 * same as `lib/orpc/index.ts`.
 */
const link = new OpenAPILink(cdnContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const cdnClient: RouterContractClient<CdnContract> =
    createORPCClient(link)

/** TanStack Query helpers: `cdnOrpc.list.queryOptions()`. */
export const cdnOrpc = createTanstackQueryUtils(cdnClient)
