import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import {
    UnsafeNotificationTarget,
    resolveNotificationTarget,
    type ResolvedTargetAddress,
    type TargetGuardOptions,
} from '@deployer/shared/core/modules/notifications/ssrf/ssrf'
import { redactSecrets } from '@deployer/shared/core/modules/secrets/scan'

import { canonicalJson, isRecord, sha256Hex } from './runtime-app.model'
import { redactLogFields, redactLogText } from './runtime-app.observability'

// ─── constants / defaults / limits ──────────────────────────────────────────

export const RUNTIME_APP_WEBHOOK_NAME_MIN_LENGTH = 1
export const RUNTIME_APP_WEBHOOK_NAME_MAX_LENGTH = 100
export const RUNTIME_APP_WEBHOOK_EVENT_FILTERS_MAX = 50
export const RUNTIME_APP_WEBHOOK_EVENT_FILTER_MAX_LENGTH = 120
export const RUNTIME_APP_WEBHOOK_DEFAULT_EVENT_FILTERS = ['*'] as const
export const RUNTIME_APP_WEBHOOK_MAX_BODY_BYTES_MIN = 256
export const RUNTIME_APP_WEBHOOK_MAX_BODY_BYTES_MAX = 1_048_576
export const RUNTIME_APP_WEBHOOK_MAX_BODY_BYTES_DEFAULT = 65_536
export const RUNTIME_APP_WEBHOOK_RATE_LIMIT_MIN = 1
export const RUNTIME_APP_WEBHOOK_RATE_LIMIT_MAX = 10_000
export const RUNTIME_APP_WEBHOOK_RATE_LIMIT_DEFAULT = 60
export const RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_MIN = 100
export const RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_MAX = 60_000
export const RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_DEFAULT = 10_000
export const RUNTIME_APP_WEBHOOK_TIMEOUT_MIN = 100
export const RUNTIME_APP_WEBHOOK_TIMEOUT_MAX = 30_000
export const RUNTIME_APP_WEBHOOK_TIMEOUT_DEFAULT = 10_000
export const RUNTIME_APP_WEBHOOK_MAX_ATTEMPTS_MIN = 1
export const RUNTIME_APP_WEBHOOK_MAX_ATTEMPTS_MAX = 20
export const RUNTIME_APP_WEBHOOK_MAX_ATTEMPTS_DEFAULT = 5
export const RUNTIME_APP_WEBHOOK_BACKOFF_BASE_MIN = 100
export const RUNTIME_APP_WEBHOOK_BACKOFF_BASE_MAX = 60_000
export const RUNTIME_APP_WEBHOOK_BACKOFF_BASE_DEFAULT = 1_000
export const RUNTIME_APP_WEBHOOK_BACKOFF_MAX_MIN = 100
export const RUNTIME_APP_WEBHOOK_BACKOFF_MAX_MAX = 3_600_000
export const RUNTIME_APP_WEBHOOK_BACKOFF_MAX_DEFAULT = 60_000
export const RUNTIME_APP_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS_DEFAULT = 300
export const RUNTIME_APP_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS_MAX = 900
export const RUNTIME_APP_WEBHOOK_URL_MAX_LENGTH = 2048
export const RUNTIME_APP_WEBHOOK_IDEMPOTENCY_KEY_MAX_LENGTH = 200
export const RUNTIME_APP_WEBHOOK_EVENT_ID_MAX_LENGTH = 200
export const RUNTIME_APP_WEBHOOK_ERROR_MAX_LENGTH = 500
export const RUNTIME_APP_WEBHOOK_HEADER_VALUE_MAX_LENGTH = 200
export const RUNTIME_APP_WEBHOOK_LIST_LIMIT_DEFAULT = 50
export const RUNTIME_APP_WEBHOOK_LIST_LIMIT_MAX = 100
export const RUNTIME_APP_WEBHOOK_SECRET_PREFIX = 'whsec_'
export const RUNTIME_APP_WEBHOOK_TOKEN_PREFIX = 'whk_'
export const RUNTIME_APP_WEBHOOK_PUBLIC_PATH_PREFIX = '/app-webhooks/inbound/'
export const RUNTIME_APP_WEBHOOK_SECRET_HEADER = 'x-deployer-webhook-secret'
export const RUNTIME_APP_WEBHOOK_SIGNATURE_HEADER = 'x-deployer-signature'
export const RUNTIME_APP_WEBHOOK_EVENT_HEADER = 'x-deployer-event'
export const RUNTIME_APP_WEBHOOK_EVENT_TYPE_HEADER = 'x-deployer-event-type'
export const RUNTIME_APP_WEBHOOK_EVENT_ID_HEADER = 'x-deployer-event-id'
export const RUNTIME_APP_WEBHOOK_DELIVERY_ID_HEADER = 'x-deployer-delivery-id'
export const RUNTIME_APP_WEBHOOK_FORWARDED_BY_HEADER = 'x-deployer-forwarded-by'
export const RUNTIME_APP_WEBHOOK_FORWARDED_BY = 'deployer-runtime-app'
export const RUNTIME_APP_WEBHOOK_APP_PORT_ENV = 'RUNTIME_APP_WEBHOOK_APP_PORT'
export const RUNTIME_APP_WEBHOOK_APP_PATH_ENV = 'RUNTIME_APP_WEBHOOK_APP_PATH'
export const RUNTIME_APP_WEBHOOK_FORWARD_URL_TEMPLATE_ENV =
    'RUNTIME_APP_WEBHOOK_FORWARD_URL_TEMPLATE'
export const RUNTIME_APP_WEBHOOK_APP_PORT_DEFAULT = 8080
export const RUNTIME_APP_WEBHOOK_APP_PATH_DEFAULT = '/'

export const RUNTIME_APP_WEBHOOK_FORWARD_UNAVAILABLE_CODE =
    'webhook_forward_unavailable'
export const RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_CODE =
    'webhook_forward_timeout'
