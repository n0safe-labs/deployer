import type { LogDrainFilter, LogDrainLevel } from '@deployer/runtime-contracts'
import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'
import {
    UnsafeNotificationTarget,
    assertSafeNotificationUrl,
} from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import type { LogDrainRecord, LogDrainRecordFilter } from './log-drain.types'

/** Invalid drain configuration. `reason` is safe to return to an administrator. */
export class LogDrainValidationError extends Error {
    constructor(readonly reason: string) {
        super(reason)
        this.name = 'LogDrainValidationError'
    }
}

/** A drain or delivery row that does not exist. */
export class LogDrainNotFoundError extends Error {
    constructor(readonly id: string) {
        super(`Log drain '${id}' not found`)
        this.name = 'LogDrainNotFoundError'
    }
}

const LEVEL_RANK: Record<LogDrainLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
}

export const LOG_DRAIN_RESERVED_HEADERS: ReadonlySet<string> = new Set([
    'host',
    'connection',
    'content-length',
    'transfer-encoding',
    'upgrade',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
])

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/

/**
 * Validate and normalize custom headers.
 *
 * The transport owns framing and hop-by-hop headers, so a drain may not store one.
 * Values may not contain CR/LF: a stored newline would let a header inject a second
 * one. The returned object keeps the administrator's casing and collapses
 * case-insensitive duplicates (last write wins), the same rule HTTP itself uses.
 */
export function sanitizeLogDrainHeaders(
    raw: Readonly<Record<string, string>> | null | undefined
): Record<string, string> | null {
    if (raw === null || raw === undefined) return null
    const deduped = new Map<string, { name: string; value: string }>()
    for (const [name, value] of Object.entries(raw)) {
        const header = name.trim()
        if (header === '' || !HEADER_NAME.test(header))
            throw new LogDrainValidationError(
                `Header name '${name}' is not valid`
            )
        if (LOG_DRAIN_RESERVED_HEADERS.has(header.toLowerCase()))
            throw new LogDrainValidationError(
                `Header '${header}' is set by the transport and cannot be configured`
            )
        if (/[\r\n]/.test(value))
            throw new LogDrainValidationError(
                `Header '${header}' may not contain a line break`
            )
        // Last write wins, case-insensitively, like HTTP itself.
        deduped.set(header.toLowerCase(), { name: header, value })
    }
    if (deduped.size > 32)
        throw new LogDrainValidationError(
            'At most 32 custom headers are allowed'
        )
    if (deduped.size === 0) return null
    return Object.fromEntries(
        [...deduped.values()].map((entry) => [entry.name, entry.value])
    )
}

/**
 * Validate a destination with the platform's existing SSRF guard.
 *
 * The drain accepts http(s) (a self-hosted Loki/OTLP collector is often plain http) but
 * no other scheme, no embedded credentials, and no loopback/private/link-local/metadata
 * address after resolution. The same guard runs again at send time, so a DNS change
 * after save is refused rather than followed.
 */
export async function validateLogDrainUrl(
    raw: string,
    options: TargetGuardOptions = {}
): Promise<string> {
    const value = raw.trim()
    if (value === '') throw new LogDrainValidationError('Enter a URL')
    try {
        const url = await assertSafeNotificationUrl(value, {
            allowInsecure: true,
            ...options,
        })
        return url.toString()
    } catch (error) {
        if (error instanceof UnsafeNotificationTarget) {
            throw new LogDrainValidationError(
                error.message.replace(
                    /^Notification target/,
                    'Log drain target'
                )
            )
        }
        throw new LogDrainValidationError(
            error instanceof Error ? error.message : 'Invalid URL'
        )
    }
}

export function normalizeLogDrainFilter(
    input: Partial<LogDrainRecordFilter> | null | undefined
): LogDrainRecordFilter {
    const environment = input?.environment?.trim()
    const textPattern = input?.textPattern?.trim()
    const source = input?.source?.trim().toLowerCase()
    const stream = input?.stream?.trim().toLowerCase()
    return {
        projectId: input?.projectId ?? null,
        serviceId: input?.serviceId ?? null,
        environment:
            environment === undefined || environment === ''
                ? null
                : environment,
        minLevel: input?.minLevel ?? 'info',
        textPattern:
            textPattern === undefined || textPattern === ''
                ? null
                : textPattern,
        ...(source === undefined || source === '' ? {} : { source }),
        ...(stream === undefined || stream === '' ? {} : { stream }),
    }
}

