import { describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { WebhookDispatcher } from './webhooks.dispatcher'
import { WebhookNotFoundError } from './webhooks.errors'

import type { WebhookSenderShape } from './webhooks.dispatcher'
import type {
    WebhookAttemptCreateInput,
    WebhookDeliveryCreateInput,
    WebhookDeliveryPatch,
    WebhookStoreShape,
} from './webhooks.repository'
import type {
    WebhookDeliveryAttemptRecord,
    WebhookDeliveryRecord,
    WebhookSenderResult,
    WebhookSubscription,
} from './webhooks.types'

const BASE_TIME = Date.parse('2026-12-08T12:00:00.000Z')
const EVENT_ID = '33333333-3333-4333-8333-333333333333'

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
    secret: 'whsec_dispatcher_test_secret',
    previousSecret: null,
    previousSecretExpiresAt: null,
    secretRotatedAt: null,
    timeoutMs: 5000,
    retry: { maxAttempts: 3, backoffBaseMs: 100, backoffMaxMs: 1000 },
    createdAt: new Date(BASE_TIME),
    updatedAt: new Date(BASE_TIME),
    ...overrides,
})

const event = (
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: EVENT_ID,
    aggregateType: 'deployment',
    aggregateId: 'deployment-1',
    eventType: 'deployment.status.updated',
    version: '1',
    occurredAt: new Date(BASE_TIME).toISOString(),
    payload: { deploymentId: 'deployment-1', status: 'failed' },
    ...overrides,
})

const succeeded = (): WebhookSenderResult => ({
    delivered: true,
    statusCode: 202,
    error: null,
    requestBody: '{"id":"event"}',
    responseBody: null,
    redirects: 0,
})

const failed = (statusCode = 500): WebhookSenderResult => ({
    delivered: false,
    statusCode,
    error: `HTTP ${String(statusCode)}`,
    requestBody: '{"id":"event"}',
    responseBody: null,
    redirects: 0,
})

class FakeStore implements WebhookStoreShape {
    readonly subscriptions: WebhookSubscription[]
    readonly deliveries: WebhookDeliveryRecord[] = []
    readonly attempts: WebhookDeliveryAttemptRecord[] = []
    private nextDelivery = 0
    private nextAttempt = 0

    constructor(subscriptions: WebhookSubscription[] = [subscription()]) {
        this.subscriptions = subscriptions
    }

    list(): Promise<WebhookSubscription[]> {
        return Promise.resolve(this.subscriptions)
    }

    findById(id: string): Promise<WebhookSubscription | null> {
        return Promise.resolve(
            this.subscriptions.find((candidate) => candidate.id === id) ?? null
        )
    }

    createDelivery(
        input: WebhookDeliveryCreateInput
    ): Promise<{ created: boolean; id: string }> {
        const existing = this.deliveries.find(
            (delivery) =>
                delivery.subscriptionId === input.subscriptionId &&
                delivery.eventId === input.eventId
        )
        if (existing !== undefined)
            return Promise.resolve({ created: false, id: existing.id })
        this.nextDelivery += 1
        const id = `delivery-${String(this.nextDelivery)}`
        const subscriptionName =
            this.subscriptions.find(
                (candidate) => candidate.id === input.subscriptionId
            )?.name ?? null
        this.deliveries.push({
            id,
            subscriptionId: input.subscriptionId,
            subscriptionName,
            eventId: input.eventId,
            eventType: input.eventType,
            status: 'pending',
            attempts: 0,
            maxAttempts: input.maxAttempts,
            nextAttemptAt: input.nextAttemptAt,
            lastStatusCode: null,
            lastError: null,
            payload: input.payload,
            occurredAt: input.occurredAt,
            lockedAt: null,
            completedAt: null,
            createdAt: input.nextAttemptAt,
            updatedAt: input.nextAttemptAt,
        })
        return Promise.resolve({ created: true, id })
    }

    findDelivery(id: string): Promise<WebhookDeliveryRecord | null> {
        return Promise.resolve(
            this.deliveries.find((delivery) => delivery.id === id) ?? null
        )
    }

    findDeliveryByEvent(
        subscriptionId: string,
        eventId: string
    ): Promise<WebhookDeliveryRecord | null> {
        return Promise.resolve(
            this.deliveries.find(
                (delivery) =>
                    delivery.subscriptionId === subscriptionId &&
                    delivery.eventId === eventId
            ) ?? null
        )
    }

