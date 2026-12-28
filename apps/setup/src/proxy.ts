import { NextResponse, type NextRequest } from 'next/server'

import { decideClaim, SETUP_CLAIM_HEADER } from '@/lib/server/claim/claim'
import { getClaimRuntime } from '@/lib/server/claim/claim-runtime'
import { absoluteOnOrigin } from '@/lib/server/origin/origin'

/**
 * The one-time operator claim, at the edge of the app (SETUP-003). The decisions are pure and
 * live in `lib/server/claim/claim.ts`; this file only maps them onto Next's request and response.
 *
 *   `/?claim=<token>`   exchanged ONCE for the HttpOnly cookie `deployer_setup_claim`, then a 302
 *                       to the same URL without the token (absolute, on the browser's own origin)
 *   guarded paths       `/setup/trigger`, `/setup/probe*`, `/setup/mesh*`,
 *                       `/setup/post-setup/hints/dismiss` need the cookie or the header
 *   everything else     passes through unchanged
 *
 * Runs on the Node.js runtime (the only one a Next 16 proxy has), so `node:crypto` is available
 * for the constant-time comparison. It runs before the Route Handlers, so a refused call never
 * reaches the orchestrator.
 */
export function proxy(request: NextRequest): NextResponse {
    const claim = getClaimRuntime()
    const { pathname, searchParams, protocol } = request.nextUrl

    const decision = decideClaim(
        {
            pathname,
            searchParams,
            headerClaim: request.headers.get(SETUP_CLAIM_HEADER),
            cookieHeader: request.headers.get('cookie'),
            // Behind Traefik the app itself sees http; the browser's scheme is in the forwarded header.
            secure:
                request.headers.get('x-forwarded-proto') === 'https' ||
                protocol === 'https:',
        },
        {
            token: claim.token,
            state: claim.state,
            expiresAt: claim.expiresAt,
            now: Date.now(),
        }
    )

    switch (decision.action) {
        case 'pass':
            return NextResponse.next()
        case 'refuse':
            console.warn(
                `[setup] claim refused reason=${decision.reason} status=${decision.status} path=${pathname}`
            )
            return NextResponse.json(
                { message: decision.message },
                { status: decision.status }
            )
        case 'exchange': {
            console.info(`[setup] claim exchanged path=${pathname} status=302`)
            // An ABSOLUTE Location, on the origin the browser used. A relative one throws
            // `Invalid URL` (Next's proxy layer re-parses the header as a URL), and one built from
            // `request.url` would send the browser to the container's own address instead of the
            // host it typed. The public origin comes from the forwarded headers.
            const response = NextResponse.redirect(
                absoluteOnOrigin(
                    decision.redirectTo,
                    request.headers,
                    request.nextUrl.origin
                ),
                302
            )
            response.cookies.set({
                name: decision.cookie.name,
                value: decision.cookie.value,
                httpOnly: true,
                sameSite: 'strict',
                secure: decision.cookie.secure,
                path: '/',
                maxAge: decision.cookie.maxAgeSeconds,
            })
            return response
        }
    }
}

export const config = {
    // Static assets never carry a claim and never need one.
    matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt).*)'],
}
