import { describe, expect, it } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { platformAuditEventFromDomainEvent } from './platform-audit-events'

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
})
