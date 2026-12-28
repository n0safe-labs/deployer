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
import { createLogger } from '@/lib/system/logger'
import { Route } from './route.info'
import z from 'zod/v4'

/**
 * The browser's `/api` door. There is no `/api/:path*` rewrite in `next.config.ts`:
 * every `/api/*` request reaches this Route Handler, which owns the upstream hop,
 * deadline, correlation id and JSON error contract.
 *
 * The timeout covers response HEADERS only. Once they arrive the body is streamed as-is:
 * an SSE connection (live logs, health) legitimately stays open for hours.
 */

const log = createLogger('api-proxy')

let consecutiveProxyFailures = 0

/** Test hook: reset the module-level recovery transition state. */
export function resetProxyLogState(): void {
    consecutiveProxyFailures = 0
}

interface RouteContext {
    params: Promise<z.infer<typeof Route['params']>>
}

interface ProxyFailureMeta {
    errorName: string
    errorCode?: string
}

function errorMetaOf(error: unknown): ProxyFailureMeta {
    if (!(error instanceof Error)) {
        return { errorName: typeof error }
    }
    const cause = (error as Error & { cause?: unknown }).cause
    const codeOf = (value: unknown): string | undefined => {
        if (typeof value !== 'object' || value === null) return undefined
        const code = (value as { code?: unknown }).code
        return typeof code === 'string' && code !== '' ? code : undefined
    }
    const errorCode = codeOf(error) ?? codeOf(cause)
    return errorCode === undefined
        ? { errorName: error.name }
        : { errorName: error.name, errorCode }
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
    const startedAt = Date.now()
    const requestUrl = new URL(request.url)
    const pathname = requestUrl.pathname
    const correlationId = correlationIdFor(request.headers.get('x-request-id'))

    const logFailure = (
        code: GatewayErrorCode,
        meta: ProxyFailureMeta
    ): Response => {
        const status = gatewayErrorStatus(code)
        const durationMs = Date.now() - startedAt
        consecutiveProxyFailures += 1
        log.error('api proxy failure', {
            method: request.method,
            pathname,
            status,
            durationMs,
            correlationId,
            upstreamStatus: null,
            errorName: meta.errorName,
            errorCode: meta.errorCode,
        })
        log.info('api proxy access', {
            method: request.method,
            pathname,
            status,
            durationMs,
            correlationId,
            upstreamStatus: null,
            errorName: meta.errorName,
            errorCode: meta.errorCode,
        })
        return errorResponse(code, correlationId)
    }

    const logSuccess = (upstreamStatus: number, durationMs: number) => {
        const recoveredAfter = consecutiveProxyFailures
        consecutiveProxyFailures = 0
        if (recoveredAfter > 0) {
            log.info('api proxy recovered', {
                method: request.method,
                pathname,
                status: upstreamStatus,
                durationMs,
                correlationId,
                upstreamStatus,
                recoveredAfterFailures: recoveredAfter,
            })
        }
        log.info('api proxy access', {
            method: request.method,
            pathname,
            status: upstreamStatus,
            durationMs,
            correlationId,
            upstreamStatus,
        })
    }

    const apiUrl = process.env.API_URL
    if (apiUrl === undefined || apiUrl.trim() === '') {
        return logFailure('BAD_GATEWAY', { errorName: 'MissingApiUrl' })
    }

    let url: URL
    try {
        url = buildUpstreamUrl(
            apiUrl,
            (await context.params).path,
            requestUrl.search
        )
    } catch (error) {
        return logFailure('BAD_GATEWAY', errorMetaOf(error))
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
    requestHeaders.set('x-request-id', correlationId)

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
    }, API_PROXY_TIMEOUT_MS)
    const abortFromRequest = () => {
        controller.abort()
    }
    if (request.signal.aborted) {
        controller.abort()
    } else {
        request.signal.addEventListener('abort', abortFromRequest, {
            once: true,
        })
    }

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
    } catch (error) {
        request.signal.removeEventListener('abort', abortFromRequest)
        // The controller is the only reason this fetch is aborted, so it decides whether
        // the hop timed out or the connection failed before any answer arrived.
        if (timedOut) {
            return logFailure('GATEWAY_TIMEOUT', errorMetaOf(error))
        }
        if (request.signal.aborted) {
            return logFailure('BAD_GATEWAY', { errorName: 'ClientAbortError' })
        }
        return logFailure('BAD_GATEWAY', errorMetaOf(error))
    } finally {
        clearTimeout(timer)
        request.signal.removeEventListener('abort', abortFromRequest)
    }

    const durationMs = Date.now() - startedAt
    logSuccess(upstream.status, durationMs)

    const headers = copyResponseHeaders(upstream.headers)
    headers.set('x-request-id', correlationId)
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
