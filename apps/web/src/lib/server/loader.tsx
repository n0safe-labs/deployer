import 'server-only'

import {
    HydrationBoundary,
    QueryClient,
    dehydrate,
} from '@tanstack/react-query'
import { connection } from 'next/server'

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
 * ── MANY READS, AND READS THE SERVER MAY CACHE ─────────────────────────────
 * One loader can prefetch everything the first paint needs: pass the options to
 * `prefetchAll(queryClient, [...])` (lib/server/query.ts), which removes a failed
 * read from the cache — so the client retries it — and warns with its key. A read
 * that does NOT depend on the caller can be cached across requests and then
 * hydrated per request; see `hydrateCached` / `hydratePrivateCached` in
 * `lib/server/cache.ts`. Never cache a session-, permission- or node-scoped read
 * without the private variant.
 *
 * ── CACHE CONTROL ─────────────────────────────────────────────────────────
 * Two layers, and they are not interchangeable:
 *
 *   - `cache` here is the CLIENT's staleness: how long the hydrated data is
 *     considered fresh before a background refetch.
 *   - server caching is OPT-IN, not configured here. This app runs with
 *     `cacheComponents: true`, so every page is dynamic by default and the loader
 *     runs per request — and Next REJECTS an `export const dynamic`/`revalidate`
 *     segment config under that flag. To cache a read, wrap THAT read in
 *     `'use cache'` with `cacheLife`/`cacheTag`; never wrap a loader that reads the
 *     caller's session, because that is how one operator sees another's data.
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
    /**
     * Do not await the loader: start its reads, serialize their PENDING promises,
     * and let the client's suspense hooks await them.
     *
     * The page then has a shell that renders immediately, and each client boundary
     * shows its fallback until the server's promise resolves — one streamed
     * payload, no second request, no blocking route. The view must read with a
     * suspense hook (`useSuspenseQuery` or `suspense: true`), otherwise it renders
     * its own `isPending` state instead of suspending.
     */
    readonly stream?: boolean
}

/**
 * Wrap a page component so its loader runs on the server and its cache is
 * hydrated into the client.
 *
 * In `stream` mode the loader is STARTED, not awaited. `dehydrate` then serializes
 * the pending queries' promises into the RSC stream; the browser's suspense hooks
 * resolve them without issuing a request. Blocking mode awaits first, which is the
 * right choice when the page cannot render anything useful without the data.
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
            // ── WHY `connection()` ────────────────────────────────────────────
            // `cacheComponents` prerenders every route that does not read a
            // dynamic input, and prerendering rejects `Date.now()`/`crypto` in the
            // tree (clocks in a relative time, ids in a client component). A loader
            // exists precisely because this page's data belongs to the request, so
            // say so instead of letting Next try to prerender it and fail.
            await connection()
            const running = options.loader({ queryClient, props })
            if (options.stream === true) {
                // Started, deliberately not awaited: the pending query's promise is
                // what the client suspends on. `prefetch` already removes a failed
                // read and warns, so a streamed failure degrades to a client fetch.
                void Promise.resolve(running).catch((error: unknown) => {
                    console.warn(
                        '[web] streamed server loader failed; the client will fetch',
                        error instanceof Error ? error.message : error
                    )
                })
            } else {
                await running
            }
        }

        return (
            <HydrationBoundary
                state={dehydrate(
                    queryClient,
                    options.stream === true
                        ? {
                              // The default predicate dehydrates only `success`;
                              // including pending is what ships the promise.
                              shouldDehydrateQuery: (query) =>
                                  query.state.status !== 'error',
                          }
                        : undefined
                )}
            >
                <Component {...props} />
            </HydrationBoundary>
        )
    }

    LoadedPage.displayName = `withLoader(${Component.displayName ?? 'Page'})`
    return LoadedPage
}
