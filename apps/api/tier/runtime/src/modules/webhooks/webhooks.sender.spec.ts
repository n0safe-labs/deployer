import { describe, expect, it } from 'vitest'

import { WebhookSender } from './webhooks.sender'
import { signWebhookPayload, verifyWebhookSignature } from './webhooks.signing'

import type {
    WebhookTransport,
    WebhookTransportInput,
    WebhookTransportResult,
} from './webhooks.transport'
import type {
    WebhookDeliveryRecord,
    WebhookSubscription,
} from './webhooks.types'

const SECRET = 'whsec_sender_test_secret_1234'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const OCCURRED_AT = new Date('2026-12-08T12:00:00.000Z')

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
    headers: { 'X-Custom': 'tenant-a' },
    secret: SECRET,
    previousSecret: null,
    previousSecretExpiresAt: null,
    secretRotatedAt: null,
    timeoutMs: 5000,
    retry: { maxAttempts: 3, backoffBaseMs: 100, backoffMaxMs: 1000 },
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const delivery = (
    overrides: Partial<WebhookDeliveryRecord> = {}
): WebhookDeliveryRecord => ({
    id: 'delivery-1',
    subscriptionId: 'subscription-1',
    subscriptionName: 'Deploy hooks',
    eventId: EVENT_ID,
    eventType: 'deployment.failed',
    status: 'delivering',
    attempts: 0,
    maxAttempts: 3,
    nextAttemptAt: new Date('2026-12-08T12:00:00.000Z'),
    lastStatusCode: null,
    lastError: null,
    payload: {
        aggregateType: 'deployment',
        aggregateId: 'deployment-1',
        data: { deploymentId: 'deployment-1', status: 'failed' },
    },
    occurredAt: OCCURRED_AT,
    lockedAt: null,
    completedAt: null,
    createdAt: OCCURRED_AT,
    updatedAt: OCCURRED_AT,
    ...overrides,
})

class FakeTransport implements WebhookTransport {
    readonly calls: WebhookTransportInput[] = []
    constructor(
        private readonly outcomes: readonly (WebhookTransportResult | Error)[]
    ) {}

    request(input: WebhookTransportInput): Promise<WebhookTransportResult> {
        this.calls.push(input)
        const next = this.outcomes[this.calls.length - 1]
        if (next === undefined) throw new Error('unexpected request')
        return next instanceof Error
            ? Promise.reject(next)
            : Promise.resolve(next)
    }
}

const ok = (statusCode = 202): WebhookTransportResult => ({
    statusCode,
    location: null,
    body: '',
})

const resolver =
    (...values: readonly string[]) =>
    () =>
        Promise.resolve(
            values.map((address) => ({
                address,
                family: address.includes(':') ? 6 : 4,
            }))
        )

