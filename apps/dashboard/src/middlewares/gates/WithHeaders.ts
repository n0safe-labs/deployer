import { NextResponse, type NextRequest } from 'next/server'

import { isStaticOrApiPath, type Matcher } from '../utils/matcher/matcher'
import type {
    MiddlewareFactory,
    MiddlewareModule,
    NextHandler,
} from '../utils/stackMiddlewares/stackMiddlewares'

/**
 * Innermost gate: stamps the downstream request with `x-pathname` /
 * `x-search` so server components can read the original path (the archived
 * `x-middleware-*` rewrite plumbing must not leak through).
 *
 * - Redirect responses (3xx) and rewrite responses (`x-middleware-rewrite`)
 *   pass through with only an `x-pathname` response stamp.
 * - API and static paths pass through completely untouched — wrapping or
 *   buffering `/api/*` would endanger the SSE passthrough the BFF route
 *   handler owns (see `src/app/api/[...path]/route.ts`).
 * - Everything else gets a fresh `NextResponse.next()` carrying the
 *   downstream headers, copying the inner response's headers except the
 *   internal `x-middleware-*` ones, with `set-cookie` preserved verbatim.
 *
 * Registered with a page-only matcher; the handler re-checks
 * `isStaticOrApiPath` anyway so direct invocation is safe too. Raw headers
 * are never logged.
 */

/** Page-only matcher: every non-API, non-static path. */
export const PAGE_ONLY_MATCHER: Matcher = (pathname: string) =>
    !isStaticOrApiPath(pathname)

function pathnameOf(req: NextRequest): string {
    const nextUrl: URL | undefined = req.nextUrl
    if (nextUrl !== undefined && nextUrl !== null) return nextUrl.pathname
    return new URL(req.url).pathname
}

function searchOf(req: NextRequest): string {
    const nextUrl: URL | undefined = req.nextUrl
    if (nextUrl !== undefined && nextUrl !== null) return nextUrl.search
    return new URL(req.url).search
}

/**
 * The downstream request headers: a clone of the incoming headers plus
 * `x-pathname` and `x-search` (search includes its leading `?`, or `''`).
 */
export function downstreamRequestHeaders(req: NextRequest): Headers {
    const headers = new Headers(req.headers)
    headers.set('x-pathname', pathnameOf(req))
    headers.set('x-search', searchOf(req))
    return headers
}

const INTERNAL_HEADER = /^x-middleware-(request-|override-headers|next$)/i

function isRedirect(res: NextResponse): boolean {
    return res.status >= 300 && res.status < 400
}

/**
 * Build the outgoing response for a page request from the inner response:
 * redirects/rewrites are stamped and returned as-is, API/static responses
 * are returned untouched, anything else becomes a fresh
 * `NextResponse.next()` with downstream headers and copied response headers.
 */
export function buildHeaderResponse(
    req: NextRequest,
    res: NextResponse
): NextResponse {
    const pathname = pathnameOf(req)

    if (isRedirect(res) || res.headers.has('x-middleware-rewrite')) {
        res.headers.set('x-pathname', pathname)
        return res
    }

    if (isStaticOrApiPath(pathname)) return res

    const fresh = NextResponse.next({
        request: { headers: downstreamRequestHeaders(req) },
    })

    res.headers.forEach((value, key) => {
        if (INTERNAL_HEADER.test(key)) return
        // set-cookie is copied separately, verbatim, below.
        if (key.toLowerCase() === 'set-cookie') return
        fresh.headers.set(key, value)
    })

    const headersWithCookies = res.headers as Headers & {
        getSetCookie?: () => string[]
    }
    if (typeof headersWithCookies.getSetCookie === 'function') {
        for (const cookie of headersWithCookies.getSetCookie()) {
            fresh.headers.append('set-cookie', cookie)
        }
    } else {
        const setCookie = res.headers.get('set-cookie')
        if (setCookie !== null) fresh.headers.set('set-cookie', setCookie)
    }

    fresh.headers.set('x-pathname', pathname)
    return fresh
}

export const withHeaders: MiddlewareFactory =
    (next: NextHandler): NextHandler =>
    async (req, ctx) => {
        const res = await next(req, ctx)
        return buildHeaderResponse(req, res)
    }

const withHeadersModule: MiddlewareModule = {
    default: withHeaders,
    matcher: PAGE_ONLY_MATCHER,
    config: { name: 'headers' },
}

export default withHeadersModule
