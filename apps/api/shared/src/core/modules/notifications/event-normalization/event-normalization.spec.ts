import { describe, expect, it } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import {
    alertConfigFromPayload,
    enrichNotificationEvent,
    normalizeNotificationEvent,
} from './event-normalization'

const event = (
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: '11111111-1111-4111-8111-111111111111',
    aggregateType: 'deployment',
    aggregateId: 'deployment-1',
    eventType: 'deployment.status.updated',
    version: '1',
    occurredAt: '2026-11-17T10:00:00.000Z',
    payload: { deploymentId: 'deployment-1', status: 'failed' },
    ...overrides,
})

describe('normalizeNotificationEvent', () => {
    it('maps a failed deployment status to deployment.failed', () => {
        expect(normalizeNotificationEvent(event())?.eventType).toBe(
            'deployment.failed'
        )
    })

    it('maps a successful deployment status to deployment.succeeded', () => {
        expect(
            normalizeNotificationEvent(
                event({ payload: { status: 'success' } })
            )?.eventType
        ).toBe('deployment.succeeded')
    })

    it('drops an in-flight deployment status', () => {
        expect(
            normalizeNotificationEvent(
                event({ payload: { status: 'building' } })
            )
        ).toBeNull()
    })

    it('passes every other event through unchanged', () => {
        const down = event({
            eventType: 'service.down',
            aggregateType: 'service',
        })
        expect(normalizeNotificationEvent(down)).toBe(down)
    })
})

describe('alertConfigFromPayload', () => {
    it('carries the payload alert config into the resolved context', () => {
        expect(
            alertConfigFromPayload({
                alertOnFailure: true,
                alertWebhookUrl: 'https://hooks.example.com/health',
                alertEmail: 'ops@example.com',
            })
        ).toEqual({
            alertOnFailure: true,
            alertWebhookUrl: 'https://hooks.example.com/health',
            alertEmail: 'ops@example.com',
        })
    })

    it('resolves null when the payload carries no alert config', () => {
        expect(alertConfigFromPayload(undefined)).toBeNull()
        expect(alertConfigFromPayload(null)).toBeNull()
    })
})

describe('enrichNotificationEvent', () => {
    it('adds the resolved project and environment without dropping the payload', () => {
        const enriched = enrichNotificationEvent(event(), {
            projectId: 'project-1',
            serviceId: 'service-1',
            environment: 'production',
            environmentId: 'environment-1',
            serviceName: 'api',
        })

        expect(enriched.payload).toEqual({
            deploymentId: 'deployment-1',
            status: 'failed',
            projectId: 'project-1',
            environment: 'production',
            service: 'api',
        })
    })
})
