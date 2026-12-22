/**
 * ACME HTTP-01 solver dashboard model (pure).
 *
 * Maps persisted order views to status words, typed refusal guidance, order
 * expiry/backoff metadata and a public certificate summary. It never reads or
 * returns the public PEM body and never carries private key material (the
 * BFF/fleet views do not expose private keys; this module also refuses to copy
 * any secret-looking field).
 */
import type {
    AcmeHttp01AttemptView,
    AcmeHttp01OrderStatus,
    AcmeHttp01OrderView,
} from '@deployer/bff-contracts/modules/acme-http01/schemas'
import type { Tone } from '@deployer/ui/dashboard'

export const DAY_MS = 86_400_000
export const ACME_HTTP01_RENEWAL_WINDOW_DAYS = 30

export const ACME_HTTP01_STATUS: Record<
    AcmeHttp01OrderStatus,
    { tone: Tone; word: string }
> = {
    pending: { tone: 'idle', word: 'Pending' },
    ready: { tone: 'motion', word: 'Ready to finalize' },
    processing: { tone: 'motion', word: 'Validating challenge' },
    valid: { tone: 'live', word: 'Issued' },
    invalid: { tone: 'fault', word: 'Invalid order' },
    refused: { tone: 'fault', word: 'Refused' },
    failed: { tone: 'fault', word: 'Failed' },
    expired: { tone: 'fault', word: 'Expired' },
}

const PRIVATE_KEY_BLOCK =
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi

export function safeAcmeHttp01Text(
    value: string | null | undefined,
    maxLength = 500
): string | null {
    if (value === null || value === undefined) return null
    const cleaned = value
        .replace(PRIVATE_KEY_BLOCK, '[redacted private key]')
        .replace(/\s+/g, ' ')
        .trim()
    if (cleaned === '') return null
    return cleaned.length <= maxLength
        ? cleaned
        : `${cleaned.slice(0, maxLength - 3)}...`
}

export function acmeHttp01DaysLeft(
    validUntil: string | null,
    now: number
): number | null {
    if (validUntil === null) return null
    const until = Date.parse(validUntil)
    if (Number.isNaN(until)) return null
    return Math.floor((until - now) / DAY_MS)
}

export type AcmeHttp01FailureView = {
    readonly code: string | null
    readonly tone: Tone
    readonly word: string
    readonly hint: string
    readonly dependency: string | null
    readonly manualPath: string | null
}

const FAILURE_HINTS: readonly {
    readonly pattern: RegExp
    readonly word: string
    readonly hint: string
}[] = [
    {
        pattern: /wildcard|dns.?01/i,
        word: 'DNS-01 required',
        hint: 'Wildcard or DNS-only orders cannot use HTTP-01. Use DNS-01 wildcard issuance or install a certificate manually.',
    },
    {
        pattern: /challenge_service_unavailable|challenge service unavailable/i,
        word: 'Challenge service unavailable',
        hint: 'No HTTP-01 challenge handler is available to serve /.well-known/acme-challenge/<token>. Bind the handler and retry, or install manually.',
    },
    {
        pattern: /rate.?limit|acme_rate_limited/i,
        word: 'CA rate limit',
        hint: 'The CA asked us to wait. Respect the persisted Retry-After/backoff window before retrying.',
    },
    {
        pattern: /timeout|timed out|backoff/i,
        word: 'Validation timed out',
        hint: 'The order did not finish in the bounded polling window. Check DNS/edge reachability and retry.',
    },
    {
        pattern:
            /certificate_hostname_mismatch|certificate_key_mismatch|certificate_signature_invalid|certificate_parse_failed|certificate_expired|certificate_not_yet_valid/i,
        word: 'Certificate rejected',
        hint: 'The downloaded certificate failed local validation (parse, signature, key match, hostname or validity) and was not stored as valid.',
    },
    {
        pattern:
            /authorization_invalid|acme_challenge_failed|challenge_probe_failed/i,
        word: 'Challenge failed',
        hint: 'The CA could not validate the HTTP-01 challenge for this hostname. Check the edge path on port 80 and retry.',
    },
    {
        pattern: /cancelled/i,
        word: 'Cancelled',
        hint: 'This order was cancelled by an operator. Start a fresh order or retry when ready.',
    },
    {
        pattern: /expired|order_stale|challenge_expired/i,
        word: 'Order expired',
        hint: 'The pending order or challenge token expired. Retry to create a new CA order.',
    },
]

