import { createLogger } from '@/lib/system/logger'

/**
 * The dashboard's own liveness endpoint.
 *
 * This answers 200 whenever the Next process can run a handler, even when the API is
 * down: it is what the recovery page polls and what a container healthcheck should read.
 * API reachability is reported beside that fact, not folded into the status code, because
 * a 503 here would make Compose restart a console that is working exactly as intended.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** A probe must never make this endpoint slower than the page that polls it. */
const API_PROBE_TIMEOUT_MS = 2_000

type ApiState = 'up' | 'down' | 'unknown'

const log = createLogger('health')

let lastState: ApiState | undefined

function errorNameOf(error: unknown): string {
    return error instanceof Error ? error.name : typeof error
}

interface ApiProbe {
    state: ApiState
    errorName?: string
}

async function probeApi(): Promise<ApiProbe> {
    const apiUrl = process.env.API_URL?.trim()
    if (apiUrl === undefined || apiUrl === '') {
        return { state: 'unknown', errorName: 'MissingApiUrl' }
    }

    try {
        const response = await fetch(
            `${apiUrl.replace(/\/+$/, '')}/health/platform`,
            {
                cache: 'no-store',
                signal: AbortSignal.timeout(API_PROBE_TIMEOUT_MS),
            }
        )
        // The body is not used; cancelling releases the connection instead of leaving
        // the upstream stream open for every poll.
        if (response.body !== null) {
            await response.body.cancel().catch(() => undefined)
        }
        return response.ok
            ? { state: 'up' }
            : { state: 'down', errorName: 'ProbeHttpError' }
    } catch (error) {
        return { state: 'down', errorName: errorNameOf(error) }
    }
}

export async function GET(): Promise<Response> {
    // Wait one macrotask first: reaching here proves the Node listener accepted and ran
    // this request, which is the liveness fact. Only then is the API worth probing.
    await new Promise<void>((resolve) => setImmediate(resolve))
    const { state: api, errorName } = await probeApi()

    const previousState = lastState
    if (previousState !== api) {
        if (api === 'up') {
            log.info('health api state changed', {
                apiState: api,
                previousState: previousState ?? null,
                errorName: null,
            })
        } else {
            log.warn('health api state changed', {
                apiState: api,
                previousState: previousState ?? null,
                errorName: errorName ?? null,
            })
        }
    } else if (api !== 'up') {
        // Low level: repeated polls while down stay out of production logs.
        log.debug('health api probe failed', {
            apiState: api,
            errorName: errorName ?? null,
        })
    }
    lastState = api

    return Response.json(
        { ok: true, api, checkedAt: new Date().toISOString() },
        { headers: { 'cache-control': 'no-store' } }
    )
}
