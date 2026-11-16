import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * Anything `queryOptions()` returns: it always carries its key, which is all this
 * helper needs. The full option object is handed to TanStack unchanged, so a
 * hook's `select`, `enabled` and `initialPageParam` travel with it.
 */
interface Prefetchable {
    readonly queryKey: QueryKey
}

/**
 * Prefetch one query for hydration, and make failure safe in BOTH directions.
 *
 * ── WHY A FAILED SERVER READ MUST NOT STAY IN THE CACHE ────────────────────
 * A `query()` that throws still leaves an ENTRY behind: status `error`, with the
 * error attached. Dehydrating that state hydrates it into the browser, so the
 * client renders the error immediately and never asks the API itself. A transient
 * server-side failure then looks permanent.
 *
 * So a failed prefetch is REMOVED, not swallowed: no cache entry means the client
 * treats the query as never fetched, runs it on mount, and the page's own error
 * boundary handles a failure that is real. The server-side failure is still
 * visible — logged as a warning with its query key — but it is not the operator's
 * verdict.
 */
export async function prefetch<Options extends Prefetchable>(
    queryClient: QueryClient,
    options: Options
): Promise<boolean> {
    try {
        await queryClient.query(options)
        return true
    } catch (error) {
        queryClient.removeQueries({ queryKey: options.queryKey, exact: true })
        console.warn(
            `[web] server prefetch failed; the client will retry: ${JSON.stringify(options.queryKey)}`,
            error instanceof Error ? error.message : error
        )
        return false
    }
}

/**
 * Prefetch everything the first paint needs. One failing read does not cancel the
 * others, and each failure is removed + warned independently.
 */
export async function prefetchAll(
    queryClient: QueryClient,
    reads: readonly Prefetchable[]
): Promise<readonly boolean[]> {
    return Promise.all(reads.map((read) => prefetch(queryClient, read)))
}

/**
 * Prefetch an INFINITE query — the first page, under the infinite key.
 *
 * `query()` would cache a single result under the same key and hydrate an
 * infinite query with the wrong shape (no `pages`, no `pageParams`), so the view
 * would render one page as if it were the whole list. Use this for anything the
 * view reads with `useInfiniteQuery`.
 */
export async function prefetchInfinite<Options extends Prefetchable>(
    queryClient: QueryClient,
    options: Options
): Promise<boolean> {
    try {
        // The infinite options carry `initialPageParam`/`getNextPageParam`, which
        // `Prefetchable` deliberately does not name; the value is the hook's own
        // option object, untouched.
        await queryClient.infiniteQuery(
            // The helper is the single place TanStack's option variance is
            // absorbed: callers pass the exact `infiniteOptions` object.
            options as unknown as Parameters<QueryClient['infiniteQuery']>[0]
        )
        return true
    } catch (error) {
        queryClient.removeQueries({ queryKey: options.queryKey, exact: true })
        console.warn(
            `[web] server infinite prefetch failed; the client will retry: ${JSON.stringify(options.queryKey)}`,
            error instanceof Error ? error.message : error
        )
        return false
    }
}

/**
 * Prefetch a read whose VALUE the loader needs to build the next read.
 *
 * Same failure contract as `prefetch`: a failure removes the entry and warns, and
 * the caller gets `undefined` — so a chained read simply does not run, and the
 * client fetches both on mount. `T` is the caller's, because the option object
 * itself is generic over the endpoint's data.
 */
export async function prefetchAndGet<T>(
    queryClient: QueryClient,
    options: Prefetchable
): Promise<T | undefined> {
    try {
        return await queryClient.query(options)
    } catch (error) {
        queryClient.removeQueries({ queryKey: options.queryKey, exact: true })
        console.warn(
            `[web] server prefetch failed; the client will retry: ${JSON.stringify(options.queryKey)}`,
            error instanceof Error ? error.message : error
        )
        return undefined
    }
}
