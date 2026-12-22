import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import {
    INBOUND_WEBHOOK_DEFAULT_MAX_PAYLOAD_BYTES,
    INBOUND_WEBHOOK_DEFAULT_RATE_LIMIT,
    INBOUND_WEBHOOK_MAX_EVENT_TYPES,
    INBOUND_WEBHOOK_MAX_PAYLOAD_BYTES,
    INBOUND_WEBHOOK_MAX_PATTERN_LENGTH,
    INBOUND_WEBHOOK_MAX_RATE_LIMIT,
    INBOUND_WEBHOOK_MIN_PAYLOAD_BYTES,
    INBOUND_WEBHOOK_MIN_RATE_LIMIT,
    type InboundWebhookAuthMode,
    type InboundWebhookEventStatus,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'

/** Replay window for `x-deployer-timestamp`: ±300 seconds around server time. */
export const INBOUND_WEBHOOK_REPLAY_WINDOW_SECONDS = 300
export const INBOUND_WEBHOOK_SECRET_MIN = 16
export const INBOUND_WEBHOOK_SECRET_MAX = 256
export const INBOUND_WEBHOOK_MAX_IDEMPOTENCY_KEY = 200
export const INBOUND_WEBHOOK_MAX_EVENT_TYPE = 200
export const INBOUND_WEBHOOK_DEFAULT_MAX_ATTEMPTS = 3
export const INBOUND_WEBHOOK_DEFAULT_LEASE_MS = 60_000
export const INBOUND_WEBHOOK_MAX_BATCH = 25

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EVENT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/
const EVENT_PATTERN = /^(?:\*|[A-Za-z0-9][A-Za-z0-9_.:-]{0,198}\*?)$/
const TIMESTAMP_PATTERN = /^\d{1,12}$/
const SECRET_KEY =
    /(secret|token|password|passwd|authorization|cookie|credential|api[-_]?key|private[-_]?key|session)/i
const REDACTED = '[redacted]'

export type InboundWebhookHttpResponse = {
    readonly httpStatus: number
    readonly body: Readonly<Record<string, unknown>>
}

export function isInboundWebhookUuid(value: string): boolean {
    return UUID_PATTERN.test(value)
}

export function generateInboundWebhookSecret(): string {
    return randomBytes(32).toString('hex')
}

export type SecretNormalization =
    | { readonly ok: true; readonly secret: string }
    | { readonly ok: false; readonly reason: string }

export function normalizeInboundWebhookSecret(
    raw: string | undefined,
    generate: () => string = generateInboundWebhookSecret
): SecretNormalization {
    if (raw === undefined) return { ok: true, secret: generate() }
    const value = raw.trim()
    if (
        value.length < INBOUND_WEBHOOK_SECRET_MIN ||
        value.length > INBOUND_WEBHOOK_SECRET_MAX
    ) {
        return {
            ok: false,
            reason: `A secret must be between ${String(INBOUND_WEBHOOK_SECRET_MIN)} and ${String(INBOUND_WEBHOOK_SECRET_MAX)} characters.`,
        }
    }
    if (/[\r\n\0]/.test(value)) {
        return {
            ok: false,
            reason: 'A secret may not contain line breaks or NUL characters.',
        }
    }
    return { ok: true, secret: value }
}

export type EventTypesNormalization =
    | { readonly ok: true; readonly eventTypes: string[] }
    | { readonly ok: false; readonly reason: string }

export function normalizeInboundWebhookEventTypes(
    input: readonly string[]
): EventTypesNormalization {
    if (input.length === 0) {
        return {
            ok: false,
            reason: 'Select at least one event type or prefix pattern.',
        }
    }
    if (input.length > INBOUND_WEBHOOK_MAX_EVENT_TYPES) {
        return {
            ok: false,
            reason: `At most ${String(INBOUND_WEBHOOK_MAX_EVENT_TYPES)} event patterns are allowed.`,
        }
    }
    const seen = new Set<string>()
    const out: string[] = []
    for (const raw of input) {
        if (typeof raw !== 'string') {
            return { ok: false, reason: 'Event patterns must be strings.' }
        }
        const value = raw.trim()
        if (
            value.length === 0 ||
            value.length > INBOUND_WEBHOOK_MAX_PATTERN_LENGTH ||
            !EVENT_PATTERN.test(value)
        ) {
            return {
                ok: false,
                reason: `Event pattern '${value.slice(0, 80)}' is invalid; use an exact event name or a bounded prefix ending in *.`,
            }
        }
        if (!seen.has(value)) {
            seen.add(value)
            out.push(value)
        }
    }
    return { ok: true, eventTypes: out }
}

export function normalizeInboundWebhookMaxPayloadBytes(
    value: number | undefined
):
    | { readonly ok: true; readonly value: number }
    | { readonly ok: false; readonly reason: string } {
    if (value === undefined) {
        return { ok: true, value: INBOUND_WEBHOOK_DEFAULT_MAX_PAYLOAD_BYTES }
    }
    if (
        !Number.isInteger(value) ||
        value < INBOUND_WEBHOOK_MIN_PAYLOAD_BYTES ||
        value > INBOUND_WEBHOOK_MAX_PAYLOAD_BYTES
    ) {
        return {
            ok: false,
            reason: `maxPayloadBytes must be an integer between ${String(INBOUND_WEBHOOK_MIN_PAYLOAD_BYTES)} and ${String(INBOUND_WEBHOOK_MAX_PAYLOAD_BYTES)}.`,
        }
    }
    return { ok: true, value }
}

export function normalizeInboundWebhookRateLimit(
    value: number | undefined
):
    | { readonly ok: true; readonly value: number }
    | { readonly ok: false; readonly reason: string } {
    if (value === undefined) {
        return { ok: true, value: INBOUND_WEBHOOK_DEFAULT_RATE_LIMIT }
    }
    if (
        !Number.isInteger(value) ||
        value < INBOUND_WEBHOOK_MIN_RATE_LIMIT ||
        value > INBOUND_WEBHOOK_MAX_RATE_LIMIT
    ) {
        return {
            ok: false,
            reason: `rateLimitPerMinute must be an integer between ${String(INBOUND_WEBHOOK_MIN_RATE_LIMIT)} and ${String(INBOUND_WEBHOOK_MAX_RATE_LIMIT)}.`,
        }
    }
    return { ok: true, value }
}

export type RunbookTriggerConfigNormalization =
    | {
          readonly ok: true
          readonly config: {
              readonly dedupeKey?: string
              readonly reason?: string
          }
      }
    | { readonly ok: false; readonly reason: string }

export function normalizeInboundRunbookTriggerConfig(
    raw: Readonly<Record<string, unknown>> | undefined
): RunbookTriggerConfigNormalization {
    if (raw === undefined) return { ok: true, config: {} }
    const out: { dedupeKey?: string; reason?: string } = {}
    for (const [key, value] of Object.entries(raw)) {
        if (key === 'dedupeKey') {
            if (typeof value !== 'string') {
                return {
                    ok: false,
                    reason: 'runbookTriggerConfig.dedupeKey must be a string.',
                }
            }
            const trimmed = value.trim()
            if (trimmed.length === 0 || trimmed.length > 200) {
                return {
                    ok: false,
                    reason: 'runbookTriggerConfig.dedupeKey must be 1–200 characters.',
                }
            }
            out.dedupeKey = trimmed
            continue
        }
        if (key === 'reason') {
            if (typeof value !== 'string') {
                return {
                    ok: false,
                    reason: 'runbookTriggerConfig.reason must be a string.',
                }
            }
            const trimmed = value.trim()
            if (trimmed.length === 0 || trimmed.length > 2_000) {
                return {
                    ok: false,
                    reason: 'runbookTriggerConfig.reason must be 1–2000 characters.',
                }
            }
            out.reason = trimmed
            continue
        }
        return {
            ok: false,
            reason: `runbookTriggerConfig.${key} is not a supported setting.`,
        }
    }
    return { ok: true, config: out }
}

export function constantTimeEqualText(left: string, right: string): boolean {
    const first = Buffer.from(left)
    const second = Buffer.from(right)
    return first.length === second.length && timingSafeEqual(first, second)
}

export function inboundWebhookSignatureInput(
    timestamp: string,
    rawBody: Buffer | string
): string {
    const body =
        typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8')
    return `${timestamp}.${body}`
}

/** `x-deployer-signature` value: `sha256=<hex>` over `${timestamp}.${rawBody}`. */
export function signInboundWebhookBody(input: {
    readonly secret: string
    readonly timestamp: string
    readonly rawBody: Buffer | string
}): string {
    const digest = createHmac('sha256', input.secret)
        .update(inboundWebhookSignatureInput(input.timestamp, input.rawBody))
        .digest('hex')
    return `sha256=${digest}`
}

export function verifyInboundWebhookSignature(input: {
    readonly secret: string
    readonly signature: string
    readonly timestamp: string
    readonly rawBody: Buffer | string
}): boolean {
    const expected = signInboundWebhookBody(input)
    return constantTimeEqualText(expected, input.signature.trim())
}

export function isValidInboundWebhookTimestamp(
    timestamp: string | undefined,
    nowMs: number,
    windowSeconds: number = INBOUND_WEBHOOK_REPLAY_WINDOW_SECONDS
): boolean {
    if (typeof timestamp !== 'string') return false
    const value = timestamp.trim()
    if (!TIMESTAMP_PATTERN.test(value)) return false
    const seconds = Number(value)
    if (!Number.isFinite(seconds)) return false
    const nowSeconds = Math.floor(nowMs / 1_000)
    return Math.abs(nowSeconds - seconds) <= windowSeconds
}

/** Verify current secret, or previous secret only while its grace has not expired. */
export function verifyInboundWebhookWithRotation(input: {
    readonly secret: string
    readonly previousSecret: string | null
    readonly previousSecretExpiresAt: Date | null
    readonly signature: string
    readonly timestamp: string
    readonly rawBody: Buffer | string
    readonly nowMs: number
}): boolean {
    if (
        verifyInboundWebhookSignature({
            secret: input.secret,
            signature: input.signature,
            timestamp: input.timestamp,
            rawBody: input.rawBody,
        })
    ) {
        return true
    }
    if (
        input.previousSecret === null ||
        input.previousSecretExpiresAt === null ||
        input.previousSecretExpiresAt.getTime() <= input.nowMs
    ) {
        return false
    }
    return verifyInboundWebhookSignature({
        secret: input.previousSecret,
        signature: input.signature,
        timestamp: input.timestamp,
        rawBody: input.rawBody,
    })
}

export function verifyInboundWebhookHmacRequest(input: {
    readonly secret: string
    readonly previousSecret: string | null
    readonly previousSecretExpiresAt: Date | null
    readonly signature: string | undefined
    readonly timestamp: string | undefined
    readonly rawBody: Buffer | string
    readonly nowMs: number
}): boolean {
    if (
        !isValidInboundWebhookTimestamp(input.timestamp, input.nowMs) ||
        typeof input.signature !== 'string' ||
        input.signature.trim() === ''
    ) {
        return false
    }
    return verifyInboundWebhookWithRotation({
        secret: input.secret,
        previousSecret: input.previousSecret,
        previousSecretExpiresAt: input.previousSecretExpiresAt,
        signature: input.signature,
        timestamp: (input.timestamp ?? '').trim(),
        rawBody: input.rawBody,
        nowMs: input.nowMs,
    })
}

export function extractInboundWebhookBearerToken(input: {
    readonly authorization?: string | undefined
    readonly xWebhookSecret?: string | undefined
}): string | null {
    if (typeof input.authorization === 'string') {
        const match = /^Bearer\s+(.+)$/i.exec(input.authorization.trim())
        if (match?.[1] !== undefined && match[1].trim() !== '') {
            return match[1].trim()
        }
    }
    if (typeof input.xWebhookSecret === 'string') {
        const value = input.xWebhookSecret.trim()
        if (value !== '') return value
    }
    return null
}

export function verifyInboundWebhookBearerToken(input: {
    readonly secret: string
    readonly previousSecret: string | null
    readonly previousSecretExpiresAt: Date | null
    readonly token: string | null
    readonly nowMs: number
}): boolean {
    if (input.token === null || input.token === '') return false
    if (constantTimeEqualText(input.secret, input.token)) return true
    if (
        input.previousSecret === null ||
        input.previousSecretExpiresAt === null ||
        input.previousSecretExpiresAt.getTime() <= input.nowMs
    ) {
        return false
    }
    return constantTimeEqualText(input.previousSecret, input.token)
}

export type JsonObjectParse =
    | { readonly ok: true; readonly value: Record<string, unknown> }
    | { readonly ok: false; readonly reason: string }

export function parseInboundWebhookJsonObject(
    rawBody: Buffer | string
): JsonObjectParse {
    const text =
        typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8')
    let parsed: unknown
    try {
        parsed = JSON.parse(text)
    } catch {
        return { ok: false, reason: 'request body is not valid JSON' }
    }
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
    ) {
        return { ok: false, reason: 'request body must be a JSON object' }
    }
    return { ok: true, value: parsed as Record<string, unknown> }
}