export function acmeHttp01Failure(
    order: Pick<
        AcmeHttp01OrderView,
        | 'status'
        | 'refusalCode'
        | 'refusalDependency'
        | 'refusalDetail'
        | 'error'
    >
): AcmeHttp01FailureView | null {
    if (order.status === 'valid') return null
    const code = order.refusalCode
    const detail = safeAcmeHttp01Text(order.refusalDetail ?? order.error)
    const haystack = [code, detail].filter(Boolean).join(' ')
    const matched = FAILURE_HINTS.find((entry) => entry.pattern.test(haystack))
    if (matched === undefined) {
        if (
            order.status === 'pending' ||
            order.status === 'ready' ||
            order.status === 'processing'
        ) {
            return null
        }
        return {
            code,
            tone: 'fault',
            word: ACME_HTTP01_STATUS[order.status]?.word ?? 'Order not issued',
            hint:
                detail ??
                'The order did not produce a certificate. Check its persisted attempts and retry.',
            dependency: safeAcmeHttp01Text(order.refusalDependency, 200),
            manualPath: null,
        }
    }
    return {
        code,
        tone: 'fault',
        word: matched.word,
        hint: detail === null ? matched.hint : `${matched.hint} (${detail})`,
        dependency: safeAcmeHttp01Text(order.refusalDependency, 200),
        manualPath:
            code === 'challenge_service_unavailable' ||
            code === 'wildcard_requires_dns01'
                ? matched.hint
                : null,
    }
}

export type AcmeHttp01ExpiryView = {
    readonly expiresAt: string | null
    readonly msLeft: number | null
    readonly expired: boolean
    readonly tone: Tone
    readonly word: string
}

export function acmeHttp01OrderExpiry(
    order: Pick<AcmeHttp01OrderView, 'expiresAt' | 'status'>,
    now: number
): AcmeHttp01ExpiryView {
    if (order.expiresAt === null) {
        return {
            expiresAt: null,
            msLeft: null,
            expired: false,
            tone: 'idle',
            word: 'No expiry reported',
        }
    }
    const until = Date.parse(order.expiresAt)
    if (Number.isNaN(until)) {
        return {
            expiresAt: order.expiresAt,
            msLeft: null,
            expired: false,
            tone: 'idle',
            word: 'Expiry unreadable',
        }
    }
    const msLeft = until - now
    if (msLeft <= 0) {
        return {
            expiresAt: order.expiresAt,
            msLeft,
            expired: true,
            tone: 'fault',
            word: 'Order expired',
        }
    }
    const hours = Math.floor(msLeft / 3_600_000)
    return {
        expiresAt: order.expiresAt,
        msLeft,
        expired: false,
        tone: hours < 12 ? 'motion' : 'idle',
        word:
            hours < 24
                ? `${String(hours)}h left`
                : `${String(Math.floor(hours / 24))}d left`,
    }
}

export type AcmeHttp01CertificateSummary = {
    readonly present: boolean
    readonly subject: string | null
    readonly issuer: string | null
    readonly serial: string | null
    readonly shortFingerprint: string | null
    readonly notBefore: string | null
    readonly notAfter: string | null
    readonly daysLeft: number | null
    readonly renewalDue: boolean
    readonly expiryTone: Tone
    readonly expiryWord: string
    readonly sans: readonly string[]
}

export function acmeHttp01CertificateSummary(
    order: Pick<
        AcmeHttp01OrderView,
        | 'status'
        | 'certificateSubject'
        | 'certificateIssuer'
        | 'certificateSerial'
        | 'certificateFingerprintSha256'
        | 'certificateNotBefore'
        | 'certificateNotAfter'
        | 'certificateSans'
    >,
    now: number
): AcmeHttp01CertificateSummary {
    const present =
        order.status === 'valid' &&
        order.certificateFingerprintSha256 !== null &&
        order.certificateNotAfter !== null
    const daysLeft = acmeHttp01DaysLeft(order.certificateNotAfter, now)
    let expiryTone: Tone = 'idle'
    let expiryWord = 'Not issued'
    if (present && daysLeft !== null) {
        if (daysLeft < 0) {
            expiryTone = 'fault'
            expiryWord = 'Expired'
        } else if (daysLeft === 0) {
            expiryTone = 'motion'
            expiryWord = 'Expires today'
        } else if (daysLeft <= ACME_HTTP01_RENEWAL_WINDOW_DAYS) {
            expiryTone = 'motion'
            expiryWord = `Renew in ${String(daysLeft)}d`
        } else {
            expiryTone = 'live'
            expiryWord = `Valid ${String(daysLeft)}d`
        }
    }
    const fingerprint = order.certificateFingerprintSha256
    return {
        present,
        subject: safeAcmeHttp01Text(order.certificateSubject, 300),
        issuer: safeAcmeHttp01Text(order.certificateIssuer, 300),
        serial: safeAcmeHttp01Text(order.certificateSerial, 200),
        shortFingerprint:
            fingerprint === null
                ? null
                : fingerprint.slice(0, 12).toLowerCase(),
        notBefore: order.certificateNotBefore,
        notAfter: order.certificateNotAfter,
        daysLeft: present ? daysLeft : null,
        renewalDue:
            present &&
            daysLeft !== null &&
            daysLeft <= ACME_HTTP01_RENEWAL_WINDOW_DAYS,
        expiryTone,
        expiryWord,
        sans: [...order.certificateSans].slice(0, 100),
    }
}

