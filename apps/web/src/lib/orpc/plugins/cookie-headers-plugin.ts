import { StandardLinkOptions, StandardLinkPlugin } from '@orpc/client/standard'

import { AppLogger } from '@n0safe-labs/logger'

const cookieLogger = new AppLogger('web').scope('CookieHeadersPlugin')

/**
 * Cookie and Headers Plugin for ORPC Client
 *
 * This plugin handles cookie and header management for both client-side and server-side requests:
 *
 * Server-side (SSR):
 * - Automatically imports and includes Next.js cookies in requests
 * - Merges context cookies with server cookies
 * - Sets Content-Type to application/json
 *
 * Client-side (Browser):
 * - Merges context headers with request headers
 * - Cookies are automatically handled by browser
 *
 * @template TContext - The base context type (must include cookie and headers)
 */
export class CookieHeadersPlugin<
    TContext extends {
        cookie?: string | string[]
        headers?: Record<string, string | string[] | undefined>
    },
> implements StandardLinkPlugin<TContext> {
    /** Unique plugin name — oRPC v2 requires it for ordering identification. */
    public readonly name = 'cookie-headers'

    init(link: StandardLinkOptions<TContext>): StandardLinkOptions<TContext> {
        const transportInterceptors = link.transportInterceptors ?? []

        return {
            ...link,
            transportInterceptors: [
                ...transportInterceptors,
                async (options) => {
                    // Merge context headers into request headers
                    options.request.headers = {
                        ...options.request.headers,
                        ...options.context.headers,
                    }

                    const headers = options.request.headers

                    // Server-side specific handling
                    if (typeof window === 'undefined') {
                        // ── AN EXPLICIT COOKIE WINS ──────────────────────────────
                        // A `'use cache'` function cannot await `next/headers`: it
                        // runs outside a request scope on a cache hit, so reading
                        // `cookies()` there throws. A cached read therefore takes
                        // the cookie as an argument and passes it through the
                        // context; only a caller that has no cookie in hand falls
                        // back to the request API.
                        const explicit = Array.isArray(options.context.cookie)
                            ? options.context.cookie.filter(Boolean).join('; ')
                            : options.context.cookie
                        // An explicit value wins even when it is EMPTY: the caller
                        // already read the request's cookies (page.tsx does), and an
                        // anonymous request means "send none", not "go ask
                        // next/headers again" — that call throws once a streamed
                        // fetch has outlived the render.
                        if (explicit !== undefined) {
                            headers.cookie =
                                explicit.length > 0 ? explicit : undefined
                        } else {
                            try {
                                // Import Next.js headers and get cookies
                                const nh = await import('next/headers')
                                headers.cookie = (await nh.cookies()).toString()
                            } catch {
                                cookieLogger.log.warn(
                                    'next/headers could not be imported. Are you running in a non-Next.js environment?'
                                )

                                // Fallback: merge context cookies with existing cookies
                                const existing = Array.isArray(headers.cookie)
                                    ? headers.cookie.filter(Boolean)
                                    : headers.cookie
                                      ? [headers.cookie]
                                      : []

                                const ctx = Array.isArray(
                                    options.context.cookie
                                )
                                    ? options.context.cookie.filter(Boolean)
                                    : options.context.cookie
                                      ? [options.context.cookie]
                                      : []

                                const merged = [...existing, ...ctx]
                                headers.cookie =
                                    merged.length > 0 ? merged : undefined
                            }
                        }

                        // Set Content-Type for server-side requests
                        headers['Content-Type'] = 'application/json'
                    }

                    return options.next(options)
                },
            ],
        }
    }
}
