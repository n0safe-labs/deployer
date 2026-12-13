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
        // The browser went away (a closed tab, or the stream's own watchdog): nothing to answer.
        if (request.signal.aborted) return new Response(null, { status: 499 })
        const reason = error instanceof Error ? error.message : String(error)
        console.warn(
            `[setup] ${url.host} unreachable for ${url.pathname}: ${reason}`
        )
        return unreachableResponse(options.unreachable(url.host))
    }

    options.onStatus?.(upstream.status)
    return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: downstreamHeaders(upstream.headers),
    })
}
