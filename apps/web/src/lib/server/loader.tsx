import 'server-only'

import {
    HydrationBoundary,
    QueryClient,
    dehydrate,
} from '@tanstack/react-query'

import type { ComponentType } from 'react'

/**
 * The server-side loader for a page.
 *
 * ── WHY A PAGE GETS A LOADER AT ALL ─────────────────────────────────────────
 * A client page that fetches on mount shows a skeleton first, even though the
 * server already had everything it needed to render. The loader moves that work
 * to the request: it fills a per-request `QueryClient`, and the wrapper hands the
 * dehydrated cache to the client through `HydrationBoundary`, so the first paint
 * already has data and the client's own hooks read it from cache instead of
 * refetching.
 *
 * ── WHY THE KEYS MUST MATCH ────────────────────────────────────────────────
 * The client reads by query key. Prefetching with a DIFFERENT input (or a hand
 * written key) is a silent miss: the page hydrates, the client ignores it, and
 * the request happens twice. Always prefetch with the same
 * `endpoint.queryOptions({ input })` the hook uses.
 *
 * ── CACHE CONTROL ─────────────────────────────────────────────────────────
 * Two layers, and they are not interchangeable:
 *
 *   - `cache` here is the CLIENT's staleness: how long the hydrated data is
 *     considered fresh before a background refetch.
 *   - the HTTP response is controlled by the route itself, because Next reads
 *     `export const revalidate` from the page FILE, not from a wrapper. Declare it
 *     next to the page: `export const revalidate = 15`, or `dynamic = 'force-dynamic'`
 *     for authenticated, per-user data.
 *
 * An authenticated page is always `force-dynamic`: caching a response whose body
 * depends on the caller's cookie is how one operator sees another's data.
 */
export interface LoaderCachePolicy {
    /** Client staleness for the prefetched queries, in ms. Default 0 (always refetch in the background). */
    readonly staleTime?: number
    /** How long an unused cache entry is kept, in ms. */
    readonly gcTime?: number
    /** Documented HTTP revalidation, mirroring the page's `export const revalidate`. */
    readonly revalidate?: number
}

export interface LoaderContext<Props extends object = object> {
    readonly queryClient: QueryClient
    /** The page's unwrapped props, so a loader can key off validated route params. */
    readonly props: Props
}

export type ServerLoader<Props extends object = object> = (
    context: LoaderContext<Props>
) => Promise<void> | void

export interface PageOptions<Props extends object = object> {
    /** Fill `queryClient` with the same query options the client hooks use. */
    readonly loader?: ServerLoader<Props>
    readonly cache?: LoaderCachePolicy
}

/**
 * Wrap a page component so its loader runs on the server and its cache is
 * hydrated into the client.
 */
export function page<Props extends object>(
    options: PageOptions<Props>,
    Component: ComponentType<Props>
): ComponentType<Props> {
    async function LoadedPage(props: Props) {
        const queryClient = new QueryClient({
            defaultOptions: {
                queries: {
                    staleTime: options.cache?.staleTime ?? 0,
                    ...(options.cache?.gcTime === undefined
                        ? {}
                        : { gcTime: options.cache.gcTime }),
                },
            },
        })

        if (options.loader !== undefined) {
            await options.loader({ queryClient, props })
        }

        return (
            <HydrationBoundary state={dehydrate(queryClient)}>
                <Component {...props} />
            </HydrationBoundary>
        )
    }

    LoadedPage.displayName = `withLoader(${Component.displayName ?? 'Page'})`
    return LoadedPage
}