    claimDue(
        now: Date,
        limit: number,
        staleBefore: Date
    ): Promise<WebhookDeliveryRecord[]> {
        const due = this.deliveries
            .filter((delivery) => {
                if (
                    (delivery.status === 'pending' ||
                        delivery.status === 'retrying') &&
                    delivery.nextAttemptAt !== null &&
                    delivery.nextAttemptAt <= now
                )
                    return true
                return (
                    delivery.status === 'delivering' &&
                    delivery.lockedAt !== null &&
                    delivery.lockedAt < staleBefore
                )
            })
            .slice(0, limit)
        for (const delivery of due)
            this.replace(delivery.id, {
                status: 'delivering',
                lockedAt: now,
            })
        return Promise.resolve(due.map((delivery) => this.copy(delivery.id)!))
    }

    insertAttempt(
        input: WebhookAttemptCreateInput
    ): Promise<WebhookDeliveryAttemptRecord | null> {
        const existing = this.attempts.find(
            (attempt) =>
                attempt.deliveryId === input.deliveryId &&
                attempt.attempt === input.attempt
        )
        if (existing !== undefined) {
            const updated: WebhookDeliveryAttemptRecord = {
                ...existing,
                status: input.status,
                statusCode: input.statusCode,
                error: input.error,
                requestPayload: input.requestPayload,
                responseBody: input.responseBody,
                startedAt: input.startedAt,
                finishedAt: input.finishedAt,
            }
            this.attempts[this.attempts.indexOf(existing)] = updated
            return Promise.resolve(updated)
        }
        this.nextAttempt += 1
        const row: WebhookDeliveryAttemptRecord = {
            id: `attempt-${String(this.nextAttempt)}`,
            deliveryId: input.deliveryId,
            attempt: input.attempt,
            status: input.status,
            statusCode: input.statusCode,
            error: input.error,
            requestPayload: input.requestPayload,
            responseBody: input.responseBody,
            startedAt: input.startedAt,
            finishedAt: input.finishedAt,
            createdAt: input.finishedAt,
        }
        this.attempts.push(row)
        return Promise.resolve(row)
    }

    updateDelivery(id: string, patch: WebhookDeliveryPatch): Promise<void> {
        this.replace(id, patch)
        return Promise.resolve()
    }

    listDeliveries(input: {
        subscriptionId?: string
        status?: WebhookDeliveryRecord['status']
        limit?: number
    }): Promise<WebhookDeliveryRecord[]> {
        return Promise.resolve(
            this.deliveries
                .filter(
                    (delivery) =>
                        (input.subscriptionId === undefined ||
                            delivery.subscriptionId === input.subscriptionId) &&
                        (input.status === undefined ||
                            delivery.status === input.status)
                )
                .slice(0, input.limit ?? 50)
        )
    }

    listAttempts(deliveryId: string): Promise<WebhookDeliveryAttemptRecord[]> {
        return Promise.resolve(
            this.attempts.filter((attempt) => attempt.deliveryId === deliveryId)
        )
    }

    private copy(id: string): WebhookDeliveryRecord | null {
        const row = this.deliveries.find((delivery) => delivery.id === id)
        return row === undefined ? null : { ...row }
    }

    private replace(id: string, patch: WebhookDeliveryPatch): void {
        const index = this.deliveries.findIndex(
            (delivery) => delivery.id === id
        )
        if (index < 0) throw new Error(`delivery '${id}' not found`)
        const current = this.deliveries[index]!
        this.deliveries[index] = {
            ...current,
            ...(patch.status === undefined ? {} : { status: patch.status }),
            ...(patch.attempts === undefined
                ? {}
                : { attempts: patch.attempts }),
            ...(patch.nextAttemptAt === undefined
                ? {}
                : { nextAttemptAt: patch.nextAttemptAt }),
            ...(patch.lastStatusCode === undefined
                ? {}
                : { lastStatusCode: patch.lastStatusCode }),
            ...(patch.lastError === undefined
                ? {}
                : { lastError: patch.lastError }),
            ...(patch.lockedAt === undefined
                ? {}
                : { lockedAt: patch.lockedAt }),
            ...(patch.completedAt === undefined
                ? {}
                : { completedAt: patch.completedAt }),
            updatedAt: new Date(BASE_TIME),
        }
    }
}

