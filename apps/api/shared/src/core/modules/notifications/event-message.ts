import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { eventDefinition } from './events.registry'
import { isNotifiableEvent, isRecoveryEvent, type NotificationMessage } from './types'

import type { NotificationSeverity } from './events.registry'

/** The payload shape the events we understand carry. Everything is optional: payloads evolve. */
type EventPayload = {
    readonly service?: unknown
    readonly deploymentId?: unknown
    readonly projectId?: unknown
    readonly environment?: unknown
    readonly commitSha?: unknown
    readonly status?: unknown
    readonly indicators?: readonly {
        readonly name?: unknown
        readonly status?: unknown
    }[]
    readonly link?: unknown
}

const asString = (value: unknown): string | null =>
    typeof value === 'string' && value.length > 0 ? value : null

const payloadOf = (event: CoreDomainEventEnvelope): EventPayload =>
    event.payload !== null && typeof event.payload === 'object'
        ? event.payload
        : {}

const labelFor = (
    event: CoreDomainEventEnvelope,
    payload: EventPayload
): string => {
    // The service name is the fact an operator recognises; a run id is not.
    const service = asString(payload.service)
    if (service !== null) return service
    if (event.aggregateType === 'deployment')
        return asString(payload.deploymentId) ?? event.aggregateId
    return event.aggregateId
}

/** The registry owns the copy; a type without an entry has no template. */
const titleFor = (eventType: string, label: string): string =>
    eventDefinition(eventType)?.title(label) ?? `${eventType} — ${label}`

const severityFor = (eventType: string): NotificationSeverity => {
    if (isRecoveryEvent(eventType)) return 'resolved'
    if (eventType.endsWith('.failed') || eventType.endsWith('.down'))
        return 'critical'
    return eventDefinition(eventType)?.severity ?? 'info'
}

/** The deep link an actionable event must carry (33 §2.6: none did). */
const linkFor = (
    event: CoreDomainEventEnvelope,
    payload: EventPayload
): string | null => {
    const definition = eventDefinition(event.eventType)
    if (definition === null) return asString(payload.link)
    return definition.link({
        aggregateId: event.aggregateId,
        payload: payload,
    })
}

/** A one-line summary of the facts the payload actually carries. */
const bodyFor = (
    event: CoreDomainEventEnvelope,
    payload: EventPayload
): string => {
    const facts: string[] = []
    const environment = asString(payload.environment)
    const commit = asString(payload.commitSha)
    const status = asString(payload.status)
    if (environment !== null) facts.push(`environment: ${environment}`)
    if (commit !== null) facts.push(`commit: ${commit.slice(0, 7)}`)
    if (status !== null) facts.push(`status: ${status}`)

    const failing = (payload.indicators ?? [])
        .filter((indicator) => asString(indicator.status) !== 'up')
        .map((indicator) => asString(indicator.name))
        .filter((name): name is string => name !== null)
    if (failing.length > 0) facts.push(`failing: ${failing.join(', ')}`)

    const detail =
        facts.length > 0
            ? facts.join(' · ')
            : `${event.aggregateType} ${event.aggregateId}`
    return `${event.eventType}${isRecoveryEvent(event.eventType) ? ' — recovered' : ''} (${detail})`
}

/**
 * Turn a domain event into a channel-neutral message.
 *
 * Returns `null` for an event the platform does not notify on: silently pretending
 * every event is a notification would soon make every channel noise.
 */
export function buildNotificationMessage(
    event: CoreDomainEventEnvelope
): NotificationMessage | null {
    if (!isNotifiableEvent(event.eventType)) return null

    const payload = payloadOf(event)
    const label = labelFor(event, payload)

    return {
        eventId: event.eventId,
        eventType: event.eventType,
        severity: severityFor(event.eventType),
        title: titleFor(event.eventType, label),
        body: bodyFor(event, payload),
        resourceKey: `${event.aggregateType}:${event.aggregateId}`,
        projectId: asString(payload.projectId),
        occurredAt: event.occurredAt,
        link: linkFor(event, payload),
    }
}
