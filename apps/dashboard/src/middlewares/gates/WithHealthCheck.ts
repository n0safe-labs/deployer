import { NextResponse, type NextRequest } from 'next/server'

import { getBaseApiUrl } from '@/lib/api/api-url'
import { createLogger } from '@/lib/system/logger'

import { isPublicPath } from '../utils/matcher/matcher'
import { redirectSameOrigin } from '../utils/redirects/redirects'
import type {
    MiddlewareFactory,
    MiddlewareModule,
    NextHandler,
} from '../utils/stackMiddlewares/stackMiddlewares'

/**
 * Health gate — and its cost, stated plainly: every PROTECTED page request
 * pays an upstream `GET ${API_URL}/health/platform` probe, bounded at 1.2s
 * per attempt, with at most two attempts and a 150ms pause between them
 * (~2.55s worst case, inside the 3s budget). Public/API/static paths never
 * probe.
 *
 * A failed or unreachable probe is retried once, then sends the request to
 * the friendly `/unavailable` page instead of failing open into a broken
 * console that fires a storm of failing API reads. `healthy` and `degraded`
 * probes allow pages through. Public paths (`/signin`, `/unavailable`,
 * `/health`, `/api/*`, `/offline`, `/status/*`, static assets) always skip
 * the probe, so onboarding and recovery never deadlock.
 */

const log = createLogger('health-gate')

export const HEALTH_PROBE_TIMEOUT_MS = 1_200
export const HEALTH_MAX_ATTEMPTS = 2
export const HEALTH_RETRY_DELAY_MS = 150

export type HealthProbeResult =
    | { kind: 'ok'; state: string }
    | { kind: 'error'; errorName?: string }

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
    if (input.probe === null) return 'allow'
    if (input.probe.kind === 'error') return 'unavailable'
    if (input.probe.state === 'unreachable') return 'unavailable'
    return 'allow'
}

function errorNameOf(error: unknown): string {
    return error instanceof Error ? error.name : typeof error
}

/** Default probe: platform health, bounded timeout, no-store; everything odd is an error. */
export async function probePlatformHealth(): Promise<HealthProbeResult> {
    const base = getBaseApiUrl().trim().replace(/\/+$/, '')
    if (base === '') return { kind: 'error', errorName: 'MissingApiUrl' }
    try {
        const response = await fetch(`${base}/health/platform`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS),
        })
        if (!response.ok) {
            if (response.body !== null) {
                await response.body.cancel().catch(() => undefined)
            }
            return { kind: 'error', errorName: 'ProbeHttpError' }
        }
        let body: unknown
        try {
            body = await response.json()
        } catch (error) {
            return { kind: 'error', errorName: errorNameOf(error) }
        }
        if (
            typeof body === 'object' &&
            body !== null &&
            'state' in body &&
            typeof body.state === 'string' &&
            (body as { state: string }).state !== ''
        ) {
            return { kind: 'ok', state: (body as { state: string }).state }
        }
        return { kind: 'error', errorName: 'InvalidProbeBody' }
    } catch (error) {
        return { kind: 'error', errorName: errorNameOf(error) }
    }
}

export interface WithHealthCheckOptions {
    /** Injectable for tests; defaults to {@link probePlatformHealth}. */
    probe?: HealthProbeFn
    /** Injectable for deterministic retry tests; defaults to `setTimeout`. */
    sleep?: (ms: number) => Promise<void>
    /** Total probe attempts per protected request; defaults to 2. */
    maxAttempts?: number
    /** Delay between failed attempts; defaults to 150ms. */
    retryDelayMs?: number
}

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms))

interface ProbeOutcome {
    result: HealthProbeResult
    attempts: number
    errorName?: string
}

export function createWithHealthCheck(
    options: WithHealthCheckOptions = {}
): MiddlewareFactory {
    const probe = options.probe ?? probePlatformHealth
    const sleep = options.sleep ?? defaultSleep
    const maxAttempts = Math.max(
        1,
        Math.floor(options.maxAttempts ?? HEALTH_MAX_ATTEMPTS)
    )
    const retryDelayMs = Math.max(
        0,
        options.retryDelayMs ?? HEALTH_RETRY_DELAY_MS
    )
    let lastLoggedState: string | undefined

    const probeWithRetry = async (
        pathname: string
    ): Promise<ProbeOutcome> => {
        let attempts = 0
        let result: HealthProbeResult = { kind: 'error' }
        let thrownErrorName: string | undefined

        for (;;) {
            attempts += 1
            try {
                result = await probe()
                thrownErrorName = undefined
            } catch (error) {
                result = { kind: 'error' }
                thrownErrorName = errorNameOf(error)
            }
            const failed =
                result.kind === 'error' || result.state === 'unreachable'
            if (!failed) return { result, attempts }
            if (attempts >= maxAttempts) {
                const errorName =
                    thrownErrorName ??
                    (result.kind === 'error' ? result.errorName : undefined)
                return { result, attempts, errorName }
            }
            const state = result.kind === 'error' ? 'error' : result.state
            log.info('health probe retry', {
                pathname,
                attempt: attempts,
                state,
                errorName:
                    thrownErrorName ??
                    (result.kind === 'error'
                        ? (result.errorName ?? 'ProbeError')
                        : 'Unreachable'),
                retryDelayMs,
            })
            await sleep(retryDelayMs)
        }
    }

    return (next: NextHandler): NextHandler =>
        async (req: NextRequest, ctx?: unknown) => {
            const pathname = req.nextUrl.pathname
            // Public paths skip the probe entirely (no upstream cost).
            if (isPublicPath(pathname)) return next(req, ctx)

            const { result, attempts, errorName } =
                await probeWithRetry(pathname)
            const decision = decideHealthGate({ pathname, probe: result })
            const previousState = lastLoggedState

            if (decision === 'allow' || pathname === '/unavailable') {
                const state = result.kind === 'ok' ? result.state : 'healthy'
                if (
                    previousState !== undefined &&
                    (previousState === 'error' ||
                        previousState === 'unreachable')
                ) {
                    log.info('health gate recovered', {
                        pathname,
                        state,
                        attempts,
                        previousState,
                        errorName: errorName ?? null,
                    })
                } else if (
                    previousState !== undefined &&
                    previousState !== state
                ) {
                    log.info('health gate state changed', {
                        pathname,
                        state,
                        attempts,
                        previousState,
                        errorName: errorName ?? null,
                    })
                }
                lastLoggedState = state
                return next(req, ctx)
            }

            const state = result.kind === 'error' ? 'error' : result.state
            if (previousState !== state) {
                log.warn('health gate unavailable', {
                    pathname,
                    state,
                    attempts,
                    previousState: previousState ?? null,
                    errorName:
                        errorName ??
                        (state === 'unreachable'
                            ? 'Unreachable'
                            : 'ProbeError'),
                })
            }
            lastLoggedState = state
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
