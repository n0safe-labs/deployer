import { QueryClient } from '@tanstack/react-query'

/**
 * Request defaults for the whole console.
 *
 * ── WHY NOT ZERO STALENESS ──────────────────────────────────────────────────
 * The stock client refetched on every mount and on every window focus (three
 * retries, including 4xx), so moving between two pages fired the same requests
 * again and a revoked session produced three 401s before the redirect plugin
 * saw one. Fifteen seconds keeps a page transition cheap without making the
 * dashboard lie about data that changes on an operator action — those queries
 * invalidate explicitly.
 */
export const QUERY_STALE_TIME_MS = 15_000

/**
 * The HTTP status an error carries, when it has one.
 *
 * oRPC errors expose `status`; a plain `Error` (network failure, bug) does not.
 * Reading it structurally keeps this module free of the transport's types.
 */
export function httpStatusOf(error: unknown): number | undefined {
    if (
        error !== null &&
        typeof error === 'object' &&
        'status' in error &&
        typeof error.status === 'number'
    )
        return error.status
    return undefined
}

/**
 * One retry for a transient failure, none for a client error.
 *
 * A 4xx is a decision (not found, forbidden, validation), not a blip; retrying
 * it only multiplies the noise. TanStack passes `failureCount` starting at 0
 * for the first failure, so `< 1` means exactly one retry.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
    const status = httpStatusOf(error)
    if (status !== undefined && status >= 400 && status < 500) return false
    return failureCount < 1
}

/** The client the app mounts once. Exported so the defaults are testable without React. */
export function createQueryClient(): QueryClient {
    return new QueryClient({
        defaultOptions: {
            queries: {
                staleTime: QUERY_STALE_TIME_MS,
                retry: shouldRetry,
                // ── NEVER FETCH DURING SSR OF A CLIENT COMPONENT ───────────────
                // Client components are server-rendered too, and their `useQuery`
                // calls would fire from the server: the oRPC client then targets
                // the internal API origin without the caller's cookie (the request
                // scope is already closing), and every service answers 401. The
                // server's own reads belong to `page()`'s loader, which carries the
                // cookie; the client fetches after hydration, where the browser
                // sends it. A query that was hydrated is `success` anyway, so this
                // only cancels reads that would have been duplicates.
                enabled: typeof window !== 'undefined',
                refetchOnWindowFocus: true,
                refetchOnReconnect: true,
                // ── SUSPENSE IS PER QUERY, NOT A DEFAULT ───────────────────────
                // TanStack deliberately omits `suspense` from `defaultOptions`
                // (`OmitKeyof<…, 'suspense'>`), so a page that wants to await the
                // promise its server loader streamed opts in at the call site —
                // `useSuspenseQuery`, via the `use…Suspense` companion hook next to
                // the plain one. A global switch would also make every unguarded
                // component suspend, which is not what a query hook should decide.
            },
            mutations: {
                // A mutation is an operator's action: replaying it silently is worse than showing the error.
                retry: 0,
            },
        },
    })
}
