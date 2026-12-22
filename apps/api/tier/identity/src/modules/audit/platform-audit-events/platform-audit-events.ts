import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import type { NewAuditEvent } from '../audit.repository'

/**
 * The platform actions the audit viewer reads (`OBS-073`).
 *
 * The auth trail already names sign-in/role/invite/approval. These are the platform
 * actions that were only visible as raw outbox rows: a deployment moved, a service
 * changed, a node went down. They live in the same append-only table because the UI asks
 * one question ("who changed what, when") and two tables would make it ask twice.
 */
export const PLATFORM_AUDIT_ACTIONS = [
    'deployment-created',
    'deployment-succeeded',
    'deployment-failed',
    'deployment-cancelled',
    'deployment-deleted',
    'deployment-break-glass',
    'service-created',
    'service-updated',
    'service-deleted',
    'node-down',
    'node-up',
    'organization-created',
    'organization-updated',
    'organization-deleted',
    'organization-switched',
    'organization-member-role-changed',
    'organization-member-removed',
    'organization-member-left',
    'organization-ownership-transferred',
    'organization-mfa-policy-updated',
    'organization-mfa-policy-cleared',
    'service-account-created',
    'service-account-revoked',
    'service-account-token-minted',
    'service-account-token-rotated',
    'service-account-token-revoked',
    'organization-invitation-created',
    'organization-invitation-revoked',
    'organization-invitation-accepted',
    'organization-invitation-declined',
    // B07 governance vocabulary. These are recorded explicitly by the
    // retention, access-review and compliance services; the domain-event
    // mapper only claims the two unambiguous families below.
    'retention-policy-changed',
    'retention-enforced',
    'retention-enforcement-failed',
    'legal-hold-created',
    'legal-hold-released',
    'access-review-created',
    'access-review-completed',
    'access-review-revocations-applied',
    'evidence-bundle-generated',
    'dsar-exported',
    'dsar-erasure-refused',
    'dsar-erasure-completed',
    'plan-changed',
    'quota-exceeded',
    'sso-sign-in',
    'api-key-used',
    'access-denied',
    // Access-elevation lifecycle vocabulary recorded explicitly by the elevation worker.
    'access-elevation-requested',
    'access-elevation-activated',
    'access-elevation-revoked',
    'access-elevation-expired',
] as const

export type PlatformAuditAction = (typeof PLATFORM_AUDIT_ACTIONS)[number]

const payloadOf = (event: CoreDomainEventEnvelope): Record<string, unknown> =>
    event.payload !== null && typeof event.payload === 'object'
        ? (event.payload as Record<string, unknown>)
        : {}

const actorOf = (payload: Record<string, unknown>): string | undefined => {
    for (const key of ['actorId', 'triggeredBy', 'userId']) {
        const value = payload[key]
        if (typeof value === 'string' && value.length > 0) return value
    }
    return undefined
}

const nonEmptyText = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

const organizationOf = (
    payload: Record<string, unknown>
): string | undefined => {
    const direct = nonEmptyText(payload.organizationId)
    if (direct !== undefined) return direct
    const nested = payload.detail
    if (nested !== null && typeof nested === 'object') {
        return nonEmptyText((nested as Record<string, unknown>).organizationId)
    }
    return undefined
}

const deploymentAction = (status: unknown): PlatformAuditAction | null => {
    switch (status) {
        case 'failed':
            return 'deployment-failed'
        case 'success':
            return 'deployment-succeeded'
        case 'cancelled':
            return 'deployment-cancelled'
        default:
            return null
    }
}

/**
 * One domain event → at most one audit row.
 *
 * In-flight events (queued/building) are not audit entries: they are progress, and a row
 * per phase would bury the decisions the History tab exists to show. An unknown event is
 * ignored instead of being written with a guessed action: a filter that cannot name the
 * action is worse than no row.
 */
export function platformAuditEventFromDomainEvent(
    event: CoreDomainEventEnvelope
): (NewAuditEvent & { readonly action: PlatformAuditAction }) | null {
    const payload = payloadOf(event)
    const actorId = actorOf(payload)
    const organizationId = organizationOf(payload)
    const detail: Record<string, unknown> = { source: 'event' }
    if (organizationId !== undefined) detail.organizationId = organizationId
    const attribution = organizationId === undefined ? {} : { organizationId }

    const projectId = payload.projectId
    if (typeof projectId === 'string') detail.projectId = projectId
    const serviceId = payload.serviceId
    if (typeof serviceId === 'string') detail.serviceId = serviceId
    const status = payload.status
    if (typeof status === 'string') detail.status = status
    // Break glass carries why it bypassed the gate, and which gate it bypassed.
    const scope = payload.scope
    if (typeof scope === 'string') detail.scope = scope
    const reason = payload.reason
    if (typeof reason === 'string') detail.reason = reason
    // Plan/quota events name the plan and the quota they crossed; both are
    // labels or numbers, never a value the event is about.
    const planId = payload.planId
    if (typeof planId === 'string') detail.planId = planId
    const quota = payload.quota
    if (typeof quota === 'string') detail.quota = quota
    const limit = payload.limit
    if (typeof limit === 'number') detail.limit = limit
    const used = payload.used
    if (typeof used === 'number') detail.used = used

    switch (event.eventType) {
        case 'deployment.created':
            return {
                action: 'deployment-created',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'deployment.status.updated': {
            const action = deploymentAction(status)
            return action === null
                ? null
                : {
                      action,
                      actorId,
                      targetId: event.aggregateId,
                      detail,
                      ...attribution,
                  }
        }
        case 'deployment.deleted':
            return {
                action: 'deployment-deleted',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'deployment.break_glass':
            return {
                action: 'deployment-break-glass',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'service.created':
            return {
                action: 'service-created',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'service.updated':
            return {
                action: 'service-updated',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'service.deleted':
            return {
                action: 'service-deleted',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'node.down':
            return {
                action: 'node-down',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'node.up':
            return {
                action: 'node-up',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'plan.changed':
        case 'plan.updated':
            return {
                action: 'plan-changed',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        case 'quota.exceeded':
            return {
                action: 'quota-exceeded',
                actorId,
                targetId: event.aggregateId,
                detail,
                ...attribution,
            }
        default:
            return null
    }
}
