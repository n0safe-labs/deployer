import { SETUP_CLAIM_HEADER, claimsMatch, presentedClaim } from '../claim/claim'

/**
 * A byte-for-byte pass-through to an upstream, as a Route Handler helper.
 *
 * The old Nest app piped Node's `http.request`. A Next Route Handler gets web `Request` /
 * `Response`, and the reasons the old proxies were written the way they were still hold:
 *
 *   - STREAMING. `/setup/stream` is server-sent events and stays open for the whole install. The
 *     upstream body is handed to the `Response` as a stream, never read into memory, and the
 *     browser's disconnect (`request.signal`) cancels the upstream read.
 *   - HOST. The upstream sees ITS OWN host: the orchestrator's routers and Better Auth's absolute
 *     callback URLs are keyed off the inbound Host header, so `host` is dropped and `fetch` sets
 *     it from the target URL. `Origin`, `Cookie` and everything else go through unchanged.
 *   - EVERY `Set-Cookie`. A header merge collapses several cookies into one, so they are copied
 *     one by one.
 *   - 503 WHEN UNREACHABLE. An upstream that is not up yet is an EXPECTED state while the platform
 *     boots, so it answers 503 with a message (not a 500 and not a hang). A Next rewrite cannot
 *     do this, which is why these are Route Handlers.
 *   - OPAQUE. No contract knowledge: a call the orchestrator's contract gains tomorrow works
 *     without a change here.
 */

/** Hop-by-hop headers (RFC 9110 §7.6.1) plus the ones `fetch` recomputes. */
const DROP_REQUEST = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'host',
    'content-length',
    'accept-encoding',
])

/**
 * The response is already decoded by `fetch`, so the upstream's length and encoding no longer
 * describe it.
 */
const DROP_RESPONSE = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'content-length',
    'content-encoding',
    'set-cookie',
])

export interface ForwardOptions {
    /** The 503 message when the upstream does not answer, given its host. */
    unreachable: (host: string) => string
    /**
     * The claim token. When the browser holds the exchanged cookie, the same value is also sent as
     * the `x-setup-claim` header, which is the only form the orchestrator reads.
     */
    claimToken?: string
    /** Called with the upstream's status once it has answered (not for a 503 of our own). */
    onStatus?: (status: number) => void
    /** Test seam for duration and rate-limit windows. */
    now?: () => number
}

export const FORWARD_LOG_WINDOW_MS = 30_000

const HEALTH_PATH = '/setup/health'

interface SuccessWindow {
    method: string
    pathname: string
    status: number
    startedAt: number
    suppressed: number
}

let successWindows = new Map<string, SuccessWindow>()

/** Clear the successful-outcome rate-limit state (used by tests between cases). */
export function resetForwardLogState(): void {
    successWindows = new Map()
}

function windowKey(method: string, pathname: string): string {
    // Health polling is shared across GET and HEAD so the gate transition logs once.
    return pathname === HEALTH_PATH ? pathname : `${method} ${pathname}`
}

function flushSuppressed(entry: SuccessWindow): void {
    if (entry.suppressed === 0) return
    console.info(
        `[setup] upstream suppressed method=${entry.method} path=${entry.pathname} status=${String(entry.status)} suppressed=${String(entry.suppressed)} windowMs=${String(FORWARD_LOG_WINDOW_MS)}`
    )
}

function flushWindow(method: string, pathname: string): void {
    const key = windowKey(method, pathname)
    const existing = successWindows.get(key)
    if (existing === undefined) return
    flushSuppressed(existing)
    successWindows.delete(key)
}

function logUpstreamOutcome(
    method: string,
    pathname: string,
    status: number,
    durationMs: number,
    now: number
): void {
    const line = `[setup] upstream method=${method} path=${pathname} status=${String(status)} durationMs=${String(durationMs)}`
    if (pathname === HEALTH_PATH && status === 503) {
        const key = windowKey(method, pathname)
        const existing = successWindows.get(key)
        if (existing?.status === status) {
            existing.suppressed += 1
            return
        }
        if (existing !== undefined) flushSuppressed(existing)
        console.info(`${line} gate=waiting`)
        successWindows.set(key, {
            method,
            pathname,
            status,
            startedAt: now,
            suppressed: 0,
        })
        return
    }
    if (status >= 400) {
        flushWindow(method, pathname)
        console.warn(line)
        return
    }

    const key = windowKey(method, pathname)
    const existing = successWindows.get(key)
    if (
        existing?.status === status &&
        now - existing.startedAt < FORWARD_LOG_WINDOW_MS
    ) {
        existing.suppressed += 1
        return
    }
    if (existing !== undefined) flushSuppressed(existing)
    const outcome =
        pathname === HEALTH_PATH && status === 200 ? `${line} gate=ready` : line
    console.info(outcome)
    successWindows.set(key, {
        method,
        pathname,
        status,
        startedAt: now,
        suppressed: 0,
    })
}

