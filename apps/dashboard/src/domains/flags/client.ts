'use client'

import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import {
    flagsContract,
    type FlagsContract,
} from '@deployer/bff-contracts/modules/flags'

import { browserApiOrigin } from '@/lib/api/api-url'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The feature-flag client.
 *
 * `flagsContract` is exported by subpath, not by the package barrel yet (the
 * barrel entry is an integration item in `docs/feature-wave/B10-flags-integration.md`),
 * so the screen reads the wildcard subpath the package already supports for
 * `billing`, `alerts` and `organizations`.
 *
 * The transport is the same as `lib/orpc`: this app's `/api` origin, the session
 * cookie, one procedure per request. The contract has no streams, so the
 * Observable plugin is not mounted.
 */
const link = new OpenAPILink(flagsContract, {
    origin: browserApiOrigin(),
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const flagsClient: RouterContractClient<FlagsContract> =
    createORPCClient(link)

/** TanStack Query helpers: `flagsOrpc.list.queryOptions()`. */
export const flagsOrpc = createTanstackQueryUtils(flagsClient)
