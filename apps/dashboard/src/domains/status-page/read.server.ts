import { createORPCClient } from '@orpc/client'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { cache } from 'react'

import type { StatusPageView } from '@deployer/bff-contracts'
import type { RouterContractClient } from '@orpc/contract'

import { getBaseApiUrl } from '@/lib/api/api-url'
import { isNotFound } from '@/lib/errors/http-errors'
import { appContract, type AppContract } from '@/lib/orpc/app-contract'

/**
 * The public status page's server read.
 *
 * ── WHY THIS IS SERVER-SIDE ────────────────────────────────────────────────
 * `/status/<slug>` is a crawler- and monitor-facing page. A client component that
 * starts with a skeleton answers HTTP 200 for a slug that was never published, so a
 * monitor cannot tell a live page from a retired one. This reader runs during the
 * server render, so the route can call `notFound()` and answer a real 404.
 *
 * ── WHY IT DOES NOT USE THE BROWSER CLIENT ─────────────────────────────────
 * The browser client's origin is `/api` (the Next rewrite). There is no browser on
 * the server, so this link points at the API origin the app already uses for its
 * server-side proxy (`API_URL`). The contract is the same `bffContract`, and the
 * response shape is the same `StatusPageView`; only the transport origin differs.
 *
 * `cache: 'no-store'` keeps the page from freezing: freshness is the BFF's 5 s
 * cache, not Next's fetch cache.
 */

let client: RouterContractClient<AppContract> | null = null

function publicStatusClient(): RouterContractClient<AppContract> {
    if (client !== null) return client
    const origin = getBaseApiUrl().trim().replace(/\/+$/, '')
    if (origin === '') {
        throw new Error(
            'The public status page needs API_URL on the server to read the BFF.'
        )
    }
    const link = new OpenAPILink(appContract, {
        origin,
        fetch(url, init) {
            return fetch(url, { ...init, cache: 'no-store' })
        },
    })
    client = createORPCClient(link)
    return client
}

/**
 * The published page, or `null` when the BFF answers 404.
 *
 * `cache` dedupes the read between `generateMetadata` and the page body in one
 * request; two renders of the same address do not become two API calls.
 */
export const readPublicStatusPage = cache(
    async (slug: string): Promise<StatusPageView | null> => {
        try {
            return await publicStatusClient().statusPage.get({
                params: { slug },
            })
        } catch (error) {
            if (isNotFound(error)) return null
            throw error
        }
    }
)
