import 'server-only'

import {
    HydrationBoundary,
    QueryClient,
    dehydrate,
} from '@tanstack/react-query'
import { cookies } from 'next/headers'
import { connection } from 'next/server'
import { Suspense, type ComponentType, type ReactNode } from 'react'

import { hasSessionCookie } from '@/lib/auth/cookie-session'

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
     * What the page area shows while its dynamic read is being set up. A Suspense
     * boundary is REQUIRED by `cacheComponents` around `connection()`/`cookies()`,
     * so `page()` provides one; pass the page's own skeleton to fill it.
     */
    readonly fallback?: ReactNode
}

/**
 * Attach the request's cookie header to every query the loader starts.
 *
 * ── WHY EVERY QUERY, AND WHY HERE ───────────────────────────────────────────
 * A streamed loader's fetches outlive the render, and `cookies()` is only
 * guaranteed inside the request scope: when a fetch finally ran, the oRPC cookie
 * plugin could not read it, sent nothing, and every service answered 401
 * UNAUTHORIZED. The header is read ONCE here (inside the scope), then merged into
 * each query's `context`, which the plugin already prefers over `next/headers`.
 *
 * The patch is on this per-page QueryClient instance only; nothing global changes,
 * and a client component's own queries keep using the live cookie.
 */
function attachRequestCookie(
    queryClient: QueryClient,
    cookie: string
): void {
    // The one cast: TanStack's option objects are generic over their data, and
    // `context` is the only field this touches. The object is created per call, so
    // mutating it cannot leak into another query.
    const withCookie = (options: object): void => {
        const target = options as { context?: Record<string, unknown> }
        target.context = { ...(target.context ?? {}), cookie }
    }

    const query = queryClient.query.bind(queryClient)
    const infiniteQuery = queryClient.infiniteQuery.bind(queryClient)

    queryClient.query = ((options: Parameters<QueryClient['query']>[0]) => {
        withCookie(options)
        return query(options)
    }) as QueryClient['query']
    queryClient.infiniteQuery = ((
        options: Parameters<QueryClient['infiniteQuery']>[0]
    ) => {
        withCookie(options)
        return infiniteQuery(options)
    }) as QueryClient['infiniteQuery']
}

/**
 * Wrap a page component so its loader runs on the server and its cache is
 * hydrated into the client.
 *
 * The loader is STARTED, never awaited: `dehydrate` serializes the pending
 * queries' promises into the RSC stream, and the browser resolves them without
 * issuing a request. There is no blocking mode — a page that awaited its data
 * would hold the whole document (header, nav, frame) for the slowest read, and
 * under `cacheComponents` it would need `export const instant = false`, which this
 * app does not use.
 */
export function page<Props extends object>(
    options: PageOptions<Props>,
    Component: ComponentType<Props>
): ComponentType<Props> {
    async function Inner(props: Props) {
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
            // Inside the request scope, so the header is available for every
            // query this loader starts — including ones that resolve after the
            // render returns. Always attach, empty included: an anonymous request
            // must send no cookie AND must not make the plugin reach for
            // `next/headers` after the render has finished.
            // A cookie jar is not a session: theme, nuqs and devtools cookies are
            // always present, so the emptiness check below has to look for the
            // SESSION cookie specifically.
            const signedIn = await hasSessionCookie()
            const cookie = (await cookies()).toString()
            attachRequestCookie(queryClient, cookie)
            // ── NO SESSION, NO READS ────────────────────────────────────────
            // Every read behind this loader requires the caller's cookie. Without
            // one the request is a redirect (or an RSC prefetch ahead of it) and
            // the only thing the loader could produce is a 401 per query. The
            // client will fetch once there is a session.
            if (!signedIn) {
                return <Component {...props} />
            }

            // Started, deliberately not awaited: the pending query's promise is
            // what the client resolves. `prefetch` already removes a failed read and
            // warns, so a streamed failure degrades to a client fetch.
            const running = options.loader({ queryClient, props })
            void Promise.resolve(running).catch((error: unknown) => {
                console.warn(
                    '[web] server loader failed; the client will fetch',
                    error instanceof Error ? error.message : error
                )
            })

            // ── LET THE FETCHES LEAVE THE NEST ──────────────────────────────
            // Starting a query schedules its queryFn on a later tick. If the page
            // returned first, those fetches would run after the request scope had
            // closed — `cookies()` throws there, so the oRPC cookie plugin sent no
            // credential and every service answered 401 UNAUTHORIZED. One
            // macrotask is enough for the requests to be issued while the scope is
            // still open; the responses stream afterwards.
            await new Promise((resolve) => {
                setTimeout(resolve, 0)
            })
        }

        return (
            <HydrationBoundary
                state={dehydrate(queryClient, {
                    // The default predicate dehydrates only `success`; including
                    // pending is what ships the promise.
                    shouldDehydrateQuery: (query) =>
                        query.state.status !== 'error',
                })}
            >
                <Component {...props} />
            </HydrationBoundary>
        )
    }

    // The boundary is what makes `connection()`/`cookies()` legal under
    // `cacheComponents`: dynamic access must sit under a Suspense boundary, and
    // without one Next logs "encountered uncached data during prerendering".
    function LoadedPage(props: Props) {
        return (
            <Suspense fallback={options.fallback ?? null}>
                <Inner {...props} />
            </Suspense>
        )
    }

    LoadedPage.displayName = `withLoader(${Component.displayName ?? 'Page'})`
    return LoadedPage
}
