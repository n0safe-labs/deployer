import type { AccessLogSource } from '@deployer/runtime-app-contracts/modules/access-log/index'

import { parseTraefikAccessLogLine } from '../requests/requests.parser'

import {
    RUNTIME_ACCESS_LOG_MAX_FIELDS,
    RUNTIME_ACCESS_LOG_MAX_LINE_BYTES,
    accessLogFingerprint,
    accessLogStatusClassOf,
    normalizeAccessLogClient,
    normalizeAccessLogHost,
    normalizeAccessLogMethod,
    parseAccessLogBytes,
    parseAccessLogDurationMs,
    parseAccessLogStatus,
    parseAccessLogTimestamp,
    redactAccessLogPath,
    truncateAccessLogText,
    type AccessLogNormalizedEvent,
} from './runtime-app.h05-access-log.rules'

export type AccessLogFormat =
    'auto' | 'json' | 'traefik' | 'k8s' | 'gelf' | 'combined'

export type AccessLogParseOptions = {
    readonly source: AccessLogSource
    readonly format?: AccessLogFormat
    readonly defaultHost?: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | null {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
    if (typeof value === 'number' && Number.isFinite(value))
        return String(value)
    return null
}

function firstText(
    source: Record<string, unknown>,
    keys: readonly string[]
): string | null {
    for (const key of keys) {
        const value = text(source[key])
        if (value !== null) return value
    }
    return null
}

function firstValue(
    source: Record<string, unknown>,
    keys: readonly string[]
): unknown {
    for (const key of keys) {
        if (source[key] !== undefined && source[key] !== null)
            return source[key]
    }
    return undefined
}

function finishEvent(
    input: Omit<AccessLogNormalizedEvent, 'fingerprint' | 'statusClass'> & {
        readonly statusClass?: AccessLogNormalizedEvent['statusClass']
    }
): AccessLogNormalizedEvent {
    const event = {
        ...input,
        statusClass: input.statusClass ?? accessLogStatusClassOf(input.status),
    }
    return { ...event, fingerprint: accessLogFingerprint(event) }
}

function boundedFields(record: Record<string, unknown>): boolean {
    // Bounded object walk: never throw on hostile/huge JSON, and reject maps with
    // more than the configured key budget as malformed access records.
    const keys = Object.keys(record)
    return keys.length <= RUNTIME_ACCESS_LOG_MAX_FIELDS
}

function normalizedPathAndHost(
    rawPath: string,
    rawHost: string | null
): { readonly path: string; readonly host: string | null } {
    if (/^https?:\/\//i.test(rawPath)) {
        try {
            const url = new URL(rawPath)
            return {
                path: redactAccessLogPath(
                    `${url.pathname}${url.search}${url.hash}`
                ),
                host: rawHost ?? url.hostname,
            }
        } catch {
            // fall through to literal redaction
        }
    }
    return { path: redactAccessLogPath(rawPath), host: rawHost }
}

function fromTraefik(
    parsed: NonNullable<ReturnType<typeof parseTraefikAccessLogLine>>,
    source: AccessLogSource
): AccessLogNormalizedEvent {
    return finishEvent({
        source,
        occurredAt: parsed.occurredAt,
        method: truncateAccessLogText(parsed.method.toUpperCase(), 16),
        hostname: parsed.host,
        path: redactAccessLogPath(parsed.path),
        status: parsed.status,
        durationMs: parsed.durationMs,
        bytes: parsed.bytes,
        clientAddress: parsed.clientAddress,
        upstream: parsed.service,
        service: parsed.service,
        requestId: parsed.requestId,
        router: parsed.router,
        entryPoint: parsed.entryPoint,
    })
}

function parseJsonAccessLogLine(
    line: string,
    options: AccessLogParseOptions
): AccessLogNormalizedEvent | null {
    let parsed: unknown
    try {
        parsed = JSON.parse(line)
    } catch {
        return null
    }
    if (!isRecord(parsed) || !boundedFields(parsed)) return null
    const format = options.format ?? 'auto'

    const looksTraefik =
        'RequestMethod' in parsed ||
        'RequestHost' in parsed ||
        'RequestPath' in parsed ||
        'DownstreamStatus' in parsed ||
        'StartUTC' in parsed
    if (format === 'traefik' || (format === 'auto' && looksTraefik)) {
        const parsedTraefik = parseTraefikAccessLogLine(line)
        return parsedTraefik === null
            ? null
            : fromTraefik(parsedTraefik, options.source)
    }

    const looksGelf =
        parsed.version === '1.1' ||
        'short_message' in parsed ||
        'full_message' in parsed ||
        Object.keys(parsed).some((key) => key.startsWith('_'))
    if (format === 'gelf' || (format === 'auto' && looksGelf)) {
        return parseGelfRecord(parsed, options)
    }

    const looksKubernetes =
        'start_time' in parsed ||
        'downstream_remote_address' in parsed ||
        'upstream_cluster' in parsed ||
        'response_code' in parsed ||
        'request_duration_ms' in parsed ||
        'authority' in parsed
    if (format === 'k8s' || (format === 'auto' && looksKubernetes)) {
        return parseKubernetesRecord(parsed, options)
    }
    return parseGenericRecord(parsed, options)
}

function parseGenericRecord(
    parsed: Record<string, unknown>,
    options: AccessLogParseOptions
): AccessLogNormalizedEvent | null {
    const occurredAt = parseAccessLogTimestamp(
        firstValue(parsed, [
            'timestamp',
            'time',
            'ts',
            'start_time',
            'StartUTC',
            'StartLocal',
            'date',
        ])
    )
    const rawMethod = firstText(parsed, [
        'method',
        'requestMethod',
        'request_method',
        'http_method',
    ])
    const rawPath = firstText(parsed, [
        'path',
        'url',
        'uri',
        'requestPath',
        'request_uri',
    ])
    const rawHost = firstText(parsed, [
        'host',
        'hostname',
        'authority',
        'requestHost',
        'request_host',
        ':authority',
    ])
    const status = parseAccessLogStatus(
        firstValue(parsed, [
            'status',
            'statusCode',
            'status_code',
            'response_code',
            'responseCode',
            'downstream_status',
        ])
    )
    if (occurredAt === null || rawMethod === null || rawPath === null) {
        return null
    }
    const method = normalizeAccessLogMethod(rawMethod)
    const resolved = normalizedPathAndHost(rawPath, rawHost)
    const hostname =
        resolved.host === null ? null : normalizeAccessLogHost(resolved.host)
    if (method === null || hostname === null || status === null) return null
    const upstream = firstText(parsed, [
        'upstream',
        'upstream_cluster',
        'service',
        'upstream_service',
    ])
    return finishEvent({
        source: options.source,
        occurredAt,
        method,
        hostname,
        path: resolved.path,
        status,
        durationMs: parseAccessLogDurationMs(
            firstValue(parsed, [
                'durationMs',
                'duration_ms',
                'duration',
                'latency',
                'request_duration_ms',
            ])
        ),
        bytes: parseAccessLogBytes(
            firstValue(parsed, [
                'bytes',
                'bytesSent',
                'bytes_sent',
                'size',
                'response_size',
                'bytes_received',
                'content_length',
            ])
        ),
        clientAddress: normalizeAccessLogClient(
            firstValue(parsed, [
                'client',
                'remoteAddr',
                'remote_address',
                'ip',
                'clientAddress',
                'client_address',
                'downstream_remote_address',
                'x_forwarded_for',
            ])
        ),
        upstream,
        service: firstText(parsed, ['service', 'upstream_service']) ?? upstream,
        requestId: truncateOptional(
            firstText(parsed, [
                'requestId',
                'request_id',
                'x_request_id',
                'id',
            ]),
            128
        ),
        router: truncateOptional(firstText(parsed, ['router', 'route']), 200),
        entryPoint: truncateOptional(
            firstText(parsed, ['entryPoint', 'entry_point', 'listener']),
            200
        ),
    })
}

function truncateOptional(value: string | null, max: number): string | null {
    return value === null ? null : truncateAccessLogText(value, max)
}

function parseKubernetesRecord(
    parsed: Record<string, unknown>,
    options: AccessLogParseOptions
): AccessLogNormalizedEvent | null {
    const occurredAt = parseAccessLogTimestamp(
        firstValue(parsed, [
            'start_time',
            'timestamp',
            'time',
            'ts',
            'StartUTC',
        ])
    )
    const rawMethod = firstText(parsed, [
        'method',
        'request_method',
        'RequestMethod',
    ])
    const rawPath = firstText(parsed, [
        'path',
        'request_path',
        'uri',
        'url',
        'RequestPath',
    ])
    const rawHost = firstText(parsed, [
        'authority',
        'host',
        'hostname',
        'request_host',
        ':authority',
    ])
    const status = parseAccessLogStatus(
        firstValue(parsed, [
            'response_code',
            'status',
            'statusCode',
            'status_code',
            'responseCode',
        ])
    )
    if (occurredAt === null || rawMethod === null || rawPath === null) {
        return null
    }
    const method = normalizeAccessLogMethod(rawMethod)
    const resolved = normalizedPathAndHost(rawPath, rawHost)
    const hostname =
        resolved.host === null ? null : normalizeAccessLogHost(resolved.host)
    if (method === null || hostname === null || status === null) return null
    const upstream = firstText(parsed, [
        'upstream_cluster',
        'upstream',
        'upstream_service',
        'service',
    ])
    return finishEvent({
        source: options.source,
        occurredAt,
        method,
        hostname,
        path: resolved.path,
        status,
        durationMs: parseAccessLogDurationMs(
            firstValue(parsed, [
                'request_duration_ms',
                'duration_ms',
                'duration',
                'latency',
            ])
        ),
        bytes: parseAccessLogBytes(
            firstValue(parsed, [
                'response_size',
                'bytes_sent',
                'bytes_received',
                'bytes',
                'size',
            ])
        ),
        clientAddress: normalizeAccessLogClient(
            firstValue(parsed, [
                'downstream_remote_address',
                'client',
                'remote_address',
                'x_forwarded_for',
                'ip',
            ])
        ),
        upstream,
        service: firstText(parsed, ['service', 'upstream_service']) ?? upstream,
        requestId: truncateOptional(
            firstText(parsed, [
                'x_request_id',
                'request_id',
                'requestId',
                'request_id_header',
            ]),
            128
        ),
        router: truncateOptional(
            firstText(parsed, ['route', 'router', 'route_name']),
            200
        ),
        entryPoint: truncateOptional(
            firstText(parsed, ['listener', 'entry_point', 'entryPoint']),
            200
        ),
    })
}

function parseGelfRecord(
    parsed: Record<string, unknown>,
    options: AccessLogParseOptions
): AccessLogNormalizedEvent | null {
    const occurredAt = parseAccessLogTimestamp(parsed.timestamp)
    if (occurredAt === null) return null
    const message =
        typeof parsed.full_message === 'string' &&
        parsed.full_message.trim() !== ''
            ? parsed.full_message
            : typeof parsed.short_message === 'string'
              ? parsed.short_message
              : null
    const methodField = firstText(parsed, ['_method', 'method'])
    const pathField = firstText(parsed, ['_path', '_uri', 'path', 'uri'])
    if (methodField === null || pathField === null) {
        if (message !== null) {
            const embedded = parseAccessLogLine(message, {
                ...options,
                format: options.format === 'gelf' ? 'auto' : options.format,
            })
            if (embedded !== null) {
                const host = normalizeAccessLogHost(
                    firstText(parsed, [
                        '_http_host',
                        '_authority',
                        '_host',
                        'host',
                    ]) ?? ''
                )
                const { fingerprint: _embeddedFingerprint, ...rest } = embedded
                return finishEvent({
                    ...rest,
                    source: options.source,
                    hostname:
                        embedded.hostname === 'unknown' && host !== null
                            ? host
                            : embedded.hostname,
                })
            }
        }
        return null
    }
    const status = parseAccessLogStatus(
        firstValue(parsed, ['_status', '_status_code', 'status', 'status_code'])
    )
    const rawHost = firstText(parsed, [
        '_http_host',
        '_authority',
        '_hostname',
        '_host',
        'host',
    ])
    const method = normalizeAccessLogMethod(methodField)
    const resolved = normalizedPathAndHost(pathField, rawHost)
    const hostname =
        resolved.host === null ? null : normalizeAccessLogHost(resolved.host)
    if (method === null || hostname === null || status === null) return null
    const upstream = firstText(parsed, [
        '_upstream',
        '_upstream_cluster',
        'upstream',
    ])
    return finishEvent({
        source: options.source,
        occurredAt,
        method,
        hostname,
        path: resolved.path,
        status,
        durationMs: parseAccessLogDurationMs(
            firstValue(parsed, [
                '_duration_ms',
                '_duration',
                'duration',
                'duration_ms',
            ])
        ),
        bytes: parseAccessLogBytes(
            firstValue(parsed, ['_bytes', '_bytes_sent', 'bytes', 'bytes_sent'])
        ),
        clientAddress: normalizeAccessLogClient(
            firstValue(parsed, [
                '_client',
                '_remote_addr',
                '_client_address',
                'client',
            ])
        ),
        upstream,
        service: firstText(parsed, ['_service', 'service']) ?? upstream,
        requestId: truncateOptional(
            firstText(parsed, ['_request_id', 'request_id', 'requestId']),
            128
        ),
        router: truncateOptional(firstText(parsed, ['_router', 'router']), 200),
        entryPoint: truncateOptional(
            firstText(parsed, ['_entry_point', 'entry_point']),
            200
        ),
    })
}

export function parseCombinedAccessLogLine(
    line: string,
    options: AccessLogParseOptions
): AccessLogNormalizedEvent | null {
    const match =
        /^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"([A-Za-z]+)\s+(\S+)(?:\s+HTTP\/[\d.]+)?"\s+(\d{3})\s+(\d+|-)(?:\s+"[^"]*"\s+"[^"]*")?(?:\s+(\S+))?/.exec(
            line.trim()
        )
    if (match === null) return null
    const occurredAt = parseAccessLogTimestamp(match[2])
    const method = normalizeAccessLogMethod(match[3] ?? '')
    const rawPath = match[4] ?? ''
    const status = parseAccessLogStatus(match[5])
    if (occurredAt === null || method === null || status === null) return null
    const resolved = normalizedPathAndHost(rawPath, null)
    const hostname =
        resolved.host === null
            ? options.defaultHost === undefined ||
              options.defaultHost === null ||
              options.defaultHost.trim() === ''
                ? 'unknown'
                : (normalizeAccessLogHost(options.defaultHost) ?? 'unknown')
            : normalizeAccessLogHost(resolved.host)
    if (hostname === null) return null
    const trailing = match[7]
    const durationMs =
        trailing === undefined
            ? null
            : /^\d+\.\d+$/.test(trailing)
              ? parseAccessLogDurationMs(`${trailing}s`)
              : parseAccessLogDurationMs(trailing)
    const bytesRaw = match[6]
    return finishEvent({
        source: options.source,
        occurredAt,
        method,
        hostname,
        path: resolved.path,
        status,
        durationMs,
        bytes: bytesRaw === '-' ? null : parseAccessLogBytes(bytesRaw),
        clientAddress: normalizeAccessLogClient(match[1]),
        upstream: null,
        service: null,
        requestId: null,
        router: null,
        entryPoint: null,
    })
}

/** Parse one line from any supported access-log format; null = skipped/malformed. */
export function parseAccessLogLine(
    line: string,
    options: AccessLogParseOptions
): AccessLogNormalizedEvent | null {
    try {
        if (typeof line !== 'string') return null
        const trimmed = line.replace(/\r$/, '').trim()
        if (trimmed === '') return null
        if (
            Buffer.byteLength(trimmed, 'utf8') >
            RUNTIME_ACCESS_LOG_MAX_LINE_BYTES
        ) {
            return null
        }
        const format = options.format ?? 'auto'
        if (format === 'combined') {
            return parseCombinedAccessLogLine(trimmed, options)
        }
        if (trimmed.startsWith('{')) {
            return parseJsonAccessLogLine(trimmed, options)
        }
        if (
            format === 'json' ||
            format === 'traefik' ||
            format === 'gelf' ||
            format === 'k8s'
        ) {
            return null
        }
        return parseCombinedAccessLogLine(trimmed, options)
    } catch {
        return null
    }
}

export type AccessLogLineBatch = {
    readonly events: AccessLogNormalizedEvent[]
    readonly parsed: number
    readonly malformed: number
    readonly skipped: number
    readonly bytesRead: number
    readonly truncated: boolean
}

/** Bounded batch parser: never throws, caps lines and bytes. */
export function parseAccessLogLines(input: {
    readonly lines: readonly string[]
    readonly options: AccessLogParseOptions
    readonly maxLines?: number
    readonly maxBytes?: number
}): AccessLogLineBatch {
    const maxLines = Math.max(1, input.maxLines ?? 2_000)
    const maxBytes = Math.max(1, input.maxBytes ?? 1_048_576)
    const events: AccessLogNormalizedEvent[] = []
    let malformed = 0
    let skipped = 0
    let bytesRead = 0
    let truncated = false
    let processed = 0
    for (const rawLine of input.lines) {
        if (processed >= maxLines) {
            truncated = true
            break
        }
        const line = rawLine.replace(/\r$/, '')
        const lineBytes = Buffer.byteLength(line, 'utf8')
        if (lineBytes > RUNTIME_ACCESS_LOG_MAX_LINE_BYTES) {
            skipped += 1
            continue
        }
        if (bytesRead + lineBytes > maxBytes) {
            truncated = true
            break
        }
        bytesRead += lineBytes
        processed += 1
        if (line.trim() === '') {
            skipped += 1
            continue
        }
        const event = parseAccessLogLine(line, input.options)
        if (event === null) malformed += 1
        else events.push(event)
    }
    return {
        events,
        parsed: events.length,
        malformed,
        skipped,
        bytesRead,
        truncated,
    }
}
