/**
 * The app's single production `QueryClient` factory.
 *
 * Defaults are the ones that used to be inlined in `components/providers.tsx`,
 * kept exact: queries are fresh for 10s, refetch on window focus, and retry
 * once — except never on a 401 (a 401 means "sign in", not "try again").
 * `gcTime` is deliberately not set here, so TanStack's own default applies.
 *
 * Watchdog option A: the session/outage watchdog (recovering latch, 401 →
 * clear + sign-in redirect, gateway failures → recovery page) stays in
 * `providers.tsx`, which builds its `QueryCache` — navigation and pathname
 * live there — and passes that cache into this factory. The library owns
 * construction and defaults; the provider owns navigation. There is now one
 * production `new QueryClient` (here); the `new QueryClient()` in
 * `stream-query.spec.ts` is a test-only stand-in, not a second client.
 */

import { QueryClient, type QueryCache } from '@tanstack/react-query'

import { isUnauthorized } from '../../errors/http-errors'

export { isUnauthorized }

export interface CreateQueryClientOptions {
    /** Cache built by the caller (providers passes its watchdog cache). */
    queryCache?: QueryCache
}

export function createQueryClient(
    options: CreateQueryClientOptions = {}
): QueryClient {
    return new QueryClient({
        queryCache: options.queryCache,
        defaultOptions: {
            queries: {
                staleTime: 10_000,
                refetchOnWindowFocus: true,
                retry: (failureCount, error) => {
                    if (isUnauthorized(error)) return false
                    return failureCount < 1
                },
            },
        },
    })
}
