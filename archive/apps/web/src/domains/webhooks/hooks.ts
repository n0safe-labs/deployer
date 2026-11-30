'use client'

import { useQuery } from '@tanstack/react-query'

import { githubAppEndpoints } from '@/domains/github-apps/endpoints'

/**
 * The API's own reachability probe for the inbound GitHub webhook (`WEB-085`).
 *
 * `publicUrl` is what GitHub must be able to reach; `reachable` is measured by
 * calling it from the API, not inferred from configuration.
 */
export function useWebhookEndpoint() {
    return useQuery(githubAppEndpoints.selfCheck.queryOptions({ input: {} }))
}
