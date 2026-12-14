import {
    API_PROXY_TIMEOUT_MS,
    applyForwardedHeaders,
    buildUpstreamUrl,
    copyResponseHeaders,
    correlationIdFor,
    forwardRequestHeaders,
    gatewayErrorBody,
    gatewayErrorStatus,
    isEventStream,
} from '@/lib/api/api-proxy'
import type { GatewayErrorCode } from '@/lib/api/api-proxy'
import { Route } from './route.info'
import z from 'zod/v4'

/**
 * The browser's `/api` door, implemented as a Route Handler instead of the `rewrites()`
 * entry in `next.config.ts`.
 *
 * The rewrite was invisible to the app: a BFF that accepted the connection but never sent
 * headers left the request hanging until the browser gave up, and no code could bound it.
 * Route Handlers take precedence over afterFiles rewrites, so this answers `/api/*` first
 * and gives the hop a deadline, a correlation id and a JSON error the client can read.
 *
 * The timeout covers response HEADERS only. Once they arrive the body is streamed as-is:
 * an SSE connection (live logs, health) legitimately stays open for hours.
 */

interface RouteContext {
    params: Promise<z.infer<(typeof Route)['params']>>
}

function hasNullBody(request: Request, status: number): boolean {
    return (
        request.method === 'HEAD' ||
        status === 204 ||
        status === 205 ||
        status === 304
    )
}

function errorResponse(
    code: GatewayErrorCode,
    correlationId: string
): Response {
    return Response.json(gatewayErrorBody(code, correlationId), {
        status: gatewayErrorStatus(code),
        headers: {
            'cache-control': 'no-store',
            'x-request-id': correlationId,
        },
    })
}

function upstreamBody(request: Request): ReadableStream<Uint8Array> | null {
    if (request.method === 'GET' || request.method === 'HEAD') return null
    return request.body
}

async function proxy(
    request: Request,
    context: RouteContext
): Promise<Response> {
    const requestUrl = new URL(request.url)
    const correlationId = correlationIdFor(request.headers.get('x-request-id'))
    const apiUrl = process.env.API_URL
    if (apiUrl === undefined || apiUrl.trim() === '') {
        return errorResponse('BAD_GATEWAY', correlationId)
    }

    let url: URL
    try {
        url = buildUpstreamUrl(
            apiUrl,
            (await context.params).path,
            requestUrl.search
        )
    } catch {
        return errorResponse('BAD_GATEWAY', correlationId)
    }

    // A route handler has no socket peer to read. Next itself seeds
    // `x-forwarded-for` from the socket where it can; `x-real-ip` is the other
    // address the auth layer reads, so append it only when the proxy sent one.
    const requestHeaders = applyForwardedHeaders(
        forwardRequestHeaders(request.headers),
        {
            host: request.headers.get('host'),
            protocol: requestUrl.protocol,
            clientAddress: request.headers.get('x-real-ip'),
        }
    )

    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, API_PROXY_TIMEOUT_MS)

    let upstream: Response
    try {
        const body = upstreamBody(request)
        const init: RequestInit & { duplex?: 'half' } = {
            method: request.method,
            headers: requestHeaders,
            body,
            signal: controller.signal,
            redirect: 'manual',
            cache: 'no-store',
        }
        // Required by the fetch implementation when the body is a stream; harmless for
        // an empty one, so it is only set when a body actually exists.
        if (body !== null) init.duplex = 'half'
        upstream = await fetch(url, init)
    } catch {
        // The controller is the only reason this fetch is aborted, so it decides whether
        // the hop timed out or the connection failed before any answer arrived.
        return controller.signal.aborted
            ? errorResponse('GATEWAY_TIMEOUT', correlationId)
            : errorResponse('BAD_GATEWAY', correlationId)
    } finally {
        clearTimeout(timer)
    }

    const headers = copyResponseHeaders(upstream.headers)
    if (isEventStream(upstream.headers.get('content-type'))) {
        // No compression/rewriting past this point, and an nginx-style proxy must not
        // wait for a buffer to fill before flushing an event.
        headers.set('cache-control', 'no-transform')
        headers.set('x-accel-buffering', 'no')
    }

    const body = hasNullBody(request, upstream.status) ? null : upstream.body
    if (body === null && upstream.body !== null) {
        void upstream.body.cancel().catch(() => undefined)
    }

    return new Response(body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers,
    })
}

export function GET(request: Request, context: RouteContext) {
    return proxy(request, context)
}

export function POST(request: Request, context: RouteContext) {
    return proxy(request, context)
}

export function PUT(request: Request, context: RouteContext) {
    return proxy(request, context)
}

export function PATCH(request: Request, context: RouteContext) {
    return proxy(request, context)
}

export function DELETE(request: Request, context: RouteContext) {
    return proxy(request, context)
}

export function HEAD(request: Request, context: RouteContext) {
    return proxy(request, context)
}

export function OPTIONS(request: Request, context: RouteContext) {
    return proxy(request, context)
}
