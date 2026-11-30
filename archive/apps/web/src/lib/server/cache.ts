import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * Hydrate a read that the SERVER may cache.
 *
 * ── THE TWO HALVES, AND WHY THEY ARE SEPARATE ──────────────────────────────
 * `'use cache'` lives on a standalone `async` function: the directive is static, a
 * wrapper cannot inject it, and the function cannot receive a `QueryClient`
 * (not serializable) or read cookies/headers. So the cached read and the
 * hydration are different things:
 *
 *   async function rolesCatalogue() {        // in the page's module
 *       'use cache'
 *       cacheLife('hours')
 *       cacheTag('roles')
 *       return roleEndpoints.list.call({ query: {} })
 *   }
 *
 *   loader: async ({ queryClient }) => {
 *       const options = roleEndpoints.list.queryOptions({ query: {} })
 *       await hydrateCached(queryClient, options.queryKey, rolesCatalogue)
 *   }
 *
 * The data is reused across requests by Next's cache, while the `QueryClient`
 * (and therefore the dehydrated payload the browser receives) is per request —
 * which is what makes hydration correct for a cached read.
 *
 * ── WHAT MUST NOT BE CACHED ────────────────────────────────────────────────
 * Anything that depends on the caller: session, permissions, a node scope, an
 * operator's own deployments. `'use cache'` cannot read cookies, so caching one of
 * those either throws at build time or hands one operator another's data. Prefetch
 * those WITHOUT a cached function; the loader already runs per request.
 *
 * A failed read is swallowed here on purpose: the page's own error boundary owns
 * the message, and a prefetch must never fail the render.
 */
export async function hydrateCached<T>(
    queryClient: QueryClient,
    queryKey: QueryKey,
    read: () => Promise<T>
): Promise<void> {
    const data = await read().catch((error: unknown) => {
        console.warn(
            `[web] cached server read failed; the client will retry: ${JSON.stringify(queryKey)}`,
            error instanceof Error ? error.message : error
        )
        return undefined
    })
    if (data !== undefined) {
        queryClient.setQueryData(queryKey, data)
        return
    }
    // No entry at all, so the client runs the query on mount and its own error
    // boundary owns a second failure. An errored entry would hydrate the error.
    queryClient.removeQueries({ queryKey, exact: true })
}

/**
 * Hydrate a read that is scoped to THIS request.
 *
 * Every server read in this app goes through the oRPC cookie link, which awaits
 * `next/headers` `cookies()`. A shared `'use cache'` function cannot touch a
 * request API, so caching one of those reads fails at build time. Next's
 * `'use cache: private'` is the per-request cache: it MAY read cookies, its entry
 * lives only for this render, and `cacheLife` bounds it the same way.
 *
 *   async function projectById(id: string) {
 *       'use cache: private'
 *       cacheLife('minutes')
 *       cacheTag(`project:${id}`)
 *       return projectEndpoints.findById.call({ params: { id } })
 *   }
 *
 * It buys nothing on a read a loader issues once — its value is that several
 * components in the SAME render share one call, and that a long `cacheLife` keeps
 * the entry usable across navigations that re-render the same subtree. It cannot
 * leak between operators, because it is never shared between requests.
 */
export async function hydratePrivateCached<T>(
    queryClient: QueryClient,
    queryKey: QueryKey,
    read: () => Promise<T>
): Promise<void> {
    await hydrateCached(queryClient, queryKey, read)
}