class FakeSender implements WebhookSenderShape {
    readonly calls: {
        subscription: WebhookSubscription
        delivery: WebhookDeliveryRecord
        attempt: number
    }[] = []

    constructor(private readonly outcomes: readonly WebhookSenderResult[]) {}

    send(
        subscription: WebhookSubscription,
        delivery: WebhookDeliveryRecord,
        attempt: number
    ): Promise<WebhookSenderResult> {
        this.calls.push({ subscription, delivery, attempt })
        const outcome = this.outcomes[this.calls.length - 1]
        if (outcome === undefined) throw new Error('unexpected send')
        return Promise.resolve(outcome)
    }
}

describe('WebhookDispatcher delivery', () => {
    it('retries with bounded exponential backoff and then delivers', async () => {
        const store = new FakeStore()
        const sender = new FakeSender([failed(), failed(), succeeded()])
        let clock = BASE_TIME
        const dispatcher = new WebhookDispatcher.live(store, {
            sender,
            now: () => clock,
        })
        await dispatcher.record(event())

        expect(store.deliveries).toHaveLength(1)
        await dispatcher.flush()
        expect(store.deliveries[0]).toMatchObject({
            status: 'retrying',
            attempts: 1,
            lastStatusCode: 500,
        })
        const firstNext = store.deliveries[0]!.nextAttemptAt!.getTime()
        expect(firstNext - BASE_TIME).toBe(100)

        clock = firstNext
        await dispatcher.flush()
        expect(store.deliveries[0]).toMatchObject({
            status: 'retrying',
            attempts: 2,
        })
        const secondNext = store.deliveries[0]!.nextAttemptAt!.getTime()
        expect(secondNext - firstNext).toBe(200)

        clock = secondNext
        await dispatcher.flush()
        expect(store.deliveries[0]).toMatchObject({
            status: 'delivered',
            attempts: 3,
            lastStatusCode: 202,
            lastError: null,
        })
        expect(store.deliveries[0]!.completedAt).not.toBeNull()
        expect(sender.calls.map((call) => call.attempt)).toEqual([1, 2, 3])
        expect(store.attempts).toHaveLength(3)
        expect(store.attempts.map((attempt) => attempt.status)).toEqual([
            'failed',
            'failed',
            'delivered',
        ])
    })

    it('dead-letters after the attempt cap and stops sending', async () => {
        const store = new FakeStore([
            subscription({
                retry: {
                    maxAttempts: 2,
                    backoffBaseMs: 100,
                    backoffMaxMs: 1000,
                },
            }),
        ])
        const sender = new FakeSender([failed(), failed()])
        const warn = vi.fn()
        let clock = BASE_TIME
        const dispatcher = new WebhookDispatcher.live(store, {
            sender,
            now: () => clock,
            warn,
        })
        await dispatcher.record(event())
        await dispatcher.flush()
        clock = store.deliveries[0]!.nextAttemptAt!.getTime()
        await dispatcher.flush()

        expect(store.deliveries[0]).toMatchObject({
            status: 'dead-letter',
            attempts: 2,
            lastStatusCode: 500,
        })
        expect(store.deliveries[0]!.completedAt).not.toBeNull()
        expect(sender.calls).toHaveLength(2)
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('dead-lettered')
        )

        clock += 60_000
        await dispatcher.flush()
        expect(sender.calls).toHaveLength(2)
    })

    it('is idempotent by event id and subscription', async () => {
        const store = new FakeStore()
        const dispatcher = new WebhookDispatcher.live(store, {
            sender: new FakeSender([succeeded()]),
        })
        await dispatcher.record(event())
        await dispatcher.record(event())
        expect(store.deliveries).toHaveLength(1)
    })

    it('maps deployment success to the subscriber alias and skips disabled hooks', async () => {
        const store = new FakeStore([
            subscription({
                id: 'succeeded',
                eventTypes: ['deployment.succeeded'],
            }),
            subscription({
                id: 'every-status',
                eventTypes: ['deployment.status.updated'],
            }),
            subscription({
                id: 'disabled',
                enabled: false,
                eventTypes: ['deployment.succeeded'],
            }),
            subscription({
                id: 'inactive',
                active: false,
                eventTypes: ['deployment.succeeded'],
            }),
        ])
        const dispatcher = new WebhookDispatcher.live(store, {
            sender: new FakeSender([]),
        })
        await dispatcher.record(
            event({
                payload: { deploymentId: 'deployment-1', status: 'success' },
            })
        )

        expect(
            store.deliveries.map((delivery) => delivery.subscriptionId)
        ).toEqual(['succeeded', 'every-status'])
        expect(store.deliveries.map((delivery) => delivery.eventType)).toEqual([
            'deployment.succeeded',
            'deployment.status.updated',
        ])
        expect(store.deliveries[0]!.payload.data).toEqual({
            deploymentId: 'deployment-1',
            status: 'success',
        })
    })

    it('ignores an event outside the vocabulary', async () => {
        const store = new FakeStore()
        const dispatcher = new WebhookDispatcher.live(store, {
            sender: new FakeSender([]),
        })
        await dispatcher.record(
            event({ eventType: 'deployment.lifecycle', payload: {} })
        )
        expect(store.deliveries).toHaveLength(0)
    })

    it('dead-letters a queued delivery when the hook was disabled before it fired', async () => {
        const store = new FakeStore()
        const sender = new FakeSender([])
        const dispatcher = new WebhookDispatcher.live(store, {
            sender,
            now: () => BASE_TIME,
        })
        await dispatcher.record(event())
        store.subscriptions[0] = { ...store.subscriptions[0]!, enabled: false }
        await dispatcher.flush()

        expect(store.deliveries[0]).toMatchObject({
            status: 'dead-letter',
            lastError: 'Subscription is disabled',
        })
        expect(sender.calls).toHaveLength(0)
        expect(store.attempts).toHaveLength(0)
    })

    it('sends a manual test through the real sender and records one attempt', async () => {
        const store = new FakeStore()
        const sender = new FakeSender([succeeded()])
        const dispatcher = new WebhookDispatcher.live(store, {
            sender,
            now: () => BASE_TIME,
        })
        const result = await dispatcher.test('subscription-1')

        expect(result).toMatchObject({
            delivered: true,
            statusCode: 202,
            error: null,
        })
        expect(result.eventId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
        )
        expect(sender.calls[0]!.delivery.eventType).toBe('webhook.test')
        expect(store.deliveries[0]).toMatchObject({
            status: 'delivered',
            attempts: 1,
            eventType: 'webhook.test',
        })
        expect(store.attempts).toHaveLength(1)
        expect(store.attempts[0]).toMatchObject({
            attempt: 1,
            status: 'delivered',
            statusCode: 202,
        })
    })

    it('refuses a test for an unknown subscription', async () => {
        const dispatcher = new WebhookDispatcher.live(new FakeStore(), {
            sender: new FakeSender([]),
        })
        await expect(dispatcher.test('missing')).rejects.toBeInstanceOf(
            WebhookNotFoundError
        )
    })
})