export const RUNTIME_APP_WEBHOOK_FORWARD_REJECTED_CODE =
    'webhook_forward_rejected'
export const RUNTIME_APP_WEBHOOK_FORWARD_DEPENDENCY = 'app-workload-forward'
export const RUNTIME_APP_WEBHOOK_FORWARD_MANUAL_PATH =
    'Ensure the workload container is running on this node and RUNTIME_APP_WEBHOOK_APP_PORT/RUNTIME_APP_WEBHOOK_FORWARD_URL_TEMPLATE is configured; configure operator ingress fallback.'

export const RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE =
    'webhook_delivery_unavailable'
export const RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY = 'outbound-network'
export const RUNTIME_APP_WEBHOOK_DELIVERY_MANUAL_PATH =
    'Ensure the runtime node can reach the outbound webhook target over the network; verify DNS and egress firewall rules, then retry the delivery.'

export const RUNTIME_APP_WEBHOOK_SSRF_CODE = 'ssrf_blocked'
export const RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY = 'ssrf-guard'
export const RUNTIME_APP_WEBHOOK_SSRF_MANUAL_PATH =
    'Use a public http(s) webhook URL that resolves only to public addresses; loopback, private, link-local and metadata ranges are refused.'

export const RUNTIME_APP_WEBHOOK_CURSOR_PREFIX = 'whc_'

export const RUNTIME_APP_WEBHOOK_INBOUND_DELIVERY_STATUSES = [
    'received',
    'forwarded',
    'failed',
    'refused',
    'rejected',
    'rate_limited',
    'ignored',
] as const

export const RUNTIME_APP_WEBHOOK_OUTBOUND_DELIVERY_STATUSES = [
    'pending',
    'delivering',
    'retrying',
    'delivered',
    'failed',
    'dead_letter',
    'refused',
] as const

export type RuntimeAppWebhookInboundDeliveryStatus =
    (typeof RUNTIME_APP_WEBHOOK_INBOUND_DELIVERY_STATUSES)[number]
export type RuntimeAppWebhookOutboundDeliveryStatus =
    (typeof RUNTIME_APP_WEBHOOK_OUTBOUND_DELIVERY_STATUSES)[number]

export type RuntimeAppWebhookConfig = {
    readonly maxEndpoints: number
    readonly maxSubscriptions: number
    readonly createRateLimitPerMinute: number
    readonly publicBaseUrl: string | null
    readonly signatureToleranceSeconds: number
}

