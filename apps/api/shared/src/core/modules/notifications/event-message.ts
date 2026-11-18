import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import {
    isNotifiableEvent,
    isRecoveryEvent,
    type NotificationMessage,
    type NotificationSeverity,
} from './types'

/** The payload shape the events we understand carry. Everything is optional: payloads evolve. */
type EventPayload = {
    readonly service?: unknown
    readonly deploymentId?: unknown
    readonly projectId?: unknown
    readonly environment?: unknown
    readonly commitSha?: unknown
    readonly status?: unknown
    readonly host?: unknown
    readonly notAfter?: unknown
    readonly memberId?: unknown
    readonly nodeId?: unknown
    readonly name?: unknown
    readonly latestHandshakeAt?: unknown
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
    if (event.aggregateType === 'service')
        return asString(payload.service) ?? event.aggregateId
    if (event.aggregateType === 'deployment')
        return asString(payload.deploymentId) ?? event.aggregateId
    if (event.aggregateType === 'certificate')
        return asString(payload.host) ?? event.aggregateId
    if (event.aggregateType === 'mesh-link')
        return (
            asString(payload.nodeId) ??
            asString(payload.name) ??
            asString(payload.memberId) ??
            event.aggregateId
        )
    return event.aggregateId
}

const titleFor = (eventType: string, label: string): string => {
    switch (eventType) {
        case 'deployment.failed':
            return `Deployment failed — ${label}`
        case 'deployment.succeeded':
            return `Deployment succeeded — ${label}`
        case 'service.down':
            return `Service down — ${label}`
        case 'service.up':
            return `Service recovered — ${label}`
        case 'node.down':
            return `Node down — ${label}`
        case 'node.up':
            return `Node recovered — ${label}`
        case 'mesh.link.down':
            return `Mesh link down — ${label}`
        case 'mesh.link.up':
            return `Mesh link recovered — ${label}`
        case 'mesh.link.relayed':
            return `Mesh link relayed — ${label}`
        case 'mesh.handshake.stale':
            return `Mesh handshake stale — ${label}`
        case 'certificate.expiring':
            return `Certificate expiring — ${label}`
        case 'certificate.expired':
            return `Certificate expired — ${label}`
        case 'certificate.renewed':
            return `Certificate renewed — ${label}`
        default:
            return `${eventType} — ${label}`
    }
}

const severityFor = (eventType: string): NotificationSeverity => {
    if (isRecoveryEvent(eventType)) return 'resolved'
    if (eventType === 'certificate.expiring') return 'warning'
    if (eventType === 'mesh.handshake.stale') return 'warning'
    if (eventType === 'mesh.link.relayed') return 'warning'
    if (eventType.endsWith('.failed') || eventType.endsWith('.down'))
        return 'critical'
    if (eventType.endsWith('.expired')) return 'critical'
    return 'info'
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
    const notAfter = asString(payload.notAfter)
    if (notAfter !== null) facts.push(`expires: ${notAfter}`)
    const latestHandshakeAt = asString(payload.latestHandshakeAt)
    if (latestHandshakeAt !== null)
        facts.push(`last handshake: ${latestHandshakeAt}`)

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
    const link = asString(payload.link)

    return {
        eventId: event.eventId,
        eventType: event.eventType,
        severity: severityFor(event.eventType),
        title: titleFor(event.eventType, label),
        body: bodyFor(event, payload),
        resourceKey: `${event.aggregateType}:${event.aggregateId}`,
        projectId: asString(payload.projectId),
        occurredAt: event.occurredAt,
        link,
    }
}
