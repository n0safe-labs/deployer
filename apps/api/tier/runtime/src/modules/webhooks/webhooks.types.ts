import type {
    WebhookDeliveryStatus,
    WebhookRetryPolicy,
} from '@deployer/runtime-contracts/modules/webhooks'

/**
 * The internal shapes of the outbound-webhook pipeline.
 *
 * These are plain values: the repository maps rows to them, the consumer maps
 * an outbox envelope to a delivery, the dispatcher records the outcome, and the
 * service renders the admin view. Nothing here is persisted as-is.
 */

export type WebhookSubscription = {
    readonly id: string
    readonly name: string
    readonly url: string
    readonly eventTypes: readonly string[]
    /** Null = platform-wide; a scoped subscription only receives matching events. */
    readonly projectId: string | null
    /** Null = every environment in the project (or platform-wide). */
    readonly environmentId: string | null
    readonly enabled: boolean
    readonly active: boolean
    /** Decrypted custom headers. Tests may inject a row shape directly. */
    readonly headers: Readonly<Record<string, string>> | null
    /** Decrypted HMAC secret. Never leaves the sender or the signature helper. */
    readonly secret: string
    /** Decrypted previous secret; accepted only until `previousSecretExpiresAt`. */
    readonly previousSecret: string | null
    readonly previousSecretExpiresAt: Date | null
    readonly secretRotatedAt: Date | null
    readonly timeoutMs: number
    readonly retry: WebhookRetryPolicy
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type WebhookDeliveryPayload = {
    readonly aggregateType: string
    readonly aggregateId: string
    readonly data: unknown
}

export type WebhookDeliveryRecord = {
    readonly id: string
    readonly subscriptionId: string
    readonly subscriptionName: string | null
    readonly eventId: string
    readonly eventType: string
    readonly status: WebhookDeliveryStatus
    readonly attempts: number
    readonly maxAttempts: number
    readonly nextAttemptAt: Date | null
    readonly lastStatusCode: number | null
    readonly lastError: string | null
    readonly payload: WebhookDeliveryPayload
    readonly occurredAt: Date
    readonly lockedAt: Date | null
    readonly completedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type WebhookDeliveryAttemptRecord = {
    readonly id: string
    readonly deliveryId: string
    readonly attempt: number
    readonly status: 'delivered' | 'failed'
    readonly statusCode: number | null
    readonly error: string | null
    readonly requestPayload: unknown
    readonly responseBody: string | null
    readonly startedAt: Date
    readonly finishedAt: Date
    readonly createdAt: Date
}

export type WebhookSenderResult = {
    readonly delivered: boolean
    readonly statusCode: number | null
    readonly error: string | null
    readonly requestBody: string
    readonly responseBody: string | null
    /** How many validated redirect hops were followed. */
    readonly redirects: number
}

export type ResolvedWebhookAddress = {
    readonly address: string
    readonly family: number
}