function searchableText(record: LogDrainRecord): string {
    return [
        record.message,
        record.serviceName,
        record.environment,
        record.level,
        record.phase,
        record.step,
        record.stage,
        record.source ?? null,
        record.stream ?? null,
    ]
        .filter((value): value is string => value !== null && value !== '')
        .join(' ')
        .toLowerCase()
}

/** Does one line pass a drain's saved filters? Every set filter must match (AND). */
export function matchesLogDrainFilters(
    record: LogDrainRecord,
    filters: LogDrainFilter | LogDrainRecordFilter
): boolean {
    if (filters.projectId !== null && record.projectId !== filters.projectId)
        return false
    if (filters.serviceId !== null && record.serviceId !== filters.serviceId)
        return false
    const extended = filters as LogDrainRecordFilter
    if (
        extended.source !== undefined &&
        extended.source !== null &&
        (record.source === undefined ||
            record.source === null ||
            record.source.toLowerCase() !== extended.source.toLowerCase())
    )
        return false
    if (
        extended.stream !== undefined &&
        extended.stream !== null &&
        (record.stream === undefined ||
            record.stream === null ||
            record.stream.toLowerCase() !== extended.stream.toLowerCase())
    )
        return false
    if (
        filters.environment !== null &&
        (record.environment === null ||
            record.environment.toLowerCase() !==
                filters.environment.toLowerCase())
    )
        return false
    if (LEVEL_RANK[record.level] < LEVEL_RANK[filters.minLevel]) return false
    if (
        filters.textPattern !== null &&
        !searchableText(record).includes(filters.textPattern.toLowerCase())
    )
        return false
    return true
}

/**
 * Secret-shaped values that must not leave the platform.
 *
 * This is a conservative net for the common credential shapes an application prints
 * (bearer headers, `password=…`, cloud keys, private keys, credentials in URLs). It is
 * not a guarantee for arbitrary custom secret formats; a service that prints its own
 * opaque secret without a recognisable key cannot be redacted here. Known drain
 * secrets are replaced separately so the drain's own token never appears in its
 * payload even if a line contains it.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    /\b(password|passwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret|authorization)\b\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
    /\bsk-[A-Za-z0-9]{20,}\b/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    /\/\/[^/\s:@]+:[^/\s@]+@/g,
]

const KNOWN_SECRET_MIN_LENGTH = 4

/** Replace secret-shaped substrings and every known value (the drain's own token/headers). */
export function redactLogLine(
    line: string,
    knownSecrets: readonly string[] = []
): string {
    let redacted = line
    for (const pattern of SECRET_PATTERNS) {
        redacted = redacted.replace(pattern, (match, group?: string) =>
            group !== undefined ? `${group} ***` : '***'
        )
    }
    for (const secret of knownSecrets) {
        if (secret.length < KNOWN_SECRET_MIN_LENGTH) continue
        redacted = redacted.split(secret).join('***')
    }
    return redacted
}

/** The values a drain itself must never echo back in a payload. */
export function knownSecretsOf(drain: {
    readonly token: string | null
    readonly headers: Readonly<Record<string, string>> | null
}): string[] {
    return [
        ...(drain.token === null ? [] : [drain.token]),
        ...Object.values(drain.headers ?? {}),
    ].filter((value) => value.length >= KNOWN_SECRET_MIN_LENGTH)
}

/** The part of a drain that an error row must never disclose. */
export type LogDrainErrorTarget = {
    readonly url: string
    readonly token: string | null
    readonly headers: Readonly<Record<string, string>> | null
}

