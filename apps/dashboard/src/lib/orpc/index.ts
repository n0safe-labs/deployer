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

/**
 * Was this failure "there is no such thing" rather than "the server could not answer"?
 *
 * oRPC carries the HTTP status on the error's `data` and a `code` on the error itself. A dead
 * link (a project someone deleted, an old bookmark) used to render the retryable "couldn't
 * read … check the API is reachable" box, which invites a retry that can never succeed.
 */
export function isNotFound(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    if (candidate.code === 'NOT_FOUND') return true
    if (candidate.status === 404) return true
    if (candidate.data?.status === 404) return true
    return candidate.data?.code === 'NOT_FOUND'
}