export function headerValueOf(
    headers: Readonly<Record<string, string | string[] | undefined>>,
    name: string
): string | undefined {
    const lower = name.toLowerCase()
    let value: string | string[] | undefined
    for (const [key, entry] of Object.entries(headers)) {
        if (key.toLowerCase() === lower) {
            value = entry
            break
        }
    }
    if (typeof value === 'string') return value
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
    return undefined
}

export function normalizeInboundEventType(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (
        trimmed.length === 0 ||
        trimmed.length > INBOUND_WEBHOOK_MAX_EVENT_TYPE ||
        !EVENT_NAME_PATTERN.test(trimmed)
    ) {
        return null
    }
    return trimmed
}

export function extractInboundWebhookEventType(
    payload: Readonly<Record<string, unknown>>,
    headerEvent: string | undefined
): string | null {
    if (typeof headerEvent === 'string' && headerEvent.trim() !== '') {
        return normalizeInboundEventType(headerEvent)
    }
    return (
        normalizeInboundEventType(payload.eventType) ??
        normalizeInboundEventType(payload.type)
    )
}

export type IdempotencyKeyNormalization =
    { readonly ok: true; readonly key: string | null } | { readonly ok: false }

export function normalizeInboundIdempotencyKey(
    value: unknown
): IdempotencyKeyNormalization {
    if (value === undefined || value === null || value === '') {
        return { ok: true, key: null }
    }
    if (typeof value !== 'string') return { ok: false }
    const key = value.trim()
    if (key === '') return { ok: true, key: null }
    if (key.length > INBOUND_WEBHOOK_MAX_IDEMPOTENCY_KEY) return { ok: false }
    if (/[\r\n\0]/.test(key)) return { ok: false }
    return { ok: true, key }
}