describe('WebhookDispatcher scoping', () => {
    const PROJECT = '11111111-1111-4111-8111-111111111111'
    const OTHER = '99999999-9999-4999-8999-999999999999'
    const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'

    it('never leaks a scoped event to a hook with another project or missing scope', async () => {
        const store = new FakeStore([
            subscription({ id: 'project', projectId: PROJECT }),
            subscription({
                id: 'environment',
                projectId: PROJECT,
                environmentId: ENVIRONMENT,
            }),
            subscription({
                id: 'other-project',
                projectId: OTHER,
            }),
            subscription({ id: 'platform' }),
        ])
        const dispatcher = new WebhookDispatcher.live(store, {
            sender: new FakeSender([succeeded()]),
        })

        await dispatcher.record(
            event({ payload: { status: 'failed', projectId: PROJECT } })
        )
        expect(
            store.deliveries.map((row) => row.subscriptionId).sort()
        ).toEqual(['platform', 'project'])

        store.deliveries.length = 0
        await dispatcher.record(
            event({
                payload: {
                    status: 'failed',
                    projectId: PROJECT,
                    environmentId: ENVIRONMENT,
                },
            })
        )
        expect(
            store.deliveries.map((row) => row.subscriptionId).sort()
        ).toEqual(['environment', 'platform', 'project'])

        store.deliveries.length = 0
        await dispatcher.record(event({ payload: { status: 'failed' } }))
        expect(store.deliveries.map((row) => row.subscriptionId)).toEqual([
            'platform',
        ])
    })
})
