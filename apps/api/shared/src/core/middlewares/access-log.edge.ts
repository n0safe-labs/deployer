import { logger } from '@n0safe-labs/logger'

import { edgeUse, type HttpEdgeEntry } from '../../server/http-edge/http-edge'
import {
    getInternalErrorRequestContext,
    sanitizeInternalErrorId,
    type InternalErrorRequestContext,
} from './internal-error/internal-error-context'

import type { Request, RequestHandler } from 'express'

/**
 * Request paths that are never logged: metrics scrapes and favicon noise would drown real traffic.
 * Health probes are deliberately NOT skipped: they are logged at debug so liveness/readiness stays visible.
 */
function isSkipped(path: string): boolean {
    return (
        path === '/favicon.ico' ||
        path === '/metrics' ||
        path.startsWith('/metrics/')
    )
}

const MAX_CALLER_LENGTH = 128

function pathOf(raw: string): string {
    const withoutFragment = raw.split('#', 1)[0] ?? ''
    const pathname = withoutFragment.split('?', 1)[0] ?? ''
    return pathname.length > 0 ? pathname : '/'
}

function requestPath(
    req: Request,
    context: InternalErrorRequestContext | undefined
): string {
    const raw =
        typeof req.originalUrl === 'string' && req.originalUrl.length > 0
            ? req.originalUrl
            : typeof req.url === 'string' && req.url.length > 0
              ? req.url
              : (context?.path ?? '')
    return pathOf(raw)
}

function methodOf(
    req: Request,
    context: InternalErrorRequestContext | undefined
): string {
    return (
        sanitizeInternalErrorId(context?.method) ??
        sanitizeInternalErrorId(req.method) ??
        'UNKNOWN'
    )
}

function callerOf(
    req: Request,
    context: InternalErrorRequestContext | undefined
): string | undefined {
    const candidate =
        typeof req.ip === 'string' && req.ip.length > 0 ? req.ip : context?.ip
    if (typeof candidate !== 'string') return undefined
    const trimmed = candidate.trim()
    if (trimmed.length === 0) return undefined
    return trimmed.slice(0, MAX_CALLER_LENGTH)
}

/**
 * One structured access log per finished request, written when the response CLOSES.
 *
 * 5xx is an error, 4xx a warning (validation/auth/not-found are actionable and should be visible without enabling debug),
 * everything else debug. Do NOT call `res.end()` from here: it interrupts streaming responses and causes HTTP/2 protocol
 * errors (`ERR_HTTP2_PROTOCOL_ERROR`).
 *
 * Only whitelisted fields are logged: method, pathname (query stripped), status, duration and the request/correlation ids
 * from the request context. Headers, cookies, raw URLs and query strings are never read into the log record.
 *
 * A plain function, not a Nest middleware: see `server/http-edge.ts`.
 */
export function accessLog(): RequestHandler {
    const log = logger.scope('http')
    return (req, res, next) => {
        const startedAt = performance.now()
        const path = requestPath(req, getInternalErrorRequestContext(req))
        if (isSkipped(path)) {
            next()
            return
        }

        res.on('close', () => {
            const context = getInternalErrorRequestContext(req)
            const status = res.statusCode
            const durationMs = Math.max(
                0,
                Math.round(performance.now() - startedAt)
            )
            const requestId = sanitizeInternalErrorId(context?.requestId)
            const correlationId = sanitizeInternalErrorId(
                context?.correlationId
            )
            const caller = callerOf(req, context)
            const route = sanitizeInternalErrorId(context?.route)

            const fields: Record<string, unknown> = {
                method: methodOf(req, context),
                path,
                status,
                durationMs,
            }
            if (requestId !== undefined) fields.requestId = requestId
            if (correlationId !== undefined)
                fields.correlationId = correlationId
            if (caller !== undefined) fields.caller = caller
            if (route !== undefined) fields.route = route

            if (status >= 500) log.error('http request', fields)
            else if (status >= 400) log.warn('http request', fields)
            else log.debug('http request', fields)
        })
        next()
    }
}

export const accessLogEdge = (): HttpEdgeEntry =>
    edgeUse('access-log', accessLog())
