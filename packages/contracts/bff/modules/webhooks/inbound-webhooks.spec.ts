import { describe, expect, it } from 'vitest'

import {
    inboundWebhookCreateContract,
    inboundWebhookEndpointCreateSchema,
    inboundWebhookEndpointSchema,
    inboundWebhookEndpointUpdateSchema,
    inboundWebhookEventStatusSchema,
    inboundWebhookEventTypesSchema,
    inboundWebhookListContract,
    inboundWebhookRotateSecretSchema,
    inboundWebhooksContract,
} from './inbound-webhooks'

const ENDPOINT_ID = '11111111-1111-4111-8111-111111111111'
const RUNBOOK_ID = '22222222-2222-4222-8222-222222222222'

const endpoint = {
    id: ENDPOINT_ID,
    organizationId: 'org-a',
    projectId: null,
    name: 'Deploy events',
    enabled: true,
    authMode: 'hmac_sha256' as const,
    eventTypes: ['deployment.*'],
    maxPayloadBytes: 65_536,
    rateLimitPerMinute: 60,
    runbookId: RUNBOOK_ID,
    runbookTriggerConfig: { dedupeKey: 'deploy:*' },
    secretConfigured: true,
    secretRotatedAt: null,
    previousSecretExpiresAt: null,
    rowVersion: 1,
    createdBy: 'admin-1',
    updatedBy: null,
    createdAt: '2026-12-16T12:00:00.000Z',
    updatedAt: '2026-12-16T12:00:00.000Z',
}

const openapi = (contract: unknown) =>
    (
        contract as {
            '~orpc': {
                meta: { '~openapi': { method: string; path: string } }
            }
        }
    )['~orpc'].meta['~openapi']

describe('BFF inbound webhooks contract', () => {
    it('mounts admin procedures under /inbound-webhooks with stable paths', () => {
        expect(Object.keys(inboundWebhooksContract)).toEqual([
            'list',
            'listEvents',
            'getEvent',
            'get',
            'create',
            'update',
            'enable',
            'disable',
            'rotateSecret',
            'delete',
            'test',
        ])
        expect(openapi(inboundWebhookListContract)).toMatchObject({
            method: 'GET',
            path: '/inbound-webhooks',
        })
        expect(openapi(inboundWebhookCreateContract)).toMatchObject({
            method: 'POST',
            path: '/inbound-webhooks',
        })
    })

    it('validates bounded event patterns and the create/update bodies', () => {
        expect(
            inboundWebhookEventTypesSchema.parse(['deployment.failed', '*'])
        ).toEqual(['deployment.failed', '*'])
        for (const bad of [
            [],
            ['*foo'],
            ['deploy*ment'],
            ['x'.repeat(201)],
            ['bad event'],
        ]) {
            expect(inboundWebhookEventTypesSchema.safeParse(bad).success).toBe(
                false
            )
        }
        const parsed = inboundWebhookEndpointCreateSchema.parse({
            name: ' Deploy events ',
            eventTypes: ['deployment.*'],
            runbookId: RUNBOOK_ID,
        })
        expect(parsed).toMatchObject({
            name: 'Deploy events',
            enabled: true,
            authMode: 'hmac_sha256',
            maxPayloadBytes: 65_536,
            rateLimitPerMinute: 60,
            runbookTriggerConfig: {},
        })
        // A label-only update must not inject defaults.
        expect(
            inboundWebhookEndpointUpdateSchema.parse({
                name: 'Renamed',
                expectedRowVersion: 2,
            })
        ).toEqual({ name: 'Renamed', expectedRowVersion: 2 })
    })

    it('never exposes secrets on read shapes and reveals once on create/rotate', () => {
        const parsed = inboundWebhookEndpointSchema.parse(endpoint)
        expect('secret' in parsed).toBe(false)
        expect('previousSecret' in parsed).toBe(false)
        expect(parsed.secretConfigured).toBe(true)
        expect(inboundWebhookRotateSecretSchema.parse({}).graceSeconds).toBe(
            3_600
        )
        expect(
            inboundWebhookRotateSecretSchema.safeParse({ graceSeconds: -1 })
                .success
        ).toBe(false)
    })

    it('covers every persisted event status', () => {
        expect(inboundWebhookEventStatusSchema.options).toEqual([
            'received',
            'verified',
            'duplicate',
            'rejected',
            'unmatched',
            'triggered',
            'trigger_failed',
            'rate_limited',
        ])
    })
})
