import { describe, expect, it } from 'vitest'

import { WebhookSender } from './webhooks.sender'
import {
    signWebhookPayload,
    verifyWebhookRequestWithRotation,
    verifyWebhookSignature,
    webhookSigningSecrets,
} from './webhooks.signing'

import type {
    WebhookTransport,
    WebhookTransportInput,
    WebhookTransportResult,
} from './webhooks.transport'
import type {
    WebhookDeliveryRecord,
    WebhookSubscription,
} from './webhooks.types'

const CURRENT = 'whsec_current_signing_secret_1234'
const PREVIOUS = 'whsec_previous_signing_secret_1234'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const NOW_MS = Date.parse('2026-12-09T12:00:00.000Z')
const EXPIRES = new Date('2026-12-09T12:10:00.000Z')

const subscription = (
    overrides: Partial<WebhookSubscription> = {}
): WebhookSubscription => ({
    id: 'subscription-1',
    name: 'Deploy hooks',
    url: 'https://hooks.example.com/deployer',
    eventTypes: ['deployment.failed'],
    projectId: null,
    environmentId: null,
    enabled: true,
    active: true,
    headers: null,
    secret: CURRENT,
    previousSecret: PREVIOUS,
    previousSecretExpiresAt: EXPIRES,
    secretRotatedAt: new Date('2026-12-09T11:50:00.000Z'),
    timeoutMs: 5000,
    retry: { maxAttempts: 3, backoffBaseMs: 100, backoffMaxMs: 1000 },
    createdAt: new Date(NOW_MS),
    updatedAt: new Date(NOW_MS),
    ...overrides,
})

const delivery = (): WebhookDeliveryRecord => ({
    id: 'delivery-1',
    subscriptionId: 'subscription-1',
    subscriptionName: 'Deploy hooks',
    eventId: EVENT_ID,
    eventType: 'deployment.failed',
    status: 'delivering',
    attempts: 0,
    maxAttempts: 3,
    nextAttemptAt: new Date(NOW_MS),
    lastStatusCode: null,
    lastError: null,
    payload: {
        aggregateType: 'deployment',
        aggregateId: 'deployment-1',
        data: { projectId: 'project-1', status: 'failed' },
    },
    occurredAt: new Date(NOW_MS),
    lockedAt: null,
    completedAt: null,
    createdAt: new Date(NOW_MS),
    updatedAt: new Date(NOW_MS),
})

class FakeTransport implements WebhookTransport {
    readonly calls: WebhookTransportInput[] = []

    request(input: WebhookTransportInput): Promise<WebhookTransportResult> {
        this.calls.push(input)
        return Promise.resolve({ statusCode: 202, location: null, body: '' })
    }
}

const resolver = () =>
    Promise.resolve([{ address: '93.184.216.34', family: 4 }])

describe('webhook secret rotation overlap grace', () => {
    it('emits the previous signature only while the persisted grace is active', async () => {
        const transport = new FakeTransport()
        const sender = new WebhookSender.live({
            transport,
            resolve: resolver,
            now: () => NOW_MS,
        })
        await sender.send(subscription(), delivery(), 1)
        const active = transport.calls[0]!
        expect(active.headers['x-deployer-signature-previous']).toBeDefined()
        expect(
            verifyWebhookSignature({
                secret: CURRENT,
                signature: active.headers['x-deployer-signature']!,
                timestamp: active.headers['x-deployer-timestamp']!,
                eventId: EVENT_ID,
                body: active.body,
            })
        ).toBe(true)
        expect(
            verifyWebhookSignature({
                secret: PREVIOUS,
                signature: active.headers['x-deployer-signature-previous']!,
                timestamp: active.headers['x-deployer-timestamp']!,
                eventId: EVENT_ID,
                body: active.body,
            })
        ).toBe(true)

        const expiredTransport = new FakeTransport()
        const expiredSender = new WebhookSender.live({
            transport: expiredTransport,
            resolve: resolver,
            now: () => EXPIRES.getTime(),
        })
        await expiredSender.send(subscription(), delivery(), 1)
        const expired = expiredTransport.calls[0]!
        expect(expired.headers['x-deployer-signature-previous']).toBeUndefined()
        expect(expired.body).not.toContain(PREVIOUS)
        expect(JSON.stringify(expired.headers)).not.toContain(PREVIOUS)
    })

    it('receiver verification accepts the previous signature only before expiry', () => {
        const timestamp = '1767225600'
        const body = '{"id":"event"}'
        const current = signWebhookPayload({
            secret: CURRENT,
            timestamp,
            eventId: EVENT_ID,
            body,
        })
        const previous = signWebhookPayload({
            secret: PREVIOUS,
            timestamp,
            eventId: EVENT_ID,
            body,
        })
        const sub = subscription()
        expect(webhookSigningSecrets(sub, NOW_MS).previous).toBe(PREVIOUS)
        expect(
            webhookSigningSecrets(sub, EXPIRES.getTime()).previous
        ).toBeNull()
        expect(
            verifyWebhookRequestWithRotation({
                subscription: sub,
                signature: 'v1=wrong',
                signaturePrevious: previous,
                timestamp,
                eventId: EVENT_ID,
                body,
                nowMs: NOW_MS,
            })
        ).toBe(true)
        expect(
            verifyWebhookRequestWithRotation({
                subscription: sub,
                signature: current,
                signaturePrevious: null,
                timestamp,
                eventId: EVENT_ID,
                body,
                nowMs: NOW_MS,
            })
        ).toBe(true)
        expect(
            verifyWebhookRequestWithRotation({
                subscription: sub,
                signature: 'v1=wrong',
                signaturePrevious: previous,
                timestamp,
                eventId: EVENT_ID,
                body,
                nowMs: EXPIRES.getTime(),
            })
        ).toBe(false)
    })
})