export function idempotencyKeyFromHeaders(
    headers: Readonly<Record<string, string | string[] | undefined>>
): IdempotencyKeyNormalization {
    for (const name of [
        'idempotency-key',
        'x-idempotency-key',
        'x-deployer-idempotency-key',
    ]) {
        const raw = headerValueOf(headers, name)
        if (raw !== undefined) return normalizeInboundIdempotencyKey(raw)
    }
    return { ok: true, key: null }
}

export function inboundWebhookEventMatches(
    pattern: string,
    eventType: string
): boolean {
    if (pattern === '*') return true
    if (pattern.endsWith('*')) {
        return eventType.startsWith(pattern.slice(0, -1))
    }
    return eventType === pattern
}

export function matchesInboundWebhookEventTypes(
    patterns: readonly string[],
    eventType: string
): boolean {
    return patterns.some((pattern) =>
        inboundWebhookEventMatches(pattern, eventType)
    )
}

export type InboundRedactOptions = {
    readonly maxString?: number
    readonly maxArray?: number
    readonly maxKeys?: number
    readonly maxDepth?: number
}

/** Bounded, redacted JSON-safe copy of an inbound payload. */
export function redactInboundWebhookPayload(
    value: unknown,
    options: InboundRedactOptions = {},
    depth = 0,
    seen = new WeakSet()
): unknown {
    const maxString = options.maxString ?? 4_000
    const maxArray = options.maxArray ?? 100
    const maxKeys = options.maxKeys ?? 100
    const maxDepth = options.maxDepth ?? 6

    if (value === null || value === undefined) return null
    if (typeof value === 'string')
        return value.length <= maxString
            ? value
            : `${value.slice(0, maxString)}…`
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (typeof value === 'boolean') return value
    if (typeof value === 'bigint') return value.toString()
    if (typeof value === 'function' || typeof value === 'symbol') return null
    if (value instanceof Date) return value.toISOString()
    if (depth >= maxDepth) return '[truncated]'

    if (Array.isArray(value)) {
        if (seen.has(value)) return '[cycle]'
        seen.add(value)
        const out = value
            .slice(0, maxArray)
            .map((item) =>
                redactInboundWebhookPayload(item, options, depth + 1, seen)
            )
        seen.delete(value)
        if (value.length > maxArray) out.push('[truncated]')
        return out
    }

    if (typeof value === 'object') {
        if (seen.has(value)) return '[cycle]'
        seen.add(value)
        const entries = Object.entries(value as Record<string, unknown>)
        const out: Record<string, unknown> = {}
        for (const [key, item] of entries.slice(0, maxKeys)) {
            if (key === '__proto__' || key === 'constructor') {
                out[key] = REDACTED
                continue
            }
            out[key] = SECRET_KEY.test(key)
                ? REDACTED
                : redactInboundWebhookPayload(item, options, depth + 1, seen)
        }
        if (entries.length > maxKeys) out._truncatedKeys = true
        seen.delete(value)
        return out
    }
    return null
}