function sanitizeFetchReason(reason: string, url: URL): string {
    let safe = reason
    const withoutQuery = `${url.origin}${url.pathname}`
    if (url.href !== withoutQuery)
        safe = safe.replaceAll(url.href, withoutQuery)
    if (url.search !== '') safe = safe.replaceAll(url.search, '')
    return safe.replace(/\s+/g, ' ').slice(0, 300)
}

export function buildUpstreamUrl(
    target: string,
    pathname: string,
    search: string
): URL {
    return new URL(target.replace(/\/+$/, '') + pathname + search)
}

/** The request headers to send upstream. Pure so the filtering is testable. */
export function upstreamHeaders(
    incoming: Headers,
    claimToken: string | undefined
): Headers {
    const headers = new Headers()
    incoming.forEach((value, name) => {
        if (!DROP_REQUEST.has(name.toLowerCase())) headers.append(name, value)
    })
    // Streams must not be recompressed on the way through.
    headers.set('accept-encoding', 'identity')

    if (claimToken !== undefined && !headers.has(SETUP_CLAIM_HEADER)) {
        const presented = presentedClaim(undefined, incoming.get('cookie'))
        if (presented !== undefined && claimsMatch(presented, claimToken)) {
            headers.set(SETUP_CLAIM_HEADER, claimToken)
        }
    }
    return headers
}

/** The response headers to send back. Every `Set-Cookie` survives. */
export function downstreamHeaders(upstream: Headers): Headers {
    const headers = new Headers()
    upstream.forEach((value, name) => {
        if (!DROP_RESPONSE.has(name.toLowerCase())) headers.append(name, value)
    })
    for (const cookie of upstream.getSetCookie()) {
        headers.append('set-cookie', cookie)
    }
    if (upstream.get('content-type')?.includes('text/event-stream')) {
        // `no-transform` keeps any compression layer from buffering the stream.
        headers.set('cache-control', 'no-cache, no-transform')
        headers.set('x-accel-buffering', 'no')
    }
    return headers
}

function unreachableResponse(message: string): Response {
    return Response.json({ message }, { status: 503 })
}

export async function forward(
    request: Request,
    url: URL,
    options: ForwardOptions
): Promise<Response> {
    const now = options.now ?? (() => Date.now())
    const startedAt = now()
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
    const init: RequestInit & { duplex?: 'half' } = {
        method: request.method,
        headers: upstreamHeaders(request.headers, options.claimToken),
        redirect: 'manual',
        signal: request.signal,
        cache: 'no-store',
    }
    if (hasBody && request.body !== null) {
        init.body = request.body
        init.duplex = 'half'
    }

    let upstream: Response
    try {
        upstream = await fetch(url, init)
    } catch (error: unknown) {
        const finishedAt = now()
        const durationMs = Math.max(0, finishedAt - startedAt)
        // The browser went away (a closed tab, or the stream's own watchdog): nothing to answer.
        if (request.signal.aborted) {
            flushWindow(request.method, url.pathname)
            console.info(
                `[setup] upstream aborted method=${request.method} path=${url.pathname} status=499 durationMs=${String(durationMs)}`
            )
            return new Response(null, { status: 499 })
        }
        const reason = error instanceof Error ? error.message : String(error)
        const safeReason = sanitizeFetchReason(reason, url)
        flushWindow(request.method, url.pathname)
        console.warn(
            `[setup] upstream unreachable host=${url.host} method=${request.method} path=${url.pathname} status=503 durationMs=${String(durationMs)} reason=${JSON.stringify(safeReason)}`
        )
        return unreachableResponse(options.unreachable(url.host))
    }

    const finishedAt = now()
    const durationMs = Math.max(0, finishedAt - startedAt)
    options.onStatus?.(upstream.status)
    logUpstreamOutcome(
        request.method,
        url.pathname,
        upstream.status,
        durationMs,
        finishedAt
    )
    return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: downstreamHeaders(upstream.headers),
    })
}
