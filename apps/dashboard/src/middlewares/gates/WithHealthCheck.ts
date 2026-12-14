import { NextResponse, type NextRequest } from 'next/server'

import { getBaseApiUrl } from '@/lib/api/api-url'

import { isPublicPath } from '../utils/matcher/matcher'
import { redirectSameOrigin } from '../utils/redirects/redirects'
import type {
    MiddlewareFactory,
    MiddlewareModule,
    NextHandler,
} from '../utils/stackMiddlewares/stackMiddlewares'

/**
 * Health gate — and its cost, stated plainly: every PROTECTED page request
 * pays one upstream `GET ${API_URL}/health/status` fetch before it may
 * proceed, bounded at 2s (`AbortSignal.timeout(2000)`), so the worst case
 * stays inside a 3s budget. Public/API/static paths never probe.
 *
 * Fail-open on purpose: any throw, timeout, non-2xx or malformed body is an
 * `{ kind: 'error' }` probe and the request proceeds. The ONLY redirect is a
 * well-formed probe answering `state: 'unreachable'` — a degraded or healthy
 * platform still serves pages (the API's own routes will surface their own
 * errors), and a transient probe failure must not bounce the whole console
 * to `/unavailable`.
 */

export type HealthProbeResult =
    { kind: 'ok'; state: string } | { kind: 'error' }

export type HealthProbeFn = () => Promise<HealthProbeResult>

export interface HealthGateInput {
    pathname: string
    /** `null` means "not probed" (public path) — always allows. */
    probe: HealthProbeResult | null
}

/** Pure health decision: `'allow'` through, or `'unavailable'` redirect. */
export function decideHealthGate(
    input: HealthGateInput
): 'allow' | 'unavailable' {
    if (isPublicPath(input.pathname)) return 'allow'
    if (input.probe?.kind === 'ok' && input.probe.state === 'unreachable') {
        return 'unavailable'
    }
    return 'allow'
}

/** Default probe: platform health, 2s, no-store; everything odd is an error. */
export async function probePlatformHealth(): Promise<HealthProbeResult> {
    const base = getBaseApiUrl().trim().replace(/\/+$/, '')
    if (base === '') return { kind: 'error' }
    try {
        const response = await fetch(`${base}/health/status`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(2_000),
        })
        if (!response.ok) return { kind: 'error' }
        const body: unknown = await response.json()
        if (
            typeof body === 'object' &&
            body !== null &&
            'status' in body &&
            typeof (body as { status: unknown }).status === 'string' &&
            (body as { status: string }).status !== ''
        ) {
            return { kind: 'ok', state: (body as { status: string }).status }
        }
        return { kind: 'error' }
    } catch {
        return { kind: 'error' }
    }
}

export interface WithHealthCheckOptions {
    /** Injectable for tests; defaults to {@link probePlatformHealth}. */
    probe?: HealthProbeFn
}

export function createWithHealthCheck(
    options: WithHealthCheckOptions = {}
): MiddlewareFactory {
    const probe = options.probe ?? probePlatformHealth
    return (next: NextHandler): NextHandler =>
        async (req: NextRequest, ctx?: unknown) => {
            const pathname = req.nextUrl.pathname
            // Public paths skip the probe entirely (no upstream cost).
            if (isPublicPath(pathname)) return next(req, ctx)

            let result: HealthProbeResult
            try {
                result = await probe()
            } catch {
                result = { kind: 'error' }
            }

            const decision = decideHealthGate({ pathname, probe: result })
            if (decision === 'allow' || pathname === '/unavailable') {
                return next(req, ctx)
            }
            return NextResponse.redirect(
                redirectSameOrigin(req, '/unavailable')
            )
        }
}

const withHealthCheckModule: MiddlewareModule = {
    default: createWithHealthCheck(),
    config: { name: 'health-check' },
}

export default withHealthCheckModule
