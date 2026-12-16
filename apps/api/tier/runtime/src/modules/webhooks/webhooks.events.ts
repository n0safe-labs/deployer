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

export type WebhookEventScope = {
    readonly projectId: string | null
    readonly environmentId: string | null
}

const stringOrNull = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value : null

/**
 * The project/environment an event belongs to, read only from explicit fields.
 * A missing field stays null: a scoped subscription never matches a null scope,
 * so an event that does not name its project cannot leak to a scoped hook.
 */
export function webhookEventScope(
    event: CoreDomainEventEnvelope
): WebhookEventScope {
    const metadata =
        event.metadata !== null &&
        typeof event.metadata === 'object' &&
        event.metadata !== undefined
            ? (event.metadata as Record<string, unknown>)
            : {}
    const payload =
        event.payload !== null && typeof event.payload === 'object'
            ? (event.payload as Record<string, unknown>)
            : {}
    return {
        projectId:
            stringOrNull(payload.projectId) ?? stringOrNull(metadata.projectId),
        environmentId:
            stringOrNull(payload.environmentId) ??
            stringOrNull(metadata.environmentId),
    }
}

/** Does this subscription's scope include the event? Unscoped matches all. */
export function webhookSubscriptionMatchesScope(
    subscription: {
        readonly projectId: string | null
        readonly environmentId: string | null
    },
    scope: WebhookEventScope
): boolean {
    if (
        subscription.projectId !== null &&
        subscription.projectId !== scope.projectId
    ) {
        return false
    }
    if (
        subscription.environmentId !== null &&
        subscription.environmentId !== scope.environmentId
    ) {
        return false
    }
    return true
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
