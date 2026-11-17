import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * The cookie header of the request that started a server loader.
 *
 * ── WHY NOT `cookies()` AT FETCH TIME ───────────────────────────────────────
 * A streamed page starts its reads and returns; their fetches continue while the
 * response streams. The request scope is not guaranteed to still be open when a
 * fetch actually runs, so `cookies()` can throw — the plugin logged
 * "next/headers could not be imported", sent no cookie, and every service answered
 * 401. Reading the header ONCE, synchronously in the page, and carrying it in an
 * async-local store keeps the credential attached for the whole loader.
 *
 * `AsyncLocalStorage` is what makes it survive the awaits inside the loader and
 * the queries it starts; a plain module variable would leak between requests.
 */
export const requestCookieStore = new AsyncLocalStorage<string>()

/** The cookie header for the current loader, if any. */
export function currentRequestCookie(): string | undefined {
    return requestCookieStore.getStore()
}
