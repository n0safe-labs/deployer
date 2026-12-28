/**
 * Pure helpers behind the `/api` catch-all route.
 *
 * The route handler owns the fetch and the timer; everything that can be decided from
 * values alone lives here so it can be tested without a server: where the upstream URL
 * points, which headers cross the boundary, and the error body a failed hop returns.
 */

/** How long the proxy waits for upstream response HEADERS, never for the body. */
export const API_PROXY_TIMEOUT_MS = 10_000

const OMITTED_REQUEST_HEADERS = new Set([
    'host',
    'content-length',
    'connection',
])

/**
 * Hop-by-hop headers and headers that describe the encoded body, not the bytes this
 * proxy actually returns. `fetch` decodes a compressed upstream response, so forwarding
 * `content-encoding`/`content-length` would describe a body the browser never receives.
 */
const OMITTED_RESPONSE_HEADERS = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'content-encoding',
    'content-length',
    'set-cookie',
])

export type GatewayErrorCode = 'GATEWAY_TIMEOUT' | 'BAD_GATEWAY'

export interface GatewayErrorBody {
    code: GatewayErrorCode
    message: string
    correlationId: string
}

const GATEWAY_ERROR_MESSAGES: Record<GatewayErrorCode, string> = {
    GATEWAY_TIMEOUT: 'The API did not answer in time.',
    BAD_GATEWAY: 'The API could not be reached.',
}

/**
 * The upstream URL for a request whose browser path was `/api/<...path>`.
 *
 * The dashboard's public `/api` prefix is not part of the API: only the segments AFTER
 * it are appended, so `/api/api/auth/get-session` reaches `${API_URL}/api/auth/get-session`.
 */
export function buildUpstreamUrl(
    apiUrl: string,
    path: readonly string[],
    search = ''
): URL {
    const base = apiUrl.replace(/\/+$/, '')
    const suffix = path.map((segment) => encodeURIComponent(segment)).join('/')
    const query =
        search === '' || search.startsWith('?') ? search : `?${search}`
    return new URL(`${base}/${suffix}${query}`)
}

/**
 * Headers safe to send upstream. The hop-by-hop ones belong to THIS connection, and a
 * stale `content-length` would lie about the streamed body.
 */
export function forwardRequestHeaders(input: Headers): Headers {
    const output = new Headers()
    input.forEach((value, key) => {
        if (!OMITTED_REQUEST_HEADERS.has(key.toLowerCase())) {
            output.append(key, value)
        }
    })
    return output
}

export interface ForwardedHeadersInput {
    /** The incoming `host` header; absent means there is no host to advertise. */
    host: string | null
    /** The incoming request URL's protocol, with or without its `:`. */
    protocol: string
    /** A proxy-supplied client address, when one exists. Never invented. */
    clientAddress?: string | null
}

/**
 * Add the forwarding headers a reverse proxy supplies automatically, which this
 * Route Handler must supply itself now that `/api/*` no longer uses Next's rewrite.
 *
 * `x-forwarded-host` and `x-forwarded-proto` describe the request as the browser
 * made it, which is what trusted-origin and cookie logic reads. `x-forwarded-for`
 * keeps the existing chain and appends the client address only when one is
 * available; when neither exists the header stays absent instead of being made up.
 */
export function applyForwardedHeaders(
    input: Headers,
    forwarded: ForwardedHeadersInput
): Headers {
    const output = new Headers(input)

    const host = forwarded.host?.trim()
    if (host !== undefined && host !== '') {
        output.set('x-forwarded-host', host)
    }

    const protocol = forwarded.protocol.replace(/:$/, '').trim()
    if (protocol !== '') {
        output.set('x-forwarded-proto', protocol)
    }

    const client = forwarded.clientAddress?.trim()
    if (client !== undefined && client !== '') {
        const chain = output.get('x-forwarded-for')?.trim()
        output.set(
            'x-forwarded-for',
            chain === undefined || chain === '' ? client : `${chain}, ${client}`
        )
    }

    return output
}

/** The upstream `set-cookie` lines, one per cookie, on every runtime that supports it. */
function setCookiesOf(headers: Headers): string[] {
    const reader = headers as Headers & { getSetCookie?: () => string[] }
    if (typeof reader.getSetCookie === 'function') return reader.getSetCookie()
    const combined = headers.get('set-cookie')
    return combined === null ? [] : [combined]
}

/**
 * Response headers for the browser. `Headers` folds cookies into one comma-joined
 * string on some runtimes, so they are appended one by one instead of copied.
 */
export function copyResponseHeaders(upstream: Headers): Headers {
    const output = new Headers()
    upstream.forEach((value, key) => {
        if (!OMITTED_RESPONSE_HEADERS.has(key.toLowerCase())) {
            output.append(key, value)
        }
    })
    for (const cookie of setCookiesOf(upstream)) {
        output.append('set-cookie', cookie)
    }
    return output
}

/** Keep the caller's id when it sent one; otherwise mint the id the error will quote. */
export function correlationIdFor(
    incoming: string | null | undefined,
    generate: () => string = () => globalThis.crypto.randomUUID()
): string {
    const value = incoming?.trim()
    return value === undefined || value === '' ? generate() : value
}

/** The JSON body a failed hop returns; it never carries the upstream's own body text. */
export function gatewayErrorBody(
    code: GatewayErrorCode,
    correlationId: string
): GatewayErrorBody {
    return {
        code,
        message: GATEWAY_ERROR_MESSAGES[code],
        correlationId,
    }
}

/** The HTTP status that matches a gateway error code. */
export function gatewayErrorStatus(code: GatewayErrorCode): 502 | 504 {
    return code === 'GATEWAY_TIMEOUT' ? 504 : 502
}

/** True for the media type whose body must be flushed per event, never buffered. */
export function isEventStream(contentType: string | null): boolean {
    if (contentType === null) return false
    return (
        contentType.split(';')[0]?.trim().toLowerCase() === 'text/event-stream'
    )
}