function trimmedEnv(
    env: Readonly<Record<string, string | undefined>>,
    key: string
): string | undefined {
    const raw = env[key]
    if (typeof raw !== 'string') return undefined
    const trimmed = raw.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

function envPositiveInt(
    env: Readonly<Record<string, string | undefined>>,
    key: string,
    fallback: number,
    min: number,
    max: number
): number {
    const raw = trimmedEnv(env, key)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    if (!Number.isSafeInteger(parsed) || parsed < min) return fallback
    return Math.min(parsed, max)
}

export function resolveRuntimeAppWebhookConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppWebhookConfig {
    const baseUrlRaw = trimmedEnv(env, 'RUNTIME_APP_WEBHOOK_PUBLIC_BASE_URL')
    let publicBaseUrl: string | null = null
    if (baseUrlRaw !== undefined) {
        try {
            const parsed = new URL(baseUrlRaw)
            if (
                (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
                parsed.username === '' &&
                parsed.password === ''
            ) {
                publicBaseUrl = parsed.toString().replace(/\/+$/, '')
            }
        } catch {
            publicBaseUrl = null
        }
    }
    return {
        maxEndpoints: envPositiveInt(
            env,
            'RUNTIME_APP_WEBHOOK_MAX_ENDPOINTS',
            10,
            1,
            10_000
        ),
        maxSubscriptions: envPositiveInt(
            env,
            'RUNTIME_APP_WEBHOOK_MAX_SUBSCRIPTIONS',
            10,
            1,
            10_000
        ),
        createRateLimitPerMinute: envPositiveInt(
            env,
            'RUNTIME_APP_WEBHOOK_CREATE_RATE_LIMIT_PER_MINUTE',
            10,
            1,
            10_000
        ),
        publicBaseUrl,
        signatureToleranceSeconds: envPositiveInt(
            env,
            'RUNTIME_APP_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS',
            RUNTIME_APP_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS_DEFAULT,
            1,
            RUNTIME_APP_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS_MAX
        ),
    }
}

// ─── tokens && secrets ──────────────────────────────────────────────────────

const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/

export function generateWebhookToken(): string {
    return `${RUNTIME_APP_WEBHOOK_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
}

export function generateWebhookSigningSecret(): string {
    return `${RUNTIME_APP_WEBHOOK_SECRET_PREFIX}${randomBytes(32).toString('base64url')}`
}

export function isWebhookTokenFormat(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.startsWith(RUNTIME_APP_WEBHOOK_TOKEN_PREFIX) &&
        BASE64URL_43.test(value.slice(RUNTIME_APP_WEBHOOK_TOKEN_PREFIX.length))
    )
}

export function isWebhookSecretFormat(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.startsWith(RUNTIME_APP_WEBHOOK_SECRET_PREFIX) &&
        BASE64URL_43.test(value.slice(RUNTIME_APP_WEBHOOK_SECRET_PREFIX.length))
    )
}

/** Public tokens are persisted only as their sha256 hex digest. */
export function hashWebhookToken(token: string): string {
    return sha256Hex(token)
}

export function hashWebhookSecret(secret: string): string {
    return sha256Hex(secret)
}

export function publicWebhookPath(token: string): string {
    return `${RUNTIME_APP_WEBHOOK_PUBLIC_PATH_PREFIX}${token}`
}

// ─── signatures ─────────────────────────────────────────────────────────────

export function computeWebhookSignature(
    secret: string,
    timestampSeconds: number,
    rawBody: string | Buffer | Uint8Array
): string {
    const body =
        typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody
    return createHmac('sha256', secret)
        .update(`${String(timestampSeconds)}.`)
        .update(body)
        .digest('hex')
}

export function formatWebhookSignatureHeader(
    timestampSeconds: number,
    signatureHex: string
): string {
    return `t=${String(timestampSeconds)},v1=${signatureHex}`
}

export function signWebhookPayload(
    secret: string,
    timestampSeconds: number,
    rawBody: string | Buffer | Uint8Array
): string {
    return formatWebhookSignatureHeader(
        timestampSeconds,
        computeWebhookSignature(secret, timestampSeconds, rawBody)
    )
}

export function buildOutboundWebhookHeaders(input: {
    readonly secret: string
    readonly rawBody: string | Buffer | Uint8Array
    readonly timestampSeconds: number
    readonly eventId: string
    readonly eventType: string
    readonly deliveryId?: string
    readonly contentLength?: number
}): Record<string, string> {
    const headers: Record<string, string> = {
        'content-type': 'application/json',
        [RUNTIME_APP_WEBHOOK_EVENT_ID_HEADER]: input.eventId,
        [RUNTIME_APP_WEBHOOK_EVENT_TYPE_HEADER]: input.eventType,
        [RUNTIME_APP_WEBHOOK_SIGNATURE_HEADER]: signWebhookPayload(
            input.secret,
            input.timestampSeconds,
            input.rawBody
        ),
    }
    if (input.deliveryId !== undefined) {
        headers[RUNTIME_APP_WEBHOOK_DELIVERY_ID_HEADER] = input.deliveryId
    }
    if (input.contentLength !== undefined) {
        headers['content-length'] = String(input.contentLength)
    }
    return headers
}

export type ParsedWebhookSignature =
    | {
          readonly ok: true
          readonly timestampSeconds: number
          readonly signature: string
      }
    | {
          readonly ok: false
          readonly reason: 'missing_signature' | 'malformed_signature'
      }

export function parseWebhookSignatureHeader(
    raw: string | undefined | null
): ParsedWebhookSignature {
    if (raw === undefined || raw === null) {
        return { ok: false, reason: 'missing_signature' }
    }
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'malformed_signature' }
    }
    const trimmed = raw.trim()
    if (trimmed === '' || trimmed.length > 512) {
        return { ok: false, reason: 'malformed_signature' }
    }
    let timestampRaw: string | null = null
    let signatureRaw: string | null = null
    for (const part of trimmed.split(',')) {
        const segment = part.trim()
        if (segment === '') {
            return { ok: false, reason: 'malformed_signature' }
        }
        const separator = segment.indexOf('=')
        if (separator <= 0) {
            return { ok: false, reason: 'malformed_signature' }
        }
        const key = segment.slice(0, separator).trim()
        const value = segment.slice(separator + 1).trim()
        if (value === '') {
            return { ok: false, reason: 'malformed_signature' }
        }
        if (key === 't') {
            if (timestampRaw !== null) {
                return { ok: false, reason: 'malformed_signature' }
            }
            timestampRaw = value
        } else if (key === 'v1') {
            if (signatureRaw !== null) {
                return { ok: false, reason: 'malformed_signature' }
            }
            signatureRaw = value
        }
    }
    if (timestampRaw === null || signatureRaw === null) {
        return { ok: false, reason: 'malformed_signature' }
    }
    if (!/^\d{1,12}$/.test(timestampRaw)) {
        return { ok: false, reason: 'malformed_signature' }
    }
    if (!/^[0-9a-fA-F]{64}$/.test(signatureRaw)) {
        return { ok: false, reason: 'malformed_signature' }
    }
    const timestampSeconds = Number(timestampRaw)
    if (
        !Number.isSafeInteger(timestampSeconds) ||
        timestampSeconds <= 0 ||
        timestampSeconds > 9_999_999_999
    ) {
        return { ok: false, reason: 'malformed_signature' }
    }
    return {
        ok: true,
        timestampSeconds,
        signature: signatureRaw.toLowerCase(),
    }
}

export type WebhookSignatureFailureReason =
    | 'missing_signature'
    | 'malformed_signature'
    | 'signature_stale'
    | 'signature_future'
    | 'signature_mismatch'

export type WebhookSignatureVerification =
    | { readonly ok: true; readonly timestampSeconds: number }
    | { readonly ok: false; readonly reason: WebhookSignatureFailureReason }

function nowSecondsOf(now: Date | number | undefined): number {
    if (typeof now === 'number' && Number.isFinite(now)) {
        return Math.floor(now)
    }
    if (now instanceof Date && Number.isFinite(now.getTime())) {
        return Math.floor(now.getTime() / 1000)
    }
    return Math.floor(Date.now() / 1000)
}

function boundedTolerance(value: number | undefined): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
        return RUNTIME_APP_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS_DEFAULT
    }
    return Math.min(
        Math.floor(value),
        RUNTIME_APP_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS_MAX
    )
}

export function isWebhookTimestampFresh(
    timestampSeconds: number,
    nowSeconds: number,
    toleranceSeconds: number = RUNTIME_APP_WEBHOOK_SIGNATURE_TOLERANCE_SECONDS_DEFAULT
): boolean {
    const tolerance = boundedTolerance(toleranceSeconds)
    return (
        Number.isSafeInteger(timestampSeconds) &&
        timestampSeconds >= nowSeconds - tolerance &&
        timestampSeconds <= nowSeconds + tolerance
    )
}

/**
 * Verify `x-deployer-signature: t=<unixSeconds>,v1=<hex>` where v1 is
 * HMAC-SHA256 over `${timestamp}.${rawBody}` with the signing secret.
 */
export function verifyWebhookSignature(input: {
    readonly header: string | undefined | null
    readonly secret: string
    readonly rawBody: string | Buffer | Uint8Array
    readonly now?: Date | number
    readonly nowSeconds?: number
    readonly toleranceSeconds?: number
}): WebhookSignatureVerification {
    const parsed = parseWebhookSignatureHeader(input.header)
    if (!parsed.ok) return { ok: false, reason: parsed.reason }
    const nowSeconds =
        input.nowSeconds !== undefined
            ? Math.floor(input.nowSeconds)
            : nowSecondsOf(input.now)
    const tolerance = boundedTolerance(input.toleranceSeconds)
    if (parsed.timestampSeconds < nowSeconds - tolerance) {
        return { ok: false, reason: 'signature_stale' }
    }
    if (parsed.timestampSeconds > nowSeconds + tolerance) {
        return { ok: false, reason: 'signature_future' }
    }
    const expected = computeWebhookSignature(
        input.secret,
        parsed.timestampSeconds,
        input.rawBody
    )
    const expectedBuffer = Buffer.from(expected, 'hex')
    const providedBuffer = Buffer.from(parsed.signature, 'hex')
    if (
        expectedBuffer.length !== providedBuffer.length ||
        !timingSafeEqual(expectedBuffer, providedBuffer)
    ) {
        return { ok: false, reason: 'signature_mismatch' }
    }
    return { ok: true, timestampSeconds: parsed.timestampSeconds }
}

export function verifyInboundWebhookSignature(input: {
    readonly header: string | undefined | null
    readonly signingSecret: string
    readonly rawBody: string | Buffer | Uint8Array
    readonly now?: Date | number
    readonly nowSeconds?: number
    readonly toleranceSeconds?: number
}): WebhookSignatureVerification {
    return verifyWebhookSignature({
        header: input.header,
        secret: input.signingSecret,
        rawBody: input.rawBody,
        now: input.now,
        nowSeconds: input.nowSeconds,
        toleranceSeconds: input.toleranceSeconds,
    })
}

// ─── event filters ──────────────────────────────────────────────────────────

const EVENT_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9_-]*$/

export function validateEventFilterPattern(pattern: unknown):
    | { readonly ok: true; readonly pattern: string }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (typeof pattern !== 'string') {
        return {
            ok: false,
            reason: 'invalid_event_filters',
            message: 'Event filter patterns must be strings',
        }
    }
    const trimmed = pattern.trim()
    if (
        trimmed === '' ||
        trimmed.length > RUNTIME_APP_WEBHOOK_EVENT_FILTER_MAX_LENGTH ||
        WEBHOOK_WS_CONTROL_CHAR_PATTERN.test(trimmed)
    ) {
        return {
            ok: false,
            reason: 'invalid_event_filters',
            message:
                'Event filter pattern is empty, too long or contains invalid characters',
        }
    }
    if (trimmed === '*') return { ok: true, pattern: trimmed }
    const segments = trimmed.split('.')
    if (segments.length < 2 || segments.length > 10) {
        return {
            ok: false,
            reason: 'invalid_event_filters',
            message:
                'Event filter patterns must be a namespaced event type such as app.* or *',
        }
    }
    for (const segment of segments) {
        if (segment === '*') continue
        if (!EVENT_SEGMENT_PATTERN.test(segment)) {
            return {
                ok: false,
                reason: 'invalid_event_filters',
                message: 'Event filter segments must be lowercase names or *',
            }
        }
        if (segment === '') {
            return {
                ok: false,
                reason: 'invalid_event_filters',
                message: 'Event filter segments must not be empty',
            }
        }
    }
    return { ok: true, pattern: trimmed }
}

export function normalizeEventFilters(raw: unknown):
    | { readonly ok: true; readonly eventFilters: string[] }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (raw === undefined || raw === null) {
        return {
            ok: true,
            eventFilters: [...RUNTIME_APP_WEBHOOK_DEFAULT_EVENT_FILTERS],
        }
    }
    if (!Array.isArray(raw)) {
        return {
            ok: false,
            reason: 'invalid_event_filters',
            message: 'Event filters must be an array of patterns',
        }
    }
    if (raw.length > RUNTIME_APP_WEBHOOK_EVENT_FILTERS_MAX) {
        return {
            ok: false,
            reason: 'invalid_event_filters',
            message: `Event filters accept at most ${String(RUNTIME_APP_WEBHOOK_EVENT_FILTERS_MAX)} patterns`,
        }
    }
    const out: string[] = []
    for (const entry of raw) {
        const parsed = validateEventFilterPattern(entry)
        if (!parsed.ok) return parsed
        if (!out.includes(parsed.pattern)) out.push(parsed.pattern)
    }
    return { ok: true, eventFilters: out }
}

export function eventTypeMatchesPattern(
    eventType: string,
    pattern: string
): boolean {
    if (typeof eventType !== 'string') return false
    const type = eventType.trim()
    if (type === '') return false
    const parsed = validateEventFilterPattern(pattern)
    if (!parsed.ok) return false
    if (parsed.pattern === '*') return true
    const patternSegments = parsed.pattern.split('.')
    const typeSegments = type.split('.')
    if (typeSegments.some((segment) => segment === '')) return false
    for (let index = 0; index < patternSegments.length; index += 1) {
        const patternSegment = patternSegments[index]
        if (patternSegment === undefined) return false
        const typeSegment = typeSegments[index]
        if (patternSegment === '*') {
            if (index === patternSegments.length - 1) {
                // A trailing `*` matches one or more remaining segments.
                return typeSegments.length > index
            }
            if (typeSegment === undefined) return false
            continue
        }
        if (typeSegment === undefined || typeSegment !== patternSegment) {
            return false
        }
    }
    return typeSegments.length === patternSegments.length
}

// eslint-disable-next-line no-control-regex -- reject control characters in webhook names and inputs
const WEBHOOK_CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/
// eslint-disable-next-line no-control-regex -- reject whitespace and control characters in webhook URLs and filters
const WEBHOOK_WS_CONTROL_CHAR_PATTERN = /[\s\u0000-\u001f\u007f]/

export function eventMatchesFilters(
    eventType: string,
    filters: readonly string[]
): boolean {
    if (typeof eventType !== 'string' || eventType.trim() === '') return false
    if (!Array.isArray(filters) || filters.length === 0) return false
    return filters.some((filter: string) =>
        eventTypeMatchesPattern(eventType, filter)
    )
}

// ─── URL + SSRF guard ───────────────────────────────────────────────────────

export type WebhookUrlValidationFailureReason =
    | 'invalid_url'
    | 'url_too_long'
    | 'url_credentials'
    | 'unsupported_scheme'
    | 'ssrf_blocked'

export type WebhookUrlValidationResult =
    | {
          readonly ok: true
          readonly url: string
          readonly addresses: readonly ResolvedTargetAddress[]
      }
    | {
          readonly ok: false
          readonly reason: WebhookUrlValidationFailureReason
          readonly message: string
          readonly dependency?: string
          readonly manualPath?: string
      }

export type WebhookUrlValidationOptions = {
    readonly resolve?: TargetGuardOptions['resolve']
}

/**
 * Validate an outbound webhook target URL: http(s), <=2048 chars, no
 * embedded credentials, and the shared SSRF guard refuses local/private/
 * link-local/metadata targets (literal IPs and every resolved address).
 */
export async function validateWebhookUrl(
    raw: unknown,
    options: WebhookUrlValidationOptions = {}
): Promise<WebhookUrlValidationResult> {
    if (typeof raw !== 'string') {
        return {
            ok: false,
            reason: 'invalid_url',
            message: 'Webhook URL must be a string',
        }
    }
    const trimmed = raw.trim()
    if (trimmed === '') {
        return {
            ok: false,
            reason: 'invalid_url',
            message: 'Webhook URL is required',
        }
    }
    if (trimmed.length > RUNTIME_APP_WEBHOOK_URL_MAX_LENGTH) {
        return {
            ok: false,
            reason: 'url_too_long',
            message: `Webhook URL exceeds ${String(RUNTIME_APP_WEBHOOK_URL_MAX_LENGTH)} characters`,
        }
    }
    if (WEBHOOK_WS_CONTROL_CHAR_PATTERN.test(trimmed)) {
        return {
            ok: false,
            reason: 'invalid_url',
            message: 'Webhook URL contains invalid characters',
        }
    }
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        return {
            ok: false,
            reason: 'invalid_url',
            message: 'Webhook URL is not a valid URL',
        }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
            ok: false,
            reason: 'unsupported_scheme',
            message: 'Webhook URL must use http or https',
        }
    }
    if (parsed.username !== '' || parsed.password !== '') {
        return {
            ok: false,
            reason: 'url_credentials',
            message: 'Webhook URL must not contain credentials',
        }
    }
    if (parsed.hostname === '') {
        return {
            ok: false,
            reason: 'invalid_url',
            message: 'Webhook URL is missing a host',
        }
    }
    try {
        const resolved = await resolveNotificationTarget(trimmed, {
            allowInsecure: true,
            ...(options.resolve === undefined
                ? {}
                : { resolve: options.resolve }),
        })
        return {
            ok: true,
            url: trimmed,
            addresses: resolved.addresses,
        }
    } catch (cause) {
        if (cause instanceof UnsafeNotificationTarget) {
            return {
                ok: false,
                reason: 'ssrf_blocked',
                message:
                    'Webhook URL resolves to a non-public or local address',
                dependency: RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
                manualPath: RUNTIME_APP_WEBHOOK_SSRF_MANUAL_PATH,
            }
        }
        return {
            ok: false,
            reason: 'ssrf_blocked',
            message: 'Webhook URL could not be verified as public',
            dependency: RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
            manualPath: RUNTIME_APP_WEBHOOK_SSRF_MANUAL_PATH,
        }
    }
}

// ─── redaction ──────────────────────────────────────────────────────────────

const URL_CREDENTIALS_PATTERN = /(https?:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/gi
const URL_SECRET_QUERY_PATTERN =
    /([?&](?:token|secret|key|api[-_]?key|signature|sig|password|passwd|authorization)=)[^&#\s]+/gi
const WEBHOOK_CREDENTIAL_PATTERN = /\bwh(?:sec|k)_[A-Za-z0-9_-]*/g

export function redactWebhookText(text: string): string {
    const masked = text
        .replace(URL_CREDENTIALS_PATTERN, '$1[REDACTED]@')
        .replace(URL_SECRET_QUERY_PATTERN, '$1[REDACTED]')
        .replace(WEBHOOK_CREDENTIAL_PATTERN, '[REDACTED]')
    return redactLogText(redactSecrets(masked).text)
}

/**
 * Sanitize an arbitrary failure into a short, log-safe string: no URL
 * credentials, no webhook secrets/tokens, no request body, <=500 chars.
 */
export function sanitizeWebhookError(
    error: unknown,
    maxLength: number = RUNTIME_APP_WEBHOOK_ERROR_MAX_LENGTH
): string {
    let raw: string
    if (typeof error === 'string') {
        raw = error
    } else if (error instanceof Error) {
        raw = error.message.length > 0 ? error.message : error.name
    } else if (isRecord(error)) {
        const message =
            typeof error.message === 'string'
                ? error.message
                : typeof error.reason === 'string'
                  ? error.reason
                  : typeof error.code === 'string'
                    ? error.code
                    : 'webhook error'
        raw = message
    } else if (error === undefined || error === null) {
        raw = 'unknown error'
    } else if (typeof error === 'number' || typeof error === 'boolean') {
        raw = String(error)
    } else {
        raw = 'webhook error'
    }
    const scrubbed = redactWebhookText(raw)
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim()
    const limit = Math.max(1, Math.min(Math.floor(maxLength), 2_000))
    return scrubbed.length > limit ? scrubbed.slice(0, limit) : scrubbed
}

export function webhookBodySha256(
    rawBody: string | Buffer | Uint8Array
): string {
    return typeof rawBody === 'string'
        ? sha256Hex(rawBody)
        : sha256Hex(Buffer.from(rawBody).toString('utf8'))
}

export type SafeWebhookHeaders = Record<string, string>

const SAFE_WEBHOOK_HEADERS = new Set([
    'content-type',
    'content-length',
    'user-agent',
    'x-deployer-event',
    'x-deployer-event-type',
    'x-deployer-delivery-id',
    'idempotency-key',
    'x-request-id',
    'x-deployer-forwarded-by',
])

/** Whitelisted, redacted request/response headers safe to persist. */
export function safeWebhookHeaders(headers: unknown): SafeWebhookHeaders {
    const out: SafeWebhookHeaders = {}
    if (headers === null || headers === undefined) return out
    const entries: [string, string][] = []
    if (
        typeof headers === 'object' &&
        typeof (headers as { get?: unknown }).get === 'function'
    ) {
        const iterable = headers as {
            forEach(callback: (value: string, key: string) => void): void
        }
        iterable.forEach((value, key) => {
            if (typeof key === 'string' && typeof value === 'string') {
                entries.push([key, value])
            }
        })
    } else if (typeof headers === 'object') {
        for (const [key, value] of Object.entries(
            headers as Record<string, unknown>
        )) {
            if (typeof value === 'string') entries.push([key, value])
            else if (Array.isArray(value)) {
                const first = value.find(
                    (entry): entry is string => typeof entry === 'string'
                )
                if (first !== undefined) entries.push([key, first])
            }
        }
    }
    for (const [key, value] of entries) {
        const lower = key.toLowerCase()
        if (!SAFE_WEBHOOK_HEADERS.has(lower)) continue
        const sanitized = redactWebhookText(value)
        out[lower] =
            sanitized.length > RUNTIME_APP_WEBHOOK_HEADER_VALUE_MAX_LENGTH
                ? sanitized.slice(
                      0,
                      RUNTIME_APP_WEBHOOK_HEADER_VALUE_MAX_LENGTH
                  )
                : sanitized
    }
    return out
}

/** Redacted event payload snapshot stored in the delivery ledger. */
export function redactWebhookPayloadSnapshot(
    payload: unknown
): Record<string, unknown> {
    if (!isRecord(payload)) return {}
    const redacted = redactLogFields(payload)
    return isRecord(redacted) ? (redacted) : {}
}

export function canonicalWebhookJson(value: unknown): string {
    return canonicalJson(value)
}

// ─── cursors ────────────────────────────────────────────────────────────────

export type WebhookDeliveryCursor = {
    readonly at: string
    readonly atMs: number
    readonly id: string
}

export function encodeWebhookDeliveryCursor(input: {
    readonly createdAt: Date | string
    readonly id: string
}): string {
    const at =
        input.createdAt instanceof Date
            ? input.createdAt.toISOString()
            : new Date(input.createdAt).toISOString()
    return `${RUNTIME_APP_WEBHOOK_CURSOR_PREFIX}${Buffer.from(
        JSON.stringify([at, input.id]),
        'utf8'
    ).toString('base64url')}`
}

export function decodeWebhookDeliveryCursor(
    raw: unknown
): WebhookDeliveryCursor | null {
    if (typeof raw !== 'string') return null
    if (
        !raw.startsWith(RUNTIME_APP_WEBHOOK_CURSOR_PREFIX) ||
        raw.length > 512
    ) {
        return null
    }
    const encoded = raw.slice(RUNTIME_APP_WEBHOOK_CURSOR_PREFIX.length)
    if (encoded === '' || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    } catch {
        return null
    }
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string' ||
        parsed[1] === '' ||
        parsed[1].length > 200
    ) {
        return null
    }
    const atMs = Date.parse(parsed[0])
    if (!Number.isFinite(atMs)) return null
    return { at: parsed[0], atMs, id: parsed[1] }
}

export function parseWebhookDeliveryCursor(raw: unknown):
    | { readonly ok: true; readonly cursor: WebhookDeliveryCursor | null }
    | {
          readonly ok: false
          readonly reason: 'invalid_cursor'
          readonly message: string
      } {
    if (raw === undefined || raw === null || raw === '') {
        return { ok: true, cursor: null }
    }
    const decoded = decodeWebhookDeliveryCursor(raw)
    if (decoded === null) {
        return {
            ok: false,
            reason: 'invalid_cursor',
            message: 'Delivery list cursor is invalid',
        }
    }
    return { ok: true, cursor: decoded }
}

// ─── list/query validation ──────────────────────────────────────────────────

export function parseWebhookListLimit(
    raw: unknown,
    fallback: number = RUNTIME_APP_WEBHOOK_LIST_LIMIT_DEFAULT
):
    | { readonly ok: true; readonly limit: number }
    | {
          readonly ok: false
          readonly reason: 'invalid_limit'
          readonly message: string
      } {
    if (raw === undefined || raw === null || raw === '') {
        return { ok: true, limit: fallback }
    }
    const value =
        typeof raw === 'string' && /^\d+$/.test(raw.trim())
            ? Number(raw.trim())
            : raw
    if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value < 1 ||
        value > RUNTIME_APP_WEBHOOK_LIST_LIMIT_MAX
    ) {
        return {
            ok: false,
            reason: 'invalid_limit',
            message: `Limit must be between 1 and ${String(RUNTIME_APP_WEBHOOK_LIST_LIMIT_MAX)}`,
        }
    }
    return { ok: true, limit: value }
}

export function isInboundDeliveryStatus(
    value: unknown
): value is RuntimeAppWebhookInboundDeliveryStatus {
    return (
        typeof value === 'string' &&
        (
            RUNTIME_APP_WEBHOOK_INBOUND_DELIVERY_STATUSES as readonly string[]
        ).includes(value)
    )
}

export function isOutboundDeliveryStatus(
    value: unknown
): value is RuntimeAppWebhookOutboundDeliveryStatus {
    return (
        typeof value === 'string' &&
        (
            RUNTIME_APP_WEBHOOK_OUTBOUND_DELIVERY_STATUSES as readonly string[]
        ).includes(value)
    )
}

export function parseDeliveryStatus<T extends string>(
    raw: unknown,
    allowed: readonly T[]
):
    | { readonly ok: true; readonly status: T | undefined }
    | {
          readonly ok: false
          readonly reason: 'invalid_status'
          readonly message: string
      } {
    if (raw === undefined || raw === null || raw === '') {
        return { ok: true, status: undefined }
    }
    if (
        typeof raw !== 'string' ||
        !(allowed as readonly string[]).includes(raw)
    ) {
        return {
            ok: false,
            reason: 'invalid_status',
            message: 'Delivery status filter is invalid',
        }
    }
    return { ok: true, status: raw as T }
}

// ─── create input normalization ─────────────────────────────────────────────

function validateName(raw: unknown):
    | { readonly ok: true; readonly name: string }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (typeof raw !== 'string') {
        return {
            ok: false,
            reason: 'invalid_name',
            message: 'Webhook name must be a string',
        }
    }
    const trimmed = raw.trim()
    if (
        trimmed.length < RUNTIME_APP_WEBHOOK_NAME_MIN_LENGTH ||
        trimmed.length > RUNTIME_APP_WEBHOOK_NAME_MAX_LENGTH ||
        WEBHOOK_CONTROL_CHAR_PATTERN.test(trimmed)
    ) {
        return {
            ok: false,
            reason: 'invalid_name',
            message: `Webhook name must be 1-${String(RUNTIME_APP_WEBHOOK_NAME_MAX_LENGTH)} printable characters`,
        }
    }
    return { ok: true, name: trimmed }
}

function boundedInteger(
    raw: unknown,
    fallback: number,
    min: number,
    max: number,
    reason: string,
    label: string
):
    | { readonly ok: true; readonly value: number }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (raw === undefined || raw === null) {
        return { ok: true, value: fallback }
    }
    if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
        return { ok: false, reason, message: `${label} must be an integer` }
    }
    if (raw < min || raw > max) {
        return {
            ok: false,
            reason,
            message: `${label} must be between ${String(min)} and ${String(max)}`,
        }
    }
    return { ok: true, value: raw }
}

function optionalBoolean(
    raw: unknown,
    fallback: boolean,
    reason: string,
    label: string
):
    | { readonly ok: true; readonly value: boolean }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (raw === undefined || raw === null) return { ok: true, value: fallback }
    if (typeof raw !== 'boolean') {
        return { ok: false, reason, message: `${label} must be a boolean` }
    }
    return { ok: true, value: raw }
}

export type InboundWebhookCreateValues = {
    readonly name: string
    readonly enabled: boolean
    readonly eventFilters: string[]
    readonly maxBodyBytes: number
    readonly rateLimitPerMinute: number
    readonly forwardTimeoutMs: number
}

export function normalizeInboundWebhookCreateInput(input: unknown):
    | { readonly ok: true; readonly value: InboundWebhookCreateValues }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (!isRecord(input)) {
        return {
            ok: false,
            reason: 'invalid_body',
            message: 'Webhook input must be an object',
        }
    }
    const name = validateName(input.name)
    if (!name.ok) return name
    const enabled = optionalBoolean(
        input.enabled,
        true,
        'invalid_enabled',
        'enabled'
    )
    if (!enabled.ok) return enabled
    const filters = normalizeEventFilters(input.eventFilters)
    if (!filters.ok) return filters
    const maxBodyBytes = boundedInteger(
        input.maxBodyBytes,
        RUNTIME_APP_WEBHOOK_MAX_BODY_BYTES_DEFAULT,
        RUNTIME_APP_WEBHOOK_MAX_BODY_BYTES_MIN,
        RUNTIME_APP_WEBHOOK_MAX_BODY_BYTES_MAX,
        'invalid_max_body_bytes',
        'maxBodyBytes'
    )
    if (!maxBodyBytes.ok) return maxBodyBytes
    const rateLimitPerMinute = boundedInteger(
        input.rateLimitPerMinute,
        RUNTIME_APP_WEBHOOK_RATE_LIMIT_DEFAULT,
        RUNTIME_APP_WEBHOOK_RATE_LIMIT_MIN,
        RUNTIME_APP_WEBHOOK_RATE_LIMIT_MAX,
        'invalid_rate_limit',
        'rateLimitPerMinute'
    )
    if (!rateLimitPerMinute.ok) return rateLimitPerMinute
    const forwardTimeoutMs = boundedInteger(
        input.forwardTimeoutMs,
        RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_DEFAULT,
        RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_MIN,
        RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_MAX,
        'invalid_forward_timeout',
        'forwardTimeoutMs'
    )
    if (!forwardTimeoutMs.ok) return forwardTimeoutMs
    return {
        ok: true,
        value: {
            name: name.name,
            enabled: enabled.value,
            eventFilters: filters.eventFilters,
            maxBodyBytes: maxBodyBytes.value,
            rateLimitPerMinute: rateLimitPerMinute.value,
            forwardTimeoutMs: forwardTimeoutMs.value,
        },
    }
}

export type OutboundWebhookCreateValues = {
    readonly name: string
    readonly url: string
    readonly eventFilters: string[]
    readonly enabled: boolean
    readonly timeoutMs: number
    readonly maxAttempts: number
    readonly backoffBaseMs: number
    readonly backoffMaxMs: number
    readonly secret: string | null
}

export function normalizeOutboundWebhookCreateInput(input: unknown):
    | { readonly ok: true; readonly value: OutboundWebhookCreateValues }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (!isRecord(input)) {
        return {
            ok: false,
            reason: 'invalid_body',
            message: 'Webhook input must be an object',
        }
    }
    const name = validateName(input.name)
    if (!name.ok) return name
    if (typeof input.url !== 'string' || input.url.trim() === '') {
        return {
            ok: false,
            reason: 'invalid_url',
            message: 'Webhook URL is required',
        }
    }
    const enabled = optionalBoolean(
        input.enabled,
        true,
        'invalid_enabled',
        'enabled'
    )
    if (!enabled.ok) return enabled
    const filters = normalizeEventFilters(input.eventFilters)
    if (!filters.ok) return filters
    const timeoutMs = boundedInteger(
        input.timeoutMs,
        RUNTIME_APP_WEBHOOK_TIMEOUT_DEFAULT,
        RUNTIME_APP_WEBHOOK_TIMEOUT_MIN,
        RUNTIME_APP_WEBHOOK_TIMEOUT_MAX,
        'invalid_timeout',
        'timeoutMs'
    )
    if (!timeoutMs.ok) return timeoutMs
    const maxAttempts = boundedInteger(
        input.maxAttempts,
        RUNTIME_APP_WEBHOOK_MAX_ATTEMPTS_DEFAULT,
        RUNTIME_APP_WEBHOOK_MAX_ATTEMPTS_MIN,
        RUNTIME_APP_WEBHOOK_MAX_ATTEMPTS_MAX,
        'invalid_max_attempts',
        'maxAttempts'
    )
    if (!maxAttempts.ok) return maxAttempts
    const backoffBaseMs = boundedInteger(
        input.backoffBaseMs,
        RUNTIME_APP_WEBHOOK_BACKOFF_BASE_DEFAULT,
        RUNTIME_APP_WEBHOOK_BACKOFF_BASE_MIN,
        RUNTIME_APP_WEBHOOK_BACKOFF_BASE_MAX,
        'invalid_backoff',
        'backoffBaseMs'
    )
    if (!backoffBaseMs.ok) return backoffBaseMs
    const backoffMaxMs = boundedInteger(
        input.backoffMaxMs,
        Math.max(RUNTIME_APP_WEBHOOK_BACKOFF_MAX_DEFAULT, backoffBaseMs.value),
        RUNTIME_APP_WEBHOOK_BACKOFF_MAX_MIN,
        RUNTIME_APP_WEBHOOK_BACKOFF_MAX_MAX,
        'invalid_backoff',
        'backoffMaxMs'
    )
    if (!backoffMaxMs.ok) return backoffMaxMs
    if (backoffMaxMs.value < backoffBaseMs.value) {
        return {
            ok: false,
            reason: 'invalid_backoff',
            message:
                'backoffMaxMs must be greater than or equal to backoffBaseMs',
        }
    }
    let secret: string | null = null
    if (input.secret !== undefined && input.secret !== null) {
        if (
            typeof input.secret !== 'string' ||
            input.secret.length < 32 ||
            input.secret.length > 256 ||
            WEBHOOK_CONTROL_CHAR_PATTERN.test(input.secret)
        ) {
            return {
                ok: false,
                reason: 'invalid_secret',
                message: 'secret must be 32-256 printable characters',
            }
        }
        secret = input.secret
    }
    return {
        ok: true,
        value: {
            name: name.name,
            url: input.url.trim(),
            eventFilters: filters.eventFilters,
            enabled: enabled.value,
            timeoutMs: timeoutMs.value,
            maxAttempts: maxAttempts.value,
            backoffBaseMs: backoffBaseMs.value,
            backoffMaxMs: backoffMaxMs.value,
            secret,
        },
    }
}

export function normalizeRotateSecretInput(input: unknown):
    | { readonly ok: true; readonly rotateToken: boolean }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (input === undefined || input === null) {
        return { ok: true, rotateToken: false }
    }
    if (!isRecord(input)) {
        return {
            ok: false,
            reason: 'invalid_body',
            message: 'Rotation input must be an object',
        }
    }
    if (
        input.rotateToken !== undefined &&
        typeof input.rotateToken !== 'boolean'
    ) {
        return {
            ok: false,
            reason: 'invalid_rotate_token',
            message: 'rotateToken must be a boolean',
        }
    }
    return { ok: true, rotateToken: input.rotateToken === true }
}

export function normalizeIdempotencyKey(raw: unknown): string | null {
    if (typeof raw !== 'string') return null
    const trimmed = raw.trim()
    if (trimmed === '') return null
    if (
        trimmed.length > RUNTIME_APP_WEBHOOK_IDEMPOTENCY_KEY_MAX_LENGTH ||
        WEBHOOK_CONTROL_CHAR_PATTERN.test(trimmed)
    ) {
        return null
    }
    return trimmed
}

/** Exponential backoff for outbound delivery retries (bounded). */
export function computeWebhookBackoffMs(input: {
    readonly attempts: number
    readonly backoffBaseMs: number
    readonly backoffMaxMs: number
}): number {
    const attempts = Math.max(1, Math.floor(input.attempts))
    const base = Math.max(1, input.backoffBaseMs)
    const max = Math.max(base, input.backoffMaxMs)
    const exponent = Math.min(attempts - 1, 30)
    const delay = base * 2 ** exponent
    if (!Number.isFinite(delay) || delay > max) return max
    return Math.min(max, Math.max(base, Math.floor(delay)))
}

export function resolveForwardAppPort(
    env: Readonly<Record<string, string | undefined>> = process.env
): number | null {
    const raw = trimmedEnv(env, RUNTIME_APP_WEBHOOK_APP_PORT_ENV)
    if (raw === undefined) return RUNTIME_APP_WEBHOOK_APP_PORT_DEFAULT
    const parsed = Number(raw)
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 65535) {
        return null
    }
    return parsed
}

export function resolveForwardAppPath(
    env: Readonly<Record<string, string | undefined>> = process.env
): string {
    const raw = trimmedEnv(env, RUNTIME_APP_WEBHOOK_APP_PATH_ENV)
    if (raw === undefined) return RUNTIME_APP_WEBHOOK_APP_PATH_DEFAULT
    const path = raw.startsWith('/') ? raw : `/${raw}`
    return path.slice(0, 512)
}

export function resolveForwardUrlTemplate(
    env: Readonly<Record<string, string | undefined>> = process.env
): string | null {
    return trimmedEnv(env, RUNTIME_APP_WEBHOOK_FORWARD_URL_TEMPLATE_ENV) ?? null
}