function escaped(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Every literal spelling of the target URL that could be echoed by a receiver or
 * a transport error: the full URL, host, path and query, plus embedded credentials.
 */
export function targetUrlSecretsOf(url: string): string[] {
    const values = new Set<string>()
    const add = (value: string | undefined | null) => {
        const trimmed = value?.trim()
        if (trimmed !== undefined && trimmed !== '') values.add(trimmed)
    }
    add(url)
    try {
        const parsed = new URL(url)
        add(parsed.href)
        add(parsed.origin)
        add(parsed.host)
        add(parsed.hostname)
        add(parsed.pathname === '/' ? undefined : parsed.pathname)
        add(parsed.search)
        add(parsed.search.slice(1))
        add(parsed.hash)
        add(parsed.hash.slice(1))
        for (const [, queryValue] of parsed.searchParams) add(queryValue)
        add(parsed.username)
        add(parsed.password)
    } catch {
        // A malformed legacy URL is still redacted literally above.
    }
    return [...values].sort((left, right) => right.length - left.length)
}

export const MAX_LOG_DRAIN_ERROR_CHARS = 300

/**
 * Redact and bound a delivery error.
 *
 * This runs on both sides of the sender boundary (and again in the dispatcher),
 * so a stored delivery row can never contain the target URL/host/path/query,
 * the drain token, any configured header value or a secret-shaped response body.
 * Configured header values are redacted at every length here (even values shorter
 * than the payload redactor's 4-char heuristic).
 */
export function redactLogDrainError(
    value: string,
    drain: LogDrainErrorTarget
): string {
    let redacted = redactLogLine(value, knownSecretsOf(drain))
    const secrets = new Set<string>([
        ...targetUrlSecretsOf(drain.url),
        ...(drain.token === null || drain.token === '' ? [] : [drain.token]),
        ...Object.values(drain.headers ?? {}).filter(
            (headerValue) => headerValue !== ''
        ),
    ])
    const ordered = [...secrets].sort(
        (left, right) => right.length - left.length
    )
    for (const secret of ordered) {
        const pattern = new RegExp(escaped(secret), 'gi')
        redacted = redacted.replace(pattern, '***')
    }
    return redacted
}

export function redactAndBoundLogDrainError(
    value: string,
    drain: LogDrainErrorTarget
): string {
    const redacted = redactLogDrainError(value, drain)
    return redacted.length <= MAX_LOG_DRAIN_ERROR_CHARS
        ? redacted
        : `${redacted.slice(0, MAX_LOG_DRAIN_ERROR_CHARS)}…`
}

/**
 * A position in the delivery ledger, encoded as one opaque string.
 *
 * `(createdAt, id)` is the keyset: createdAt alone can collide when two attempts
 * land in the same millisecond, and id alone is random. The pair is total and
 * stable, so a page boundary never skips or repeats a row.
 */
export type LogDrainDeliveryCursor = {
    readonly createdAt: Date
    readonly id: string
}

const DELIVERY_CURSOR_ID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function encodeLogDrainDeliveryCursor(
    cursor: LogDrainDeliveryCursor
): string {
    return `${String(cursor.createdAt.getTime())}.${cursor.id}`
}

/** The position, or null for anything the client did not receive from us. */
export function decodeLogDrainDeliveryCursor(
    cursor: string
): LogDrainDeliveryCursor | null {
    const dot = cursor.indexOf('.')
    if (dot <= 0 || dot === cursor.length - 1) return null
    const at = Number(cursor.slice(0, dot))
    const id = cursor.slice(dot + 1)
    if (!Number.isFinite(at) || !DELIVERY_CURSOR_ID.test(id)) return null
    const createdAt = new Date(at)
    if (Number.isNaN(createdAt.getTime())) return null
    return { createdAt, id }
}

/** Redact and bound one line for an outbound payload. */
export const MAX_OUTBOUND_MESSAGE_BYTES = 32 * 1024

export function outboundMessage(
    record: LogDrainRecord,
    knownSecrets: readonly string[]
): string {
    const redacted = redactLogLine(record.message, knownSecrets)
    const bytes = Buffer.byteLength(redacted, 'utf8')
    if (bytes <= MAX_OUTBOUND_MESSAGE_BYTES) return redacted
    const cut = Buffer.from(redacted, 'utf8')
        .subarray(0, MAX_OUTBOUND_MESSAGE_BYTES)
        .toString('utf8')
    return `${cut}… [truncated]`
}