/** Single-line bounded error text with obvious secret assignments masked. */
export function redactInboundWebhookError(value: string, max = 300): string {
    const line = value.replace(/\s+/g, ' ').trim()
    const bounded = line.length <= max ? line : `${line.slice(0, max)}…`
    return bounded.replace(
        /((?:secret|token|password|authorization|cookie|api[-_]?key)\s*[:=]\s*)\S+/gi,
        `$1${REDACTED}`
    )
}

export function inboundWebhookErrorResponse(
    httpStatus: number,
    code: string,
    message: string,
    extra: Readonly<Record<string, unknown>> = {}
): InboundWebhookHttpResponse {
    return {
        httpStatus,
        body: { accepted: false, code, message, ...extra },
    }
}

export type InboundWebhookResponseEvent = {
    readonly id: string
    readonly endpointId: string
    readonly eventType: string
    readonly status: InboundWebhookEventStatus
    readonly matchedRunbookId: string | null
    readonly runbookRunId: string | null
    readonly error: string | null
}

/**
 * The single public receiver response shape. It never includes the payload, a
 * secret, the organization id or internal lease fields.
 */
export function inboundWebhookResponseForEvent(
    event: InboundWebhookResponseEvent,
    duplicate: boolean
): InboundWebhookHttpResponse {
    const common = {
        eventId: event.id,
        endpointId: event.endpointId,
        eventType: event.eventType,
        status: event.status,
        duplicate,
    }
    switch (event.status) {
        case 'triggered':
            return {
                httpStatus: 200,
                body: {
                    ...common,
                    accepted: true,
                    matched: true,
                    runbookId: event.matchedRunbookId,
                    runbookRunId: event.runbookRunId,
                },
            }
        case 'verified':
            return {
                httpStatus: 200,
                body: {
                    ...common,
                    accepted: true,
                    matched: true,
                    runbookId: event.matchedRunbookId,
                    runbookRunId: null,
                },
            }
        case 'unmatched':
            return {
                httpStatus: 202,
                body: { ...common, accepted: true, matched: false },
            }
        case 'received':
            return {
                httpStatus: 202,
                body: { ...common, accepted: true, pending: true },
            }
        case 'duplicate':
            return {
                httpStatus: 200,
                body: { ...common, accepted: true, duplicate: true },
            }
        case 'trigger_failed':
            return {
                httpStatus: 502,
                body: {
                    ...common,
                    accepted: false,
                    code: 'inbound_webhook_trigger_failed',
                    matched: true,
                    runbookId: event.matchedRunbookId,
                    runbookRunId: null,
                    error: event.error,
                },
            }
        case 'rate_limited':
            return {
                httpStatus: 429,
                body: {
                    ...common,
                    accepted: false,
                    code: 'inbound_webhook_rate_limited',
                    error: event.error,
                },
            }
        case 'rejected':
            return {
                httpStatus: 400,
                body: {
                    ...common,
                    accepted: false,
                    code: 'inbound_webhook_rejected',
                    error: event.error,
                },
            }
    }
}

