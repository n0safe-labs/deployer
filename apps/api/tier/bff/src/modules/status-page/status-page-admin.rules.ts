import { createHash } from 'node:crypto'

import type { StatusPageAdminChannel } from './status-page-admin.port'

/** The SMTP dependency name and manual path surfaced by a refused resend. */
export const STATUS_PAGE_ADMIN_SMTP_DEPENDENCY = 'smtp'
export const STATUS_PAGE_ADMIN_SMTP_MANUAL_PATH =
    'Configure SMTP for the BFF (SMTP_HOST, SMTP_FROM, and SMTP_USER/SMTP_PASS together when authenticated), then resend the confirmation from Status page → Subscribers. The subscriber keeps its current status and confirmation token until a send succeeds.'

/** Manual path returned when an address is suppressed. */
export const STATUS_PAGE_ADMIN_SUPPRESSION_MANUAL_PATH =
    'The manual path is to remove the suppression in Status page → Subscribers, or suppress/unsuppress the address from the API.'

export const STATUS_PAGE_ADMIN_REASON_MAX = 500
export const STATUS_PAGE_ADMIN_QUERY_MAX = 200
export const STATUS_PAGE_ADMIN_ERROR_MAX = 300

function normalizedAddress(
    channel: StatusPageAdminChannel,
    address: string
): string {
    const trimmed = address.trim()
    if (channel === 'email') return trimmed.toLowerCase()
    try {
        return new URL(trimmed).href
    } catch {
        return trimmed
    }
}

/** SHA-256 hex of the normalized address; the suppression's address key. */
export function subscriberAddressHash(
    channel: StatusPageAdminChannel,
    address: string
): string {
    return createHash('sha256')
        .update(
            `${channel}\u0000${normalizedAddress(channel, address)}`,
            'utf8'
        )
        .digest('hex')
}

/**
 * Display-safe address: `o***@example.com` for email, and the scheme + host
 * only for a webhook (path, query and credentials are stripped).
 */
export function maskSubscriberAddress(
    channel: StatusPageAdminChannel,
    address: string
): string {
    if (channel === 'email') {
        const trimmed = address.trim()
        const at = trimmed.lastIndexOf('@')
        if (at <= 0 || at === trimmed.length - 1) return '***'
        const local = trimmed.slice(0, at)
        const domain = trimmed.slice(at + 1)
        return `${local.slice(0, 1)}***@${domain}`
    }
    try {
        const url = new URL(address.trim())
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            return 'webhook:***'
        }
        return `${url.protocol}//${url.host}`
    } catch {
        return 'webhook:***'
    }
}

/** Bound and redact a transport error sentence before persisting or returning it. */
export function sanitizeAdminErrorReason(value: string): string {
    const cleaned = value
        .replace(/(\b(?:token|secret|password|key)=)[^&\s]+/gi, '$1***')
        .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[redacted-email]')
        .replace(/\s+/g, ' ')
        .trim()
    if (cleaned === '') return 'delivery failed'
    return cleaned.slice(0, STATUS_PAGE_ADMIN_ERROR_MAX)
}

/** Wrap an unknown thrown error as a bounded, redacted reason. */
export function adminErrorReasonOf(error: unknown): string {
    const message =
        error instanceof Error
            ? error.message
            : typeof error === 'string'
              ? error
              : 'delivery failed'
    return sanitizeAdminErrorReason(message)
}
