import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import {
    deploymentFailureFingerprint,
    serviceDownFingerprint,
} from './attention-fingerprints/attention-fingerprints'

import type { AttentionSharedWrite } from './attention-item.model'

/**
 * What one outbox envelope asks the inbox to do.
 *
 * ── WHY AN OPERATION AND NOT A DIRECT WRITE ────────────────────────────────
 * The mapping from an event to a row is a pure decision about the vocabulary
 * (`deployment.status.updated` with `status: failed` is a failure; a success is a
 * recovery). Keeping it separate from the store lets the spec pin every branch,
 * including the two service-up producers that spell their payload differently.
 */
export type AttentionEventOperation =
    | { readonly type: 'upsert'; readonly row: AttentionSharedWrite }
    | {
          readonly type: 'resolve'
          readonly sourceType: 'deployment' | 'service'
          readonly sourceId: string
          readonly at: string
      }

const payloadOf = (
    event: CoreDomainEventEnvelope
): Readonly<Record<string, unknown>> =>
    event.payload !== null && typeof event.payload === 'object'
        ? (event.payload as Readonly<Record<string, unknown>>)
        : {}

const text = (
    payload: Readonly<Record<string, unknown>>,
    key: string
): string | null => {
    const value = payload[key]
    return typeof value === 'string' && value.length > 0 ? value : null
}

const RECOVERED_DEPLOYMENT_STATUSES = new Set(['success', 'cancelled'])

/**
 * The inbox action for one envelope, or null when it is not its business.
 *
 * ── WHY `deployment.status.updated` IS THE MAIN TRIGGER ────────────────────
 * The runtime writes ONE status event in the transaction that changes a run;
 * `deployment.failed`/`deployment.recovered` are aliases used by webhooks and
 * notification vocabulary, not a second producer. Handling both shapes means the
 * consumer still works if an explicit alias is emitted, without inventing a
 * second event for the runtime to forget.
 *
 * ── WHY A FAILURE UPSERT NEVER REOPENS ─────────────────────────────────────
 * The outbox is at-least-once. A failure envelope can arrive after the recovery
 * was processed, and reopening then would resurrect a resolved row forever. A
 * genuine new failure carries a new deployment id (new fingerprint) and inserts a
 * fresh row instead; a redelivery of the same envelope is a no-op.
 */
export function attentionOperationOf(
    event: CoreDomainEventEnvelope
): AttentionEventOperation | null {
    const payload = payloadOf(event)
    const status = text(payload, 'status')

    if (
        event.eventType === 'deployment.status.updated' ||
        event.eventType === 'deployment.failed' ||
        event.eventType === 'deployment.recovered' ||
        event.eventType === 'deployment.succeeded'
    ) {
        const deploymentId = text(payload, 'deploymentId') ?? event.aggregateId
        // An explicit alias may omit serviceId; the deployment is then the best
        // identity available for both the row and a later resolution.
        const serviceId = text(payload, 'serviceId') ?? deploymentId
        const failed =
            event.eventType === 'deployment.failed' ||
            (event.eventType === 'deployment.status.updated' &&
                status === 'failed')
        const recovered =
            event.eventType === 'deployment.recovered' ||
            event.eventType === 'deployment.succeeded' ||
            (event.eventType === 'deployment.status.updated' &&
                status !== null &&
                RECOVERED_DEPLOYMENT_STATUSES.has(status))

        if (failed) {
            const serviceName = text(payload, 'service')
            const error = text(payload, 'errorMessage')
            return {
                type: 'upsert',
                row: {
                    conditionId: `deployment:${serviceId}`,
                    fingerprint: deploymentFailureFingerprint(
                        serviceId,
                        deploymentId
                    ),
                    kind: 'deployment',
                    sourceType: 'deployment',
                    sourceId: serviceId,
                    projectId: text(payload, 'projectId'),
                    serviceId,
                    severity: 'blocking',
                    title: `${serviceName ?? serviceId} — last deployment failed`,
                    detail:
                        error === null
                            ? `Deployment ${deploymentId} failed.`
                            : `Deployment ${deploymentId} failed · ${error}`,
                    href: `/releases?run=${encodeURIComponent(deploymentId)}`,
                    ownerCapability: 'deployment:create',
                    firstSeenAt: event.occurredAt,
                    lastSeenAt: event.occurredAt,
                    resolvedAt: null,
                },
            }
        }
        if (recovered) {
            return {
                type: 'resolve',
                sourceType: 'deployment',
                sourceId: serviceId,
                at: event.occurredAt,
            }
        }
        return null
    }

    if (event.eventType === 'service.down') {
        // Two producers exist: fleet's health probe carries serviceId, the tier's
        // own transition sink only carries the aggregate id. Accept both.
        const serviceId = text(payload, 'serviceId') ?? event.aggregateId
        const serviceName = text(payload, 'service') ?? serviceId
        return {
            type: 'upsert',
            row: {
                conditionId: `service:${serviceId}`,
                fingerprint: serviceDownFingerprint(
                    serviceId,
                    event.occurredAt
                ),
                kind: 'service',
                sourceType: 'service',
                sourceId: serviceId,
                projectId: text(payload, 'projectId'),
                serviceId,
                severity: 'blocking',
                title: `${serviceName} is down`,
                detail: 'The service stopped answering its health check.',
                href: '/projects',
                ownerCapability: 'deployment:create',
                firstSeenAt: event.occurredAt,
                lastSeenAt: event.occurredAt,
                resolvedAt: null,
            },
        }
    }

    if (event.eventType === 'service.up') {
        const serviceId = text(payload, 'serviceId') ?? event.aggregateId
        return {
            type: 'resolve',
            sourceType: 'service',
            sourceId: serviceId,
            at: event.occurredAt,
        }
    }

    return null
}
