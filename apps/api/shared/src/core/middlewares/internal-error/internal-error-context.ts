import { randomUUID } from 'node:crypto'

import type { IncomingMessage } from 'node:http'

export const INTERNAL_ERROR_CONTEXT_KEY = Symbol.for(
    'api.internal-error-context'
)

export type InternalErrorRequestContext = {
    requestId: string
    correlationId: string
    method: string
    path: string
    route?: string
    ip?: string
    userAgent?: string
}

type RequestWithInternalErrorContext = IncomingMessage & {
    [INTERNAL_ERROR_CONTEXT_KEY]?: InternalErrorRequestContext
}

const MAX_INTERNAL_ERROR_ID_LENGTH = 128
const LOG_SAFE_ID_PATTERN = /^[!-~]+$/

/** A caller-supplied id is copied into logs, so only short, whitespace-free printable ASCII survives. */
export function sanitizeInternalErrorId(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }

    const trimmed = value.trim()
    if (
        trimmed.length === 0 ||
        trimmed.length > MAX_INTERNAL_ERROR_ID_LENGTH ||
        !LOG_SAFE_ID_PATTERN.test(trimmed)
    ) {
        return undefined
    }

    return trimmed
}

/** Sanitizes a caller-supplied id, replacing a blank or unsafe one with a fresh UUID. */
export function resolveInternalErrorId(value: unknown): string {
    return sanitizeInternalErrorId(value) ?? randomUUID()
}

function readHeader(headers: unknown, name: string): string | undefined {
    if (headers === null || headers === undefined) {
        return undefined
    }

    if (typeof headers === 'object') {
        const getter = (headers as { get?: unknown }).get
        if (typeof getter === 'function') {
            const value = (headers as { get(name: string): unknown }).get(name)
            if (typeof value === 'string') {
                return value
            }
        }

        const record = headers as Record<string, unknown>
        const lowerName = name.toLowerCase()
        const value =
            record[name] ??
            record[lowerName] ??
            Object.entries(record).find(
                ([key]) => key.toLowerCase() === lowerName
            )?.[1]
        if (typeof value === 'string') {
            return value
        }
        if (Array.isArray(value)) {
            return value.find(
                (entry): entry is string => typeof entry === 'string'
            )
        }
    }

    return undefined
}

function pathFromUrl(url: string | URL | undefined): string {
    if (url instanceof URL) {
        return `${url.pathname}${url.search}`
    }
    return typeof url === 'string' ? url : ''
}

function methodOf(method: string | undefined): string {
    return typeof method === 'string' && method.trim() !== ''
        ? method.trim()
        : 'UNKNOWN'
}

export type InternalErrorRequestContextInput = {
    headers?: unknown
    method?: string
    url?: string | URL
    route?: string
    ip?: string
    userAgent?: string
    requestId?: string
    correlationId?: string
}

export function buildInternalErrorRequestContext(
    input: InternalErrorRequestContextInput
): InternalErrorRequestContext {
    const headerRequestId = sanitizeInternalErrorId(
        readHeader(input.headers, 'x-request-id')
    )
    const headerCorrelationId = sanitizeInternalErrorId(
        readHeader(input.headers, 'x-correlation-id')
    )
    const providedRequestId =
        sanitizeInternalErrorId(input.requestId) ?? headerRequestId
    const providedCorrelationId =
        sanitizeInternalErrorId(input.correlationId) ?? headerCorrelationId
    const correlationId =
        providedCorrelationId ?? providedRequestId ?? randomUUID()
    const requestId = providedRequestId ?? correlationId
    const userAgent = input.userAgent ?? readHeader(input.headers, 'user-agent')
    const route = input.route

    return {
        requestId,
        correlationId,
        method: methodOf(input.method),
        path: pathFromUrl(input.url),
        ...(route === undefined ? {} : { route }),
        ...(input.ip === undefined ? {} : { ip: input.ip }),
        ...(userAgent === undefined ? {} : { userAgent }),
    }
}

function readRequestPath(req: IncomingMessage): string {
    const record = req as IncomingMessage & { originalUrl?: unknown }
    if (
        typeof record.originalUrl === 'string' &&
        record.originalUrl.length > 0
    ) {
        return record.originalUrl
    }
    return typeof req.url === 'string' ? req.url : ''
}

export function setInternalErrorRequestContext(
    req: IncomingMessage,
    context: InternalErrorRequestContext
): void {
    ;(req as RequestWithInternalErrorContext)[INTERNAL_ERROR_CONTEXT_KEY] =
        context
}

export function getInternalErrorRequestContext(
    req: IncomingMessage
): InternalErrorRequestContext | undefined {
    return (req as RequestWithInternalErrorContext)[INTERNAL_ERROR_CONTEXT_KEY]
}

export function ensureInternalErrorRequestContext(
    req: IncomingMessage
): InternalErrorRequestContext {
    const existing = getInternalErrorRequestContext(req)
    if (existing !== undefined) {
        const correlationId =
            sanitizeInternalErrorId(existing.correlationId) ??
            sanitizeInternalErrorId(existing.requestId) ??
            sanitizeInternalErrorId(
                readHeader(req.headers, 'x-correlation-id')
            ) ??
            sanitizeInternalErrorId(readHeader(req.headers, 'x-request-id')) ??
            randomUUID()
        const requestId =
            sanitizeInternalErrorId(existing.requestId) ?? correlationId
        if (
            existing.correlationId === correlationId &&
            existing.requestId === requestId
        ) {
            return existing
        }

        const enriched: InternalErrorRequestContext = {
            ...existing,
            requestId,
            correlationId,
        }
        setInternalErrorRequestContext(req, enriched)
        return enriched
    }

    const record = req as IncomingMessage & { ip?: unknown }
    const context = buildInternalErrorRequestContext({
        headers: req.headers,
        method: req.method,
        url: readRequestPath(req),
        ...(typeof record.ip === 'string' ? { ip: record.ip } : {}),
    })
    setInternalErrorRequestContext(req, context)
    return context
}
