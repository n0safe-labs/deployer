import { describe, expect, it } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import {
    buildWebhookDeliveryPayload,
    normalizeWebhookEventType,
    webhookEventTypesFor,
} from './webhooks.events'
import { redactWebhookError, redactWebhookValue } from './webhooks.redaction'

const event = (
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    aggregateType: 'deployment',
    aggregateId: 'deployment-1',
    eventType: 'deployment.status.updated',
    version: '1',
    occurredAt: '2026-12-08T12:00:00.000Z',
    payload: { deploymentId: 'deployment-1', status: 'building' },
    ...overrides,
})

describe('webhook event normalization', () => {
    it('maps the terminal deployment statuses to their aliases', () => {
        expect(
            normalizeWebhookEventType(event({ payload: { status: 'success' } }))
        ).toBe('deployment.succeeded')
        expect(
            normalizeWebhookEventType(event({ payload: { status: 'failed' } }))
        ).toBe('deployment.failed')
        expect(
            normalizeWebhookEventType(
                event({ payload: { status: 'cancelled' } })
            )
        ).toBe('deployment.cancelled')
    })

    it('keeps a non-terminal status on the raw event type', () => {
        expect(normalizeWebhookEventType(event())).toBe(
            'deployment.status.updated'
        )
    })

    it('passes a supported raw event through and drops the rest', () => {
        expect(
            normalizeWebhookEventType(
                event({ eventType: 'node.workloads.evacuated', payload: {} })
            )
        ).toBe('node.workloads.evacuated')
        expect(
            normalizeWebhookEventType(
                event({ eventType: 'deployment.lifecycle', payload: {} })
            )
        ).toBeNull()
    })

    it('matches both the alias and the raw status event', () => {
        expect(
            webhookEventTypesFor(event({ payload: { status: 'failed' } }))
        ).toEqual(['deployment.failed', 'deployment.status.updated'])
        expect(
            webhookEventTypesFor(event({ payload: { status: 'building' } }))
        ).toEqual(['deployment.status.updated'])
        expect(
            webhookEventTypesFor(
                event({ eventType: 'service.created', payload: {} })
            )
        ).toEqual(['service.created'])
    })
})

describe('webhook payload redaction', () => {
    it('redacts credential-shaped keys and keeps operational data', () => {
        const payload = buildWebhookDeliveryPayload(
            event({
                payload: {
                    deploymentId: 'deployment-1',
                    status: 'failed',
                    token: 'super-secret-token',
                    nested: { password: 'hunter2', safe: 'yes' },
                },
            })
        )
        expect(payload).toEqual({
            aggregateType: 'deployment',
            aggregateId: 'deployment-1',
            data: {
                deploymentId: 'deployment-1',
                status: 'failed',
                token: '[redacted]',
                nested: { password: '[redacted]', safe: 'yes' },
            },
        })
    })

    it('bounds long strings, arrays, depth and cycles', () => {
        const cycle: Record<string, unknown> = { safe: 'value' }
        cycle.self = cycle
        const redacted = redactWebhookValue(
            {
                long: 'x'.repeat(20),
                list: [1, 2, 3, 4],
                cycle,
            },
            { maxString: 5, maxArray: 2, maxDepth: 2 }
        )
        expect(redacted).toMatchObject({
            long: 'xxxxx…',
            list: [1, 2, '[truncated]'],
            cycle: { safe: 'value', self: '[truncated]' },
        })
    })

    it('keeps a diagnostic one line and redacts an inline token', () => {
        expect(redactWebhookError('upstream failed\n token=super-secret')).toBe(
            'upstream failed token=[redacted]'
        )
    })
})
