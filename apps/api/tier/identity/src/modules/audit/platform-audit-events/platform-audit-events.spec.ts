import { describe, expect, it } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import {
    PLATFORM_AUDIT_ACTIONS,
    platformAuditEventFromDomainEvent,
} from './platform-audit-events'

const event = (
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: '11111111-1111-4111-8111-111111111111',
    aggregateType: 'deployment',
    aggregateId: 'deployment-1',
    eventType: 'deployment.status.updated',
    version: '1',
    occurredAt: '2026-11-17T10:00:00.000Z',
    payload: {
        deploymentId: 'deployment-1',
        serviceId: 'service-1',
        status: 'failed',
    },
    ...overrides,
})

describe('platformAuditEventFromDomainEvent', () => {
    it('records a failed deployment with its target and facts', () => {
        expect(platformAuditEventFromDomainEvent(event())).toEqual({
            action: 'deployment-failed',
            actorId: undefined,
            targetId: 'deployment-1',
            detail: {
                source: 'event',
                serviceId: 'service-1',
                status: 'failed',
            },
        })
    })

    it('records a successful deployment', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({ payload: { status: 'success' } })
            )?.action
        ).toBe('deployment-succeeded')
    })

    it('carries the actor the producer named', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    eventType: 'deployment.created',
                    payload: { triggeredBy: 'user-1' },
                })
            )
        ).toMatchObject({ action: 'deployment-created', actorId: 'user-1' })
    })

    it('ignores in-flight deployment progress', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({ payload: { status: 'building' } })
            )
        ).toBeNull()
    })

    it('records a service change with its project', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    aggregateType: 'service',
                    aggregateId: 'service-1',
                    eventType: 'service.updated',
                    payload: { projectId: 'project-1' },
                })
            )
        ).toMatchObject({
            action: 'service-updated',
            targetId: 'service-1',
            detail: { projectId: 'project-1' },
        })
    })

    it('records node transitions', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    aggregateType: 'node',
                    aggregateId: 'n1',
                    eventType: 'node.down',
                    payload: { nodeId: 'n1' },
                })
            )
        ).toMatchObject({ action: 'node-down', targetId: 'n1' })
    })

    it('records a break-glass release with its actor, scope and reason', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    aggregateId: 'deployment-9',
                    eventType: 'deployment.break_glass',
                    payload: {
                        deploymentId: 'deployment-9',
                        actorId: 'user-7',
                        scope: 'approval',
                        reason: 'incident 4711',
                    },
                })
            )
        ).toEqual({
            action: 'deployment-break-glass',
            actorId: 'user-7',
            targetId: 'deployment-9',
            detail: {
                source: 'event',
                scope: 'approval',
                reason: 'incident 4711',
            },
        })
    })

    it('does not invent an action for an unknown event', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({ eventType: 'something.else' })
            )
        ).toBeNull()
    })

    it('carries organization attribution from the payload when present', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    eventType: 'deployment.created',
                    payload: { organizationId: 'org-1', projectId: 'p-1' },
                })
            )
        ).toEqual({
            action: 'deployment-created',
            actorId: undefined,
            targetId: 'deployment-1',
            organizationId: 'org-1',
            detail: {
                source: 'event',
                organizationId: 'org-1',
                projectId: 'p-1',
            },
        })
    })

    it('reads organization attribution nested in payload detail', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    eventType: 'service.updated',
                    payload: { detail: { organizationId: 'org-2' } },
                })
            )
        ).toMatchObject({
            action: 'service-updated',
            organizationId: 'org-2',
            detail: { source: 'event', organizationId: 'org-2' },
        })
    })

    it('leaves organization attribution absent when the event names none', () => {
        const mapped = platformAuditEventFromDomainEvent(event())
        expect(mapped).not.toHaveProperty('organizationId')
        expect(mapped?.detail).not.toHaveProperty('organizationId')
    })
})

describe('B07 governance vocabulary', () => {
    const governanceActions = [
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
    ] as const

    it('includes every governance action in the closed union', () => {
        for (const action of governanceActions) {
            expect(PLATFORM_AUDIT_ACTIONS).toContain(action)
        }
    })

    it('includes the access-elevation lifecycle actions', () => {
        for (const action of [
            'access-elevation-requested',
            'access-elevation-activated',
            'access-elevation-revoked',
            'access-elevation-expired',
        ]) {
            expect(PLATFORM_AUDIT_ACTIONS).toContain(action)
        }
    })

    it('maps plan.changed with the plan id and actor', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    aggregateType: 'plan',
                    aggregateId: 'plan-pro',
                    eventType: 'plan.changed',
                    payload: { planId: 'plan-pro', actorId: 'user-1' },
                })
            )
        ).toEqual({
            action: 'plan-changed',
            actorId: 'user-1',
            targetId: 'plan-pro',
            detail: { source: 'event', planId: 'plan-pro' },
        })
    })

    it('maps plan.updated as the same semantic change', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    aggregateType: 'plan',
                    aggregateId: 'plan-team',
                    eventType: 'plan.updated',
                    payload: { planId: 'plan-team' },
                })
            )?.action
        ).toBe('plan-changed')
    })

    it('maps quota.exceeded with the quota facts', () => {
        expect(
            platformAuditEventFromDomainEvent(
                event({
                    aggregateType: 'project',
                    aggregateId: 'project-1',
                    eventType: 'quota.exceeded',
                    payload: {
                        projectId: 'project-1',
                        quota: 'services',
                        limit: 10,
                        used: 11,
                    },
                })
            )
        ).toMatchObject({
            action: 'quota-exceeded',
            targetId: 'project-1',
            detail: {
                source: 'event',
                projectId: 'project-1',
                quota: 'services',
                limit: 10,
                used: 11,
            },
        })
    })

    it('leaves ambiguous governance families to their explicit recorders', () => {
        for (const eventType of [
            'access.review.completed',
            'retention.enforced',
            'evidence.generated',
        ]) {
            expect(
                platformAuditEventFromDomainEvent(event({ eventType }))
            ).toBeNull()
        }
    })
})