export function normalizeInboundAuthMode(
    value: InboundWebhookAuthMode
): InboundWebhookAuthMode {
    return value === 'bearer' ? 'bearer' : 'hmac_sha256'
}

export function resolveInboundTriggerDedupeKey(
    config: Readonly<Record<string, unknown>>,
    event: { readonly id: string; readonly idempotencyKey: string | null }
): string {
    const configured = config.dedupeKey
    if (typeof configured === 'string' && configured.trim() !== '') {
        return configured.trim().slice(0, 200)
    }
    return (event.idempotencyKey ?? event.id).slice(0, 200)
}

export function resolveInboundTriggerReason(
    config: Readonly<Record<string, unknown>>,
    endpointName: string,
    eventType: string
): string {
    const configured = config.reason
    if (typeof configured === 'string' && configured.trim() !== '') {
        return configured.trim().slice(0, 2_000)
    }
    return `Inbound webhook '${eventType}' on endpoint '${endpointName}'`.slice(
        0,
        2_000
    )
}

export function normalizeInboundSourceIp(
    value: string | null | undefined
): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (trimmed === '') return null
    return trimmed.slice(0, 64)
}

export function inboundWebhookEventStatusLabel(
    status: InboundWebhookEventStatus
): string {
    switch (status) {
        case 'received':
            return 'Received'
        case 'verified':
            return 'Verified'
        case 'duplicate':
            return 'Duplicate'
        case 'rejected':
            return 'Rejected'
        case 'unmatched':
            return 'Unmatched'
        case 'triggered':
            return 'Triggered'
        case 'trigger_failed':
            return 'Trigger failed'
        case 'rate_limited':
            return 'Rate limited'
    }
}