export type AcmeHttp01RunMetadataView = {
    readonly attemptCount: number
    readonly retries: number
    readonly retryAfter: string | null
    readonly backoffUntil: string | null
    readonly lastPolledAt: string | null
    readonly nextPollAt: string | null
    readonly rateLimitRetries: number
    readonly checkpoint: string
    readonly orderExpiresAt: string | null
    readonly completedAt: string | null
}

function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function numberOrZero(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? Math.floor(value)
        : 0
}

export function acmeHttp01RunMetadata(
    order: Pick<
        AcmeHttp01OrderView,
        | 'attemptCount'
        | 'checkpoint'
        | 'retryAfter'
        | 'backoffUntil'
        | 'expiresAt'
        | 'runMetadata'
        | 'completedAt'
    >
): AcmeHttp01RunMetadataView {
    const meta = order.runMetadata ?? {}
    return {
        attemptCount: order.attemptCount,
        retries: numberOrZero(meta.retries),
        retryAfter: order.retryAfter,
        backoffUntil: order.backoffUntil,
        lastPolledAt:
            stringOrNull(meta.lastPolledAt) ??
            stringOrNull(meta.lastOrderPolledAt),
        nextPollAt:
            stringOrNull(meta.nextPollAt) ?? stringOrNull(meta.nextOrderPollAt),
        rateLimitRetries: numberOrZero(meta.rateLimitRetries),
        checkpoint: order.checkpoint,
        orderExpiresAt: order.expiresAt,
        completedAt: order.completedAt,
    }
}

export type AcmeHttp01OrderCard = {
    readonly id: string
    readonly hostname: string
    readonly domains: readonly string[]
    readonly ownerKind: AcmeHttp01OrderView['ownerKind']
    readonly ownerId: string | null
    readonly status: AcmeHttp01Status
    readonly statusWord: string
    readonly statusTone: Tone
    readonly refusal: AcmeHttp01FailureView | null
    readonly expiry: AcmeHttp01ExpiryView
    readonly certificate: AcmeHttp01CertificateSummary
    readonly run: AcmeHttp01RunMetadataView
    readonly canResume: boolean
    readonly canCancel: boolean
    readonly canRetry: boolean
}

export type AcmeHttp01Status = {
    readonly tone: Tone
    readonly word: string
}

export function acmeHttp01OrderCard(
    order: AcmeHttp01OrderView,
    now: number
): AcmeHttp01OrderCard {
    const status = ACME_HTTP01_STATUS[order.status]
    const active =
        order.status === 'pending' ||
        order.status === 'ready' ||
        order.status === 'processing'
    const retryable =
        order.status === 'failed' ||
        order.status === 'refused' ||
        order.status === 'expired' ||
        order.status === 'invalid'
    return {
        id: order.id,
        hostname: order.hostname,
        domains: [...order.domains],
        ownerKind: order.ownerKind,
        ownerId: order.ownerId,
        status: { tone: status.tone, word: status.word },
        statusWord: status.word,
        statusTone: status.tone,
        refusal: acmeHttp01Failure(order),
        expiry: acmeHttp01OrderExpiry(order, now),
        certificate: acmeHttp01CertificateSummary(order, now),
        run: acmeHttp01RunMetadata(order),
        canResume: active,
        canCancel: active,
        canRetry: retryable,
    }
}

export function acmeHttp01AttemptSummary(
    attempts: readonly AcmeHttp01AttemptView[]
): {
    readonly total: number
    readonly refusals: number
    readonly rateLimited: number
    readonly lastStep: string | null
    readonly lastAt: string | null
} {
    return {
        total: attempts.length,
        refusals: attempts.filter((attempt) => attempt.kind === 'refusal')
            .length,
        rateLimited: attempts.filter(
            (attempt) => attempt.kind === 'rate_limited'
        ).length,
        lastStep: attempts[0]?.step ?? null,
        lastAt: attempts[0]?.occurredAt ?? null,
    }
}
