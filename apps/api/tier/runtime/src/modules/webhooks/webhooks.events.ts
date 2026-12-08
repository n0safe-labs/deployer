import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { WebhookEventType } from '@deployer/runtime-contracts/modules/webhooks'
import { WEBHOOK_EVENT_TYPES } from '@deployer/runtime-contracts/modules/webhooks'

import { redactWebhookPayload } from './webhooks.redaction'

import type { WebhookDeliveryPayload } from './webhooks.types'

const SUPPORTED: ReadonlySet<string> = new Set(WEBHOOK_EVENT_TYPES)

/**
 * Map an outbox envelope to the webhook vocabulary.
 *
 * `deployment.succeeded` / `deployment.failed` / `deployment.cancelled` are
 * aliases over the ONE `deployment.status.updated` event, the same mapping the
 * notification normalizer applies. There is deliberately no second producer:
 * the runtime already writes the status event in the transaction that changes
 * the deployment, and a webhook listener must not invent a second write that
 * can be forgotten.
 *
 * Returns null for every event the vocabulary does not contain, so the consumer
 * stays silent on build-progress and lifecycle chatter.
 */
export function normalizeWebhookEventType(
    event: CoreDomainEventEnvelope
): WebhookEventType | null {
    if (event.eventType === 'deployment.status.updated') {
        const status = statusOf(event)
        if (status === 'failed') return 'deployment.failed'
        if (status === 'success') return 'deployment.succeeded'
        if (status === 'cancelled') return 'deployment.cancelled'
        return 'deployment.status.updated'
    }
    return SUPPORTED.has(event.eventType)
        ? (event.eventType as WebhookEventType)
        : null
}

/**
 * Every selection that should match this event.
 *
 * A subscriber to `deployment.status.updated` receives every status change; a
 * subscriber to `deployment.failed` receives only the terminal failure. The
 * normalized type is the body's `type`; the raw type is only used for matching.
 */
export function webhookEventTypesFor(
    event: CoreDomainEventEnvelope
): readonly WebhookEventType[] {
    const normalized = normalizeWebhookEventType(event)
    if (normalized === null) return []
    return normalized === event.eventType
        ? [normalized]
        : [normalized, 'deployment.status.updated']
}

/** The payload snapshot stored on the delivery and signed on every attempt. */
export function buildWebhookDeliveryPayload(
    event: CoreDomainEventEnvelope
): WebhookDeliveryPayload {
    return {
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        data: redactWebhookPayload(event.payload),
    }
}

function statusOf(event: CoreDomainEventEnvelope): string | null {
    if (event.payload === null || typeof event.payload !== 'object') return null
    const status = (event.payload as Record<string, unknown>).status
    return typeof status === 'string' ? status : null
}
