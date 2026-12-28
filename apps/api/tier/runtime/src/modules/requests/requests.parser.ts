import { createHash } from 'node:crypto'

import { isRecord } from '@n0safe-labs/type-guards'

import { captureOfAccessLogRecord } from './requests.capture'
import { statusClassOf } from './requests.types'

import type { ParsedRequestEvent } from './requests.types'

/** A path that carries a token is a credential, even when it is not in the query. */
const JWT_SEGMENT =
    /\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
const JSESSIONID = /;jsessionid=[^/?#]*/gi
const MAX_PATH = 512
const MAX_USER_AGENT = 512
const MAX_HEADER_NAME_VALUE = 200
const MAX_REQUEST_ID = 128

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

function numberValue(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
    }
    return null
}

function firstNumber(
    source: Record<string, unknown>,
    ...keys: string[]
): number | null {
    for (const key of keys) {
        const value = numberValue(source[key])
        if (value !== null) return value
    }
    return null
}

function firstText(
    source: Record<string, unknown>,
    ...keys: string[]
): string | null {
    for (const key of keys) {
        const value = text(source[key])
        if (value !== null) return value
    }
    return null
}

/** A header as Traefik's access log emits it (`request_User-Agent`) or in `RequestHeaders`. */
function headerValue(
    source: Record<string, unknown>,
    name: string
): string | null {
    const direct = firstText(
        source,
        `request_${name}`,
        `request_${name.toLowerCase()}`,
        name,
        name.toLowerCase()
    )
    if (direct !== null) return direct
    if (!isRecord(source.RequestHeaders)) return null
    const wanted = name.toLowerCase()
    for (const [key, value] of Object.entries(source.RequestHeaders)) {
        if (key.toLowerCase() !== wanted) continue
        if (Array.isArray(value)) return text(value[0])
        return text(value)
    }
    return null
}

function truncate(value: string, max: number): string {
    return value.length <= max ? value : value.slice(0, max)
}

/**
 * Remove the parts of a request target that must never be persisted.
 *
 * Query strings are dropped wholesale: they routinely carry reset tokens, API
 * keys and session material and the console groups by path, not by query. A JWT
 * or servlet session id can also sit in a path segment, so those are redacted
 * rather than stored.
 */
export function redactRequestPath(raw: string): string {
    const withoutQuery = raw.split(/[?#]/, 1)[0] ?? '/'
    const withoutSession = withoutQuery.replace(
        JSESSIONID,
        ';jsessionid=[redacted]'
    )
    const withoutToken = withoutSession.replace(JWT_SEGMENT, '[redacted]')
    const path = withoutToken === '' ? '/' : withoutToken
    return truncate(path, MAX_PATH)
}

/** `example.com:443`, `[::1]:80` and bare IPv6 all reduce to the host. */
export function hostWithoutPort(value: string): string {
    const trimmed = value.trim()
    if (trimmed.startsWith('[')) {
        const end = trimmed.indexOf(']')
        return end > 0 ? trimmed.slice(1, end) : trimmed
    }
    const lastColon = trimmed.lastIndexOf(':')
    if (lastColon > -1 && trimmed.indexOf(':') === lastColon) {
        return trimmed.slice(0, lastColon)
    }
    return trimmed
}

function normalizedHost(value: string): string {
    const host = hostWithoutPort(value).toLowerCase()
    return host.endsWith('.') ? host.slice(0, -1) : host
}

function parseStart(source: Record<string, unknown>): Date | null {
    const value = firstText(source, 'StartUTC', 'StartLocal', 'time')
    if (value === null) return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

/** Traefik reports `Duration` in nanoseconds; the store uses whole milliseconds. */
function durationMs(source: Record<string, unknown>): number | null {
    const nanoseconds = firstNumber(source, 'Duration')
    if (nanoseconds === null || nanoseconds < 0) return null
    return Math.max(0, Math.round(nanoseconds / 1_000_000))
}

function fingerprintOf(event: Omit<ParsedRequestEvent, 'fingerprint'>): string {
    return createHash('sha256')
        .update(
            [
                event.occurredAt.toISOString(),
                event.clientAddress ?? '',
                event.method,
                event.host,
                event.path,
                String(event.status),
                event.durationMs === null ? '' : String(event.durationMs),
                event.bytes === null ? '' : String(event.bytes),
                event.router ?? '',
                event.service ?? '',
                event.requestId ?? '',
            ].join('\u0000')
        )
        .digest('hex')
}

/**
 * Parse one line of Traefik's JSON access log.
 *
 * Returns null for every line that is not an access-log record: ordinary Traefik
 * INFO lines, malformed JSON, records without a method/host/status, and records
 * with an unreadable start time. The caller counts those as ignored, never as a
 * synthetic event.
 */
export function parseTraefikAccessLogLine(
    line: string
): ParsedRequestEvent | null {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) return null

    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed)
    } catch {
        return null
    }
    if (!isRecord(parsed)) return null

    const method = firstText(parsed, 'RequestMethod')
    const rawHost = firstText(parsed, 'RequestHost', 'RequestAddr')
    const rawPath = firstText(parsed, 'RequestPath', 'RequestURI')
    const status = firstNumber(parsed, 'DownstreamStatus', 'OriginStatus')
    const occurredAt = parseStart(parsed)

    if (
        method === null ||
        rawHost === null ||
        rawPath === null ||
        status === null ||
        occurredAt === null
    ) {
        return null
    }
    if (!Number.isInteger(status) || status < 100 || status > 599) {
        return null
    }

    const clientAddress = firstText(parsed, 'ClientHost')
    const clientFromAddr = firstText(parsed, 'ClientAddr')
    const userAgent = headerValue(parsed, 'User-Agent')
    const requestId =
        firstText(parsed, 'RequestID', 'RequestId') ??
        headerValue(parsed, 'X-Request-Id')

    const event = {
        occurredAt,
        method: truncate(method.toUpperCase(), 16),
        host: truncate(normalizedHost(rawHost), 255),
        path: redactRequestPath(rawPath),
        status,
        statusClass: statusClassOf(status),
        durationMs: durationMs(parsed),
        bytes: (() => {
            const bytes = firstNumber(
                parsed,
                'DownstreamContentSize',
                'OriginContentSize'
            )
            return bytes === null || bytes < 0 ? null : Math.floor(bytes)
        })(),
        clientAddress: (() => {
            const value =
                clientAddress ??
                (clientFromAddr === null
                    ? null
                    : hostWithoutPort(clientFromAddr))
            return value === null ? null : truncate(value, 64)
        })(),
        userAgent:
            userAgent === null ? null : truncate(userAgent, MAX_USER_AGENT),
        router: (() => {
            const value = firstText(parsed, 'RouterName')
            return value === null
                ? null
                : truncate(value, MAX_HEADER_NAME_VALUE)
        })(),
        service: (() => {
            const value = firstText(parsed, 'ServiceName')
            return value === null
                ? null
                : truncate(value, MAX_HEADER_NAME_VALUE)
        })(),
        entryPoint: (() => {
            // Traefik's JSON access log uses `entryPointName` (camelCase) in
            // recent releases; older fixtures documented `EntryPointName`.
            const value = firstText(parsed, 'entryPointName', 'EntryPointName')
            return value === null
                ? null
                : truncate(value, MAX_HEADER_NAME_VALUE)
        })(),
        requestId:
            requestId === null ? null : truncate(requestId, MAX_REQUEST_ID),
        capture: captureOfAccessLogRecord(parsed),
    }

    return { ...event, fingerprint: fingerprintOf(event) }
}
