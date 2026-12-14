import { NextResponse, type NextRequest } from 'next/server'

import { getBaseApiUrl } from '@/lib/api/api-url'

import { isAtOrUnder, isStaticOrApiPath } from '../utils/matcher/matcher'
import { redirectSameOrigin } from '../utils/redirects/redirects'
import type {
    MiddlewareFactory,
    MiddlewareModule,
    NextHandler,
} from '../utils/stackMiddlewares/stackMiddlewares'

/**
 * Env gate: when the server API base URL (`API_URL`, read via
 * `getBaseApiUrl()` from `@/lib/api-url` — no hand-rolled env parsing here)
 * is missing or unparseable, protected pages cannot work, so send them to
 * `/unavailable` instead of rendering a broken console.
 *
 * Exempt (valid-or-not): `/unavailable` itself (loop guard), `/health`
 * (the always-200 liveness probe), and every API/static path. Public pages
 * (`/signin`, `/status/*`, …) are NOT exempt — they need the API too, so an
 * invalid env sends them to `/unavailable` as well.
 */

export interface EnvGateInput {
    apiBaseUrl: string
    pathname: string
}

/** A usable API base is a non-empty absolute http(s) URL. */
export function isValidApiBaseUrl(apiBaseUrl: string): boolean {
    const trimmed = apiBaseUrl.trim()
    if (trimmed === '') return false
    try {
        const url = new URL(trimmed)
        return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
        return false
    }
}

function isEnvExemptPath(pathname: string): boolean {
    if (pathname === '/unavailable' || pathname === '/health') return true
    if (isAtOrUnder(pathname, '/api')) return true
    return isStaticOrApiPath(pathname)
}

/** Pure env decision: `'allow'` through, or `'unavailable'` redirect. */
export function decideEnvGate(input: EnvGateInput): 'allow' | 'unavailable' {
    if (isEnvExemptPath(input.pathname)) return 'allow'
    return isValidApiBaseUrl(input.apiBaseUrl) ? 'allow' : 'unavailable'
}

export interface WithEnvOptions {
    /** Injectable for tests; defaults to `getBaseApiUrl` from `@/lib/api-url`. */
    getApiBaseUrl?: () => string
}

export function createWithEnv(options: WithEnvOptions = {}): MiddlewareFactory {
    const getApiBaseUrl = options.getApiBaseUrl ?? getBaseApiUrl
    return (next: NextHandler): NextHandler =>
        async (req: NextRequest, ctx?: unknown) => {
            const pathname = req.nextUrl.pathname
            const decision = decideEnvGate({
                apiBaseUrl: getApiBaseUrl(),
                pathname,
            })
            if (decision === 'allow' || pathname === '/unavailable') {
                return next(req, ctx)
            }
            return NextResponse.redirect(
                redirectSameOrigin(req, '/unavailable')
            )
        }
}

const withEnvModule: MiddlewareModule = {
    default: createWithEnv(),
    config: { name: 'env' },
}

export default withEnvModule
