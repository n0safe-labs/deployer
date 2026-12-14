import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'

import { ObservableLinkPlugin } from '@deployer/orpc-utils/utils/observable/link-plugin'

import { browserApiOrigin } from '@/lib/api/api-url'

import { appContract, type AppContract } from './app-contract'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The dashboard's one API client.
 *
 * It calls the app's own origin under `/api` with the session cookie; `next.config.ts`
 * rewrites that path to the API (`API_URL`: the private network in compose). The
 * contracts are the same `@deployer/*-contracts` the BFF serves, so a route that
 * exists on the server and not here is a compile error, not a 404.
 *
 * No batching, deliberately: the API handles one procedure per request.
 */

const origin = browserApiOrigin()

const link = new OpenAPILink(appContract, {
    origin,
    // Reconciles the contract's Observable outputs with the SSE transport, so a stream
    // procedure arrives as an Observable a page can subscribe to (no polling).
    plugins: [new ObservableLinkPlugin(appContract)],
    fetch(url, init) {
        return fetch(url, { ...init, credentials: 'include' })
    },
})

export const orpcClient: RouterContractClient<AppContract> =
    createORPCClient(link)

/** TanStack Query helpers: `orpc.deployment.list.queryOptions({ input })`. */
export const orpc = createTanstackQueryUtils(orpcClient)

export { appContract }
export type { AppContract }

export { isNotFound } from '../errors/http-errors'
