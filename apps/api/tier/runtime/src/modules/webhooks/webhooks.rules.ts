import { randomBytes } from 'node:crypto'

import type {
    WebhookEventType,
    WebhookRetryPolicy,
    WebhookRetryPolicyPatch,
} from '@deployer/runtime-contracts/modules/webhooks'
import {
    WEBHOOK_EVENT_TYPES,
    WEBHOOK_RESERVED_HEADERS,
    webhookEventTypeSchema,
    webhookRetryPolicySchema,
} from '@deployer/runtime-contracts/modules/webhooks'
import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'
import {
    UnsafeNotificationTarget,
    assertSafeNotificationUrl,
} from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import { WebhookValidationError } from './webhooks.errors'

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/

const EVENT_TYPES: ReadonlySet<string> = new Set(WEBHOOK_EVENT_TYPES)

/**
 * Validate a destination with the platform's existing SSRF guard.
 *
 * Webhooks accept http(s) so a private collector on a public address keeps
 * working, but no other scheme, no embedded credentials, and no
 * loopback/private/link-local/metadata address after resolution. The SAME
 * guard runs again at send time (see `resolveWebhookTarget`), so a DNS change
 * after save is refused rather than followed.
 */
export async function validateWebhookUrl(
    raw: string,
    options: TargetGuardOptions = {}
): Promise<string> {
    const value = raw.trim()
    if (value === '') throw new WebhookValidationError('Enter a URL')
    try {
        const url = await assertSafeNotificationUrl(value, {
            allowInsecure: true,
            ...options,
        })
        return url.toString()
    } catch (error) {
        if (error instanceof UnsafeNotificationTarget) {
            throw new WebhookValidationError(
                error.message.replace(/^Notification target/, 'Webhook target')
            )
        }
        throw new WebhookValidationError(
            error instanceof Error ? error.message : 'Invalid URL'
        )
    }
}

/**
 * Validate and normalize custom headers.
 *
 * The transport owns framing and hop-by-hop headers, and the sender computes
 * the signature/timestamp/event headers, so a subscription may not store any
 * of them. Values may not contain CR/LF: a stored newline would let a header
 * inject a second one. The returned object keeps the administrator's casing and
 * collapses case-insensitive duplicates (last write wins), like HTTP itself.
 */
export function sanitizeWebhookHeaders(
    raw: Readonly<Record<string, string>> | null | undefined
): Record<string, string> | null {
    if (raw === null || raw === undefined) return null
    const deduped = new Map<string, { name: string; value: string }>()
    for (const [name, value] of Object.entries(raw)) {
        const header = name.trim()
        if (header === '' || !HEADER_NAME.test(header))
            throw new WebhookValidationError(
                `Header name '${name}' is not valid`
            )
        if (
            (WEBHOOK_RESERVED_HEADERS as readonly string[]).includes(
                header.toLowerCase()
            )
        )
            throw new WebhookValidationError(
                `Header '${header}' is set by the sender and cannot be configured`
            )
        if (/[\r\n]/.test(value))
            throw new WebhookValidationError(
                `Header '${header}' may not contain a line break`
            )
        deduped.set(header.toLowerCase(), { name: header, value })
    }
    if (deduped.size > 32)
        throw new WebhookValidationError(
            'At most 32 custom headers are allowed'
        )
    if (deduped.size === 0) return null
    return Object.fromEntries(
        [...deduped.values()].map((entry) => [entry.name, entry.value])
    )
}

/** Deduplicate and validate the selected event types, preserving the caller's order. */
export function normalizeWebhookEventTypes(
    input: readonly string[]
): WebhookEventType[] {
    const seen = new Set<string>()
    for (const eventType of input) {
        if (!EVENT_TYPES.has(eventType))
            throw new WebhookValidationError(
                `Event type '${eventType}' is not a platform event`
            )
        seen.add(eventType)
    }
    if (seen.size === 0)
        throw new WebhookValidationError('Select at least one event type')
    if (seen.size > 30)
        throw new WebhookValidationError('At most 30 event types are allowed')
    return [...seen] as WebhookEventType[]
}

/** Validate a single event type against the vocabulary. */
export function parseWebhookEventType(value: string): WebhookEventType {
    const parsed = webhookEventTypeSchema.safeParse(value)
    if (!parsed.success)
        throw new WebhookValidationError(
            `Event type '${value}' is not a platform event`
        )
    return parsed.data
}

export function normalizeWebhookRetryPolicy(
    input: WebhookRetryPolicyPatch | undefined
): WebhookRetryPolicy {
    const parsed = webhookRetryPolicySchema.safeParse(input ?? {})
    if (!parsed.success)
        throw new WebhookValidationError(
            parsed.error.issues[0]?.message ?? 'Invalid retry policy'
        )
    return parsed.data
}

/** Merge a patch over the stored policy; an omitted field never resets it. */
export function normalizeWebhookRetryPatch(
    current: WebhookRetryPolicy,
    patch: WebhookRetryPolicyPatch
): WebhookRetryPolicy {
    const parsed = webhookRetryPolicySchema.safeParse({
        maxAttempts: patch.maxAttempts ?? current.maxAttempts,
        backoffBaseMs: patch.backoffBaseMs ?? current.backoffBaseMs,
        backoffMaxMs: patch.backoffMaxMs ?? current.backoffMaxMs,
    })
    if (!parsed.success)
        throw new WebhookValidationError(
            parsed.error.issues[0]?.message ?? 'Invalid retry policy'
        )
    return parsed.data
}

export function normalizeWebhookTimeout(value: number | undefined): number {
    if (value === undefined) return 10_000
    if (!Number.isInteger(value) || value < 1000 || value > 30_000)
        throw new WebhookValidationError(
            'Timeout must be between 1000 and 30000 milliseconds'
        )
    return value
}

/** A fresh HMAC-SHA256 key. The caller seals it; it is never returned. */
export function generateWebhookSecret(): string {
    return randomBytes(32).toString('hex')
}

/** Use the supplied secret when present, otherwise generate one. */
export function resolveWebhookSecret(input: string | undefined): string {
    if (input === undefined) return generateWebhookSecret()
    const value = input.trim()
    if (value.length < 16 || value.length > 256)
        throw new WebhookValidationError(
            'A secret must be between 16 and 256 characters'
        )
    return value
}

/**
 * Keyset cursor for the delivery ledger: `<createdAt ISO>|<id>`.
 *
 * The pair is unique and stable, so an older page never repeats or skips a row
 * when new deliveries arrive between two reads. It is opaque to the caller.
 */
export function encodeWebhookDeliveryCursor(row: {
    readonly createdAt: Date
    readonly id: string
}): string {
    return `${row.createdAt.toISOString()}|${row.id}`
}

export function decodeWebhookDeliveryCursor(
    cursor: string
): { readonly createdAt: Date; readonly id: string } | null {
    const separator = cursor.lastIndexOf('|')
    if (separator <= 0) return null
    const createdAt = new Date(cursor.slice(0, separator))
    const id = cursor.slice(separator + 1)
    if (Number.isNaN(createdAt.getTime()) || id === '') return null
    return { createdAt, id }
}

/** A backoff of `base × 2^(attempt-1)`, capped. Attempt is 1-based. */
export function webhookBackoffMs(
    policy: Pick<WebhookRetryPolicy, 'backoffBaseMs' | 'backoffMaxMs'>,
    attempt: number
): number {
    return Math.min(
        policy.backoffBaseMs * 2 ** Math.max(0, attempt - 1),
        policy.backoffMaxMs
    )
}
