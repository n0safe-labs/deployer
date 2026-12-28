import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import type { ServiceHealthAlertConfig } from '../alert-rules/alert-rules'

/**
 * Turns the raw bus events into the events a notification is built from (`OBS-020`).
 *
 * ── WHY A MAPPER AND NOT A SECOND PRODUCER ──────────────────────────────────
 * Runtime already writes `deployment.status.updated` inside the same transaction that
 * changes the deployment; a second producer in runtime would be a second write that can
 * be forgotten. Mapping at the consumer keeps one source of truth for the transition and
 * makes the notification vocabulary independent of the deploy status machine.
 *
 * `deployment.created`, progress updates and every other event are not incidents and stay
 * silent: an operator who wants to hear about each step would make the channel useless.
 */
export function normalizeNotificationEvent(
    event: CoreDomainEventEnvelope
): CoreDomainEventEnvelope | null {
    if (event.eventType !== 'deployment.status.updated') return event

    const payload =
        event.payload !== null && typeof event.payload === 'object'
            ? (event.payload as Record<string, unknown>)
            : {}
    const status =
        typeof payload.status === 'string' ? payload.status : undefined

    const eventType =
        status === 'failed'
            ? 'deployment.failed'
            : status === 'success'
              ? 'deployment.succeeded'
              : null
    if (eventType === null) return null

    return { ...event, eventType }
}

/** The fields the dispatcher needs to resolve a channel, read from the event or the row. */
export type EventContext = {
    readonly projectId: string | null
    readonly serviceId: string | null
    /**
     * The environment NAME the event carries (free-form since DEPLOY-007).
     * Kept for the message body; `environmentId` is what a rule targets.
     */
    readonly environment: string | null
    /** The environment row id, when the producer named a deployment. */
    readonly environmentId: string | null
    readonly serviceName: string | null
    /**
     * The service's alert columns, carried by a `service.down`/`service.up` payload
     * instead of read from `service_health_configs` here. Absent on older events and
     * on every other event type; `null` means no health alert channels.
     */
    readonly alertConfig?: ServiceHealthAlertConfig | null
}

/**
 * Read the three alert columns a health event carries. Anything else in the payload
 * object is ignored, so a producer cannot push arbitrary fields into the channel plan.
 */
export function alertConfigFromPayload(
    value: unknown
): ServiceHealthAlertConfig | null {
    if (value === null || typeof value !== 'object') return null
    const config = value as Record<string, unknown>
    return {
        alertOnFailure:
            typeof config.alertOnFailure === 'boolean'
                ? config.alertOnFailure
                : false,
        alertWebhookUrl:
            typeof config.alertWebhookUrl === 'string'
                ? config.alertWebhookUrl
                : null,
        alertEmail:
            typeof config.alertEmail === 'string' ? config.alertEmail : null,
    }
}

/**
 * Put what the row knows back on the envelope, so the message body and the project-scoped
 * channel lookup are not limited to what the producer happened to include.
 */
export function enrichNotificationEvent(
    event: CoreDomainEventEnvelope,
    context: EventContext
): CoreDomainEventEnvelope {
    const payload =
        event.payload !== null && typeof event.payload === 'object'
            ? event.payload
            : {}
    return {
        ...event,
        payload: {
            ...payload,
            ...(context.projectId === null
                ? {}
                : { projectId: context.projectId }),
            ...(context.environment === null
                ? {}
                : { environment: context.environment }),
            ...(context.serviceName === null
                ? {}
                : { service: context.serviceName }),
        },
    }
}
