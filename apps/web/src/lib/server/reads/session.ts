import 'server-only'

import { cookies } from 'next/headers'

/**
 * The request's cookie header, for a cached read that must re-present the
 * caller's credential.
 *
 * A `'use cache'` function cannot call `cookies()`: on a cache hit it runs outside
 * a request scope, and Next throws. So the page reads the header HERE (outside the
 * cache) and passes it in; the read presents it through the oRPC context, which is
 * how the cookie plugin knows not to reach for `next/headers` itself.
 *
 * The consequence is honest: the cache key includes the credential, so an entry is
 * per-session. That is the narrowest sharing a caller-scoped read can have — and
 * it is still a shared-cache entry with a `cacheLife`, so a session's repeat reads
 * within that window are served without going back to the API.
 */
export async function cookieHeader(): Promise<string> {
    return (await cookies()).toString()
}