describe('WebhookSender', () => {
    it('signs the exact body and sends the fixed signature headers', async () => {
        const transport = new FakeTransport([ok()])
        const sender = new WebhookSender.live({
            transport,
            resolve: resolver('93.184.216.34'),
            now: () => 1_767_225_600_000,
        })
        const result = await sender.send(subscription(), delivery(), 2)

        expect(result).toMatchObject({
            delivered: true,
            statusCode: 202,
            error: null,
            redirects: 0,
        })
        expect(transport.calls).toHaveLength(1)
        const call = transport.calls[0]!
        expect(call.addresses).toEqual([
            { address: '93.184.216.34', family: 4 },
        ])
        expect(call.headers['content-type']).toBe('application/json')
        expect(call.headers['X-Custom']).toBe('tenant-a')
        expect(call.headers['x-deployer-event']).toBe('deployment.failed')
        expect(call.headers['x-deployer-delivery']).toBe(EVENT_ID)
        expect(call.headers['x-deployer-attempt']).toBe('2')
        expect(call.headers['x-deployer-timestamp']).toBe('1767225600')
        expect(
            verifyWebhookSignature({
                secret: SECRET,
                signature: call.headers['x-deployer-signature']!,
                timestamp: '1767225600',
                eventId: EVENT_ID,
                body: call.body,
            })
        ).toBe(true)
        expect(
            signWebhookPayload({
                secret: SECRET,
                timestamp: '1767225600',
                eventId: EVENT_ID,
                body: call.body,
            })
        ).toBe(call.headers['x-deployer-signature'])
        expect(JSON.parse(call.body)).toEqual({
            id: EVENT_ID,
            type: 'deployment.failed',
            occurredAt: OCCURRED_AT.toISOString(),
            aggregate: { type: 'deployment', id: 'deployment-1' },
            data: { deploymentId: 'deployment-1', status: 'failed' },
        })
        expect(call.body).not.toContain(SECRET)
    })

    it('lets the fixed headers win over a stored signing header', async () => {
        const transport = new FakeTransport([ok()])
        const sender = new WebhookSender.live({
            transport,
            resolve: resolver('93.184.216.34'),
        })
        await sender.send(
            subscription({
                headers: {
                    'X-Deployer-Signature': 'forged',
                    'Content-Type': 'text/plain',
                    'X-Custom': 'kept',
                },
            }),
            delivery(),
            1
        )
        const headers = transport.calls[0]!.headers
        expect(headers['x-deployer-signature']).toMatch(/^v1=[0-9a-f]{64}$/)
        expect(headers['x-deployer-signature']).not.toBe('forged')
        expect(headers['content-type']).toBe('application/json')
        expect(headers['X-Custom']).toBe('kept')
    })

    it('follows a same-origin redirect after re-resolving the target', async () => {
        const transport = new FakeTransport([
            { statusCode: 307, location: '/next', body: '' },
            ok(204),
        ])
        const resolve = resolver('93.184.216.34')
        const sender = new WebhookSender.live({ transport, resolve })
        const result = await sender.send(subscription(), delivery(), 1)

        expect(result).toMatchObject({
            delivered: true,
            statusCode: 204,
            redirects: 1,
        })
        expect(transport.calls).toHaveLength(2)
        expect(transport.calls[1]!.url.toString()).toBe(
            'https://hooks.example.com/next'
        )
        expect(transport.calls[1]!.body).toBe(transport.calls[0]!.body)
    })

    it('refuses a 302 because it changes the method semantics', async () => {
        const transport = new FakeTransport([
            { statusCode: 302, location: '/next', body: '' },
        ])
        const sender = new WebhookSender.live({
            transport,
            resolve: resolver('93.184.216.34'),
        })
        const result = await sender.send(subscription(), delivery(), 1)
        expect(result.delivered).toBe(false)
        expect(result.error).toBe('Redirect refused')
        expect(transport.calls).toHaveLength(1)
    })

    it('refuses a cross-origin redirect without sending the signed body to it', async () => {
        const transport = new FakeTransport([
            {
                statusCode: 308,
                location: 'https://evil.example.com/hook',
                body: '',
            },
        ])
        const sender = new WebhookSender.live({
            transport,
            resolve: resolver('93.184.216.34'),
        })
        const result = await sender.send(subscription(), delivery(), 1)

        expect(result.delivered).toBe(false)
        expect(result.error).toBe('Cross-origin redirect refused')
        expect(transport.calls).toHaveLength(1)
    })

    it('refuses a private redirect: the guard runs again before the second request', async () => {
        const answers = [
            [{ address: '93.184.216.34', family: 4 }],
            [{ address: '10.0.0.5', family: 4 }],
        ] as const
        let call = 0
        const resolve = () =>
            Promise.resolve(call++ === 0 ? answers[0] : answers[1])
        const transport = new FakeTransport([
            { statusCode: 307, location: '/next', body: '' },
            ok(200),
        ])
        const sender = new WebhookSender.live({ transport, resolve })
        const result = await sender.send(subscription(), delivery(), 1)

        expect(result.delivered).toBe(false)
        expect(result.error).toMatch(/non-public/)
        expect(transport.calls).toHaveLength(1)
    })

    it('records a non-2xx response without leaking a token in the body', async () => {
        const transport = new FakeTransport([
            {
                statusCode: 500,
                location: null,
                body: 'token=supersecretvalue failed',
            },
        ])
        const sender = new WebhookSender.live({
            transport,
            resolve: resolver('93.184.216.34'),
        })
        const result = await sender.send(subscription(), delivery(), 1)

        expect(result.delivered).toBe(false)
        expect(result.statusCode).toBe(500)
        expect(result.error).toContain('HTTP 500')
        expect(result.error).not.toContain('supersecretvalue')
        expect(result.responseBody).not.toContain('supersecretvalue')
    })

    it('reports a timeout without echoing the target URL', async () => {
        const timeout = Object.assign(
            new Error('timeout at hooks.example.com'),
            {
                name: 'TimeoutError',
            }
        )
        const sender = new WebhookSender.live({
            transport: new FakeTransport([timeout]),
            resolve: resolver('93.184.216.34'),
        })
        const result = await sender.send(subscription(), delivery(), 1)
        expect(result.error).toBe('Timed out')
        expect(result.error).not.toContain('hooks.example.com')
    })

    it('refuses an unsafe saved URL before any HTTP request', async () => {
        const transport = new FakeTransport([ok()])
        const sender = new WebhookSender.live({ transport })
        const result = await sender.send(
            subscription({ url: 'http://169.254.169.254/latest/meta-data' }),
            delivery(),
            1
        )
        expect(result.delivered).toBe(false)
        expect(result.error).toMatch(/non-public/)
        expect(transport.calls).toHaveLength(0)
    })
})
