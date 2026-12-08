import type { WebhookDeliveryPayload } from './webhooks.types'

export type WebhookEventBodyInput = {
    readonly eventId: string
    readonly eventType: string
    readonly occurredAt: Date
    readonly payload: WebhookDeliveryPayload
}

/**
 * The JSON body a subscription receives.
 *
 * It is a projection of the envelope, not the envelope itself: `eventId` is
 * renamed to `id`, the aggregate becomes one nested object, and the payload is
 * the already-redacted snapshot. `JSON.stringify` over this fixed shape is
 * deterministic, which is what makes a retry byte-identical to its first
 * attempt.
 */
export function buildWebhookBody(input: WebhookEventBodyInput): string {
    return JSON.stringify({
        id: input.eventId,
        type: input.eventType,
        occurredAt: input.occurredAt.toISOString(),
        aggregate: {
            type: input.payload.aggregateType,
            id: input.payload.aggregateId,
        },
        data: input.payload.data,
    })
}
