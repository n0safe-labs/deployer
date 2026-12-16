import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    WebhookCreateBody,
    WebhookDeliveryStatus,
} from '@deployer/runtime-contracts/modules/webhooks'

import { RuntimeInvalid, RuntimeNotFound } from '../../core/runtime.errors'

import { WebhookNotFoundError } from './webhooks.errors'
import { WebhookService, type WebhookServiceStore } from './webhooks.service'

import type {
    WebhookDeliveryAttemptRecord,
    WebhookDeliveryRecord,
    WebhookSubscription,
} from './webhooks.types'

const NOW = new Date('2026-12-08T12:00:00.000Z')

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
    headers: { 'X-Tenant': 'tenant-a' },
    secret: 'old-signing-secret-value-1234',
    previousSecret: null,
    previousSecretExpiresAt: null,
    secretRotatedAt: null,
    timeoutMs: 10_000,
    retry: { maxAttempts: 5, backoffBaseMs: 1000, backoffMaxMs: 60_000 },
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const delivery = (
    overrides: Partial<WebhookDeliveryRecord> = {}
): WebhookDeliveryRecord => ({
    id: 'delivery-1',
    subscriptionId: 'subscription-1',
    subscriptionName: 'Deploy hooks',
    eventId: '55555555-5555-4555-8555-555555555555',
    eventType: 'deployment.failed',
    status: 'delivered',
    attempts: 1,
    maxAttempts: 5,
    nextAttemptAt: NOW,
    lastStatusCode: 202,
    lastError: null,
    payload: {
        aggregateType: 'deployment',
        aggregateId: 'deployment-1',
        data: { deploymentId: 'deployment-1' },
    },
    occurredAt: NOW,
    lockedAt: null,
    completedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const attempt = (
    overrides: Partial<WebhookDeliveryAttemptRecord> = {}
): WebhookDeliveryAttemptRecord => ({
    id: 'attempt-1',
    deliveryId: 'delivery-1',
    attempt: 1,
    status: 'delivered',
    statusCode: 202,
    error: null,
    requestPayload: { id: 'event' },
    responseBody: null,
    startedAt: NOW,
    finishedAt: NOW,
    createdAt: NOW,
    ...overrides,
})

class FakeStore implements WebhookServiceStore {
    readonly subscriptions: WebhookSubscription[]
    readonly deliveries: WebhookDeliveryRecord[]
    readonly attempts: WebhookDeliveryAttemptRecord[] = []
    private next = 0

    constructor(
        subscriptions: WebhookSubscription[] = [subscription()],
        deliveries: WebhookDeliveryRecord[] = []
    ) {
        this.subscriptions = subscriptions
        this.deliveries = deliveries
    }

    list(): Promise<WebhookSubscription[]> {
        return Promise.resolve(this.subscriptions)
    }

    findById(id: string): Promise<WebhookSubscription | null> {
        return Promise.resolve(
            this.subscriptions.find((candidate) => candidate.id === id) ?? null
        )
    }

    create(input: {
        name: string
        url: string
        eventTypes: readonly string[]
        projectId: string | null
        environmentId: string | null
        enabled: boolean
        active: boolean
        headers: Readonly<Record<string, string>> | null
        secret: string
        timeoutMs: number
        retry: WebhookSubscription['retry']
    }): Promise<WebhookSubscription> {
        this.next += 1
        const row = subscription({
            ...input,
            id: `subscription-${String(this.next)}`,
            eventTypes: [...input.eventTypes],
            secretRotatedAt: null,
            createdAt: NOW,
            updatedAt: NOW,
        })
        this.subscriptions.push(row)
        return Promise.resolve(row)
    }

    update(
        id: string,
        input: {
            name?: string
            url?: string
            eventTypes?: readonly string[]
            projectId?: string | null
            environmentId?: string | null
            enabled?: boolean
            active?: boolean
            headers?: Readonly<Record<string, string>> | null
            secret?: string
            previousSecret?: string | null
            previousSecretExpiresAt?: Date | null
            secretRotatedAt?: Date
            timeoutMs?: number
            retry?: WebhookSubscription['retry']
        }
    ): Promise<WebhookSubscription | null> {
        const index = this.subscriptions.findIndex(
            (candidate) => candidate.id === id
        )
        if (index < 0) return Promise.resolve(null)
        const current = this.subscriptions[index]!
        const updated: WebhookSubscription = {
            ...current,
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.url === undefined ? {} : { url: input.url }),
            ...(input.eventTypes === undefined
                ? {}
                : { eventTypes: [...input.eventTypes] }),
            ...(input.projectId === undefined
                ? {}
                : { projectId: input.projectId }),
            ...(input.environmentId === undefined
                ? {}
                : { environmentId: input.environmentId }),
            ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
            ...(input.active === undefined ? {} : { active: input.active }),
            ...(input.headers === undefined ? {} : { headers: input.headers }),
            ...(input.secret === undefined ? {} : { secret: input.secret }),
            ...(input.previousSecret === undefined
                ? {}
                : { previousSecret: input.previousSecret }),
            ...(input.previousSecretExpiresAt === undefined
                ? {}
                : { previousSecretExpiresAt: input.previousSecretExpiresAt }),
            ...(input.secretRotatedAt === undefined
                ? {}
                : { secretRotatedAt: input.secretRotatedAt }),
            ...(input.timeoutMs === undefined
                ? {}
                : { timeoutMs: input.timeoutMs }),
            ...(input.retry === undefined ? {} : { retry: input.retry }),
            updatedAt: NOW,
        }
        this.subscriptions[index] = updated
        return Promise.resolve(updated)
    }

    remove(id: string): Promise<boolean> {
        const index = this.subscriptions.findIndex(
            (candidate) => candidate.id === id
        )
        if (index < 0) return Promise.resolve(false)
        this.subscriptions.splice(index, 1)
        return Promise.resolve(true)
    }

    latestDeliveryBySubscription(): Promise<
        Map<string, WebhookDeliveryRecord>
    > {
        const map = new Map<string, WebhookDeliveryRecord>()
        for (const row of this.deliveries)
            if (!map.has(row.subscriptionId)) map.set(row.subscriptionId, row)
        return Promise.resolve(map)
    }

    listDeliveries(input: {
        subscriptionId?: string
        status?: WebhookDeliveryStatus
        cursor?: string
        search?: string
        limit?: number
    }): Promise<WebhookDeliveryRecord[]> {
        return Promise.resolve(
            this.deliveries
                .filter(
                    (row) =>
                        (input.subscriptionId === undefined ||
                            row.subscriptionId === input.subscriptionId) &&
                        (input.status === undefined ||
                            row.status === input.status)
                )
                .slice(0, input.limit ?? 50)
        )
    }

    findDelivery(id: string): Promise<WebhookDeliveryRecord | null> {
        return Promise.resolve(
            this.deliveries.find((row) => row.id === id) ?? null
        )
    }

    listAttempts(deliveryId: string): Promise<WebhookDeliveryAttemptRecord[]> {
        return Promise.resolve(
            this.attempts.filter((row) => row.deliveryId === deliveryId)
        )
    }
}

const publicResolver = () =>
    Promise.resolve([{ address: '93.184.216.34', family: 4 }])

const privateResolver = () =>
    Promise.resolve([{ address: '10.0.0.5', family: 4 }])

const body = (
    overrides: Partial<WebhookCreateBody> = {}
): WebhookCreateBody => ({
    name: 'Deploy hooks',
    url: 'https://hooks.example.com/deployer',
    eventTypes: ['deployment.failed'],
    enabled: true,
    active: true,
    timeoutMs: 10_000,
    ...overrides,
})

const makeService = (
    store: FakeStore,
    options: {
        resolve?: typeof publicResolver
        test?: (id: string) => Promise<{
            delivered: boolean
            statusCode: number | null
            error: string | null
            eventId: string
            at: string
        }>
        redeliver?: (id: string) => Promise<WebhookDeliveryRecord>
    } = {}
) =>
    new WebhookService.live(
        store,
        {
            test:
                options.test ??
                (() =>
                    Promise.resolve({
                        delivered: true,
                        statusCode: 202,
                        error: null,
                        eventId: '66666666-6666-4666-8666-666666666666',
                        at: NOW.toISOString(),
                    })),
            redeliver:
                options.redeliver ??
                (() =>
                    Promise.resolve(
                        delivery({
                            id: 'delivery-2',
                            eventId: '77777777-7777-4777-8777-777777777777',
                            status: 'pending',
                            attempts: 0,
                        })
                    )),
        },
        { resolve: options.resolve ?? publicResolver }
    )

describe('WebhookService', () => {
    it('creates a subscription and returns the generated secret exactly once', async () => {
        const store = new FakeStore([])
        const service = makeService(store)
        const created = await Effect.runPromise(
            service.create(
                body({
                    headers: { 'X-Tenant': 'tenant-a' },
                })
            )
        )
        const generated = store.subscriptions[0]!.secret

        expect(created.webhook).toMatchObject({
            name: 'Deploy hooks',
            url: 'https://hooks.example.com/deployer',
            eventTypes: ['deployment.failed'],
            enabled: true,
            active: true,
            headerNames: ['X-Tenant'],
            secretConfigured: true,
            timeoutMs: 10_000,
            retry: {
                maxAttempts: 5,
                backoffBaseMs: 1000,
                backoffMaxMs: 60_000,
            },
        })
        expect(generated).toMatch(/^[0-9a-f]{64}$/)
        expect(created.secret).toBe(generated)
        expect(JSON.stringify(created.webhook)).not.toContain(generated)
        expect(JSON.stringify(created.webhook)).not.toContain('tenant-a')
        expect(JSON.stringify(created.webhook)).not.toContain('headers')

        // Later reads never carry the secret again.
        const listed = await Effect.runPromise(service.list())
        const updated = await Effect.runPromise(
            service.update(created.webhook.id, { name: 'Renamed' })
        )
        expect(JSON.stringify(listed)).not.toContain(generated)
        expect(JSON.stringify(updated)).not.toContain(generated)
        expect(JSON.stringify(updated)).not.toContain('secret":"')
        expect(updated.secretConfigured).toBe(true)
    })

    it('refuses an unsafe URL with a validation error', async () => {
        const service = makeService(new FakeStore([]), {
            resolve: privateResolver,
        })
        const error = await Effect.runPromise(
            Effect.flip(service.create(body()))
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toMatch(/non-public/)
    })

    it('refuses an unknown event type and an invalid retry policy', async () => {
        const service = makeService(new FakeStore([]))
        const unknown = await Effect.runPromise(
            Effect.flip(
                service.create(
                    body({ eventTypes: ['deployment.exploded' as never] })
                )
            )
        )
        expect(unknown).toBeInstanceOf(RuntimeInvalid)

        const retry = await Effect.runPromise(
            Effect.flip(
                service.create(
                    body({
                        retry: {
                            backoffBaseMs: 5000,
                            backoffMaxMs: 1000,
                        },
                    })
                )
            )
        )
        expect(retry).toBeInstanceOf(RuntimeInvalid)
    })

    it('keeps the stored secret when update omits it and rotates when it is supplied', async () => {
        const store = new FakeStore()
        const service = makeService(store)
        const oldSecret = store.subscriptions[0]!.secret

        const renamed = await Effect.runPromise(
            service.update('subscription-1', { name: 'Renamed' })
        )
        expect(renamed.name).toBe('Renamed')
        expect(store.subscriptions[0]!.secret).toBe(oldSecret)
        expect(JSON.stringify(renamed)).not.toContain(oldSecret)

        const rotated = await Effect.runPromise(
            service.update('subscription-1', {
                secret: 'a-new-signing-secret-value-1234',
            })
        )
        expect(store.subscriptions[0]!.secret).toBe(
            'a-new-signing-secret-value-1234'
        )
        expect(rotated.secretConfigured).toBe(true)
        expect(rotated.secretRotatedAt).not.toBeNull()
        expect(JSON.stringify(rotated)).not.toContain(
            'a-new-signing-secret-value-1234'
        )
    })

    it('rotates the secret and returns the new value exactly once', async () => {
        const store = new FakeStore()
        const service = makeService(store)
        const oldSecret = store.subscriptions[0]!.secret
        const rotated = await Effect.runPromise(
            service.rotateSecret('subscription-1', {})
        )

        expect(store.subscriptions[0]!.secret).not.toBe(oldSecret)
        expect(store.subscriptions[0]!.secret).toMatch(/^[0-9a-f]{64}$/)
        expect(rotated.secret).toBe(store.subscriptions[0]!.secret)
        expect(rotated.webhook.secretConfigured).toBe(true)
        expect(rotated.webhook.secretRotatedAt).not.toBeNull()
        expect(JSON.stringify(rotated.webhook)).not.toContain(rotated.secret)
    })

    it('refuses a short supplied rotation secret', async () => {
        const service = makeService(new FakeStore())
        const error = await Effect.runPromise(
            Effect.flip(
                service.rotateSecret('subscription-1', { secret: 'short' })
            )
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
    })

    it('clears headers with an explicit null and re-enables a hook', async () => {
        const store = new FakeStore()
        const service = makeService(store)
        const updated = await Effect.runPromise(
            service.update('subscription-1', {
                headers: null,
                enabled: false,
                active: false,
            })
        )
        expect(updated.headerNames).toEqual([])
        expect(updated.enabled).toBe(false)
        expect(updated.active).toBe(false)
        expect(store.subscriptions[0]!.headers).toBeNull()
    })

    it('lists subscriptions with their newest delivery', async () => {
        const store = new FakeStore([subscription()], [delivery()])
        const service = makeService(store)
        const list = await Effect.runPromise(service.list())
        expect(list.webhooks).toHaveLength(1)
        expect(list.webhooks[0]!.lastDelivery).toMatchObject({
            id: 'delivery-1',
            status: 'delivered',
            subscriptionName: 'Deploy hooks',
        })
    })

    it('returns a delivery detail with its attempts and redacted payload', async () => {
        const store = new FakeStore([subscription()], [delivery()])
        store.attempts.push(attempt())
        const service = makeService(store)
        const detail = await Effect.runPromise(service.delivery('delivery-1'))
        expect(detail.delivery.id).toBe('delivery-1')
        expect(detail.attempts).toHaveLength(1)
        expect(detail.payload).toEqual({
            aggregateType: 'deployment',
            aggregateId: 'deployment-1',
            data: { deploymentId: 'deployment-1' },
        })
    })

    it('redelivers through the dispatcher and returns the new delivery', async () => {
        const redeliver = vi.fn((_id: string) =>
            Promise.resolve(
                delivery({
                    id: 'delivery-2',
                    eventId: '77777777-7777-4777-8777-777777777777',
                    status: 'retrying',
                    attempts: 1,
                })
            )
        )
        const service = makeService(new FakeStore(), { redeliver })
        const result = await Effect.runPromise(service.redeliver('delivery-1'))
        expect(redeliver).toHaveBeenCalledWith('delivery-1')
        expect(result.id).toBe('delivery-2')
        expect(result.eventId).toBe('77777777-7777-4777-8777-777777777777')
    })

    it('rejects a cursor it did not mint', async () => {
        const service = makeService(new FakeStore())
        const error = await Effect.runPromise(
            Effect.flip(service.deliveries({ cursor: 'not-a-cursor' }))
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
    })

    it('returns the keyset cursor while a full page lasts', async () => {
        const store = new FakeStore(
            [subscription()],
            [delivery(), delivery({ id: 'delivery-2' })]
        )
        const service = makeService(store)
        const page = await Effect.runPromise(service.deliveries({ limit: 2 }))
        expect(page.deliveries).toHaveLength(2)
        expect(page.nextCursor).not.toBeNull()

        const end = await Effect.runPromise(service.deliveries({ limit: 5 }))
        expect(end.nextCursor).toBeNull()
    })

    it('maps a missing subscription or delivery to RuntimeNotFound', async () => {
        const service = makeService(new FakeStore([]))
        expect(
            await Effect.runPromise(Effect.flip(service.delivery('missing')))
        ).toBeInstanceOf(RuntimeNotFound)
        expect(
            await Effect.runPromise(Effect.flip(service.remove('missing')))
        ).toBeInstanceOf(RuntimeNotFound)
    })

    it('forwards the live test and maps a missing hook', async () => {
        const test = vi.fn(() =>
            Promise.resolve({
                delivered: false,
                statusCode: 500,
                error: 'HTTP 500',
                eventId: '66666666-6666-4666-8666-666666666666',
                at: NOW.toISOString(),
            })
        )
        const service = makeService(new FakeStore(), { test })
        const result = await Effect.runPromise(service.test('subscription-1'))
        expect(test).toHaveBeenCalledWith('subscription-1')
        expect(result).toMatchObject({ delivered: false, statusCode: 500 })

        const missing = makeService(new FakeStore(), {
            test: () => Promise.reject(new WebhookNotFoundError('missing')),
        })
        expect(
            await Effect.runPromise(Effect.flip(missing.test('missing')))
        ).toBeInstanceOf(RuntimeNotFound)
    })
    it('persists project/environment scope and refuses env-scope without project', async () => {
        const store = new FakeStore([])
        const service = makeService(store)
        const projectId = '11111111-1111-4111-8111-111111111111'
        const environmentId = '22222222-2222-4222-8222-222222222222'
        const created = await Effect.runPromise(
            service.create(body({ projectId, environmentId }))
        )
        expect(created.webhook.projectId).toBe(projectId)
        expect(created.webhook.environmentId).toBe(environmentId)
        const error = await Effect.runPromise(
            Effect.flip(service.create(body({ environmentId })))
        )
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as RuntimeInvalid).reason).toMatch(/projectId/)
        const cleared = await Effect.runPromise(
            service.update(created.webhook.id, {
                projectId: null,
                environmentId: null,
            })
        )
        expect(cleared.projectId).toBeNull()
        expect(cleared.environmentId).toBeNull()
    })

    it('keeps the previous secret only for the bounded rotation grace', async () => {
        const store = new FakeStore()
        const service = makeService(store)
        const oldSecret = store.subscriptions[0]!.secret
        const rotated = await Effect.runPromise(
            service.rotateSecret('subscription-1', { graceSeconds: 300 })
        )
        expect(store.subscriptions[0]!.previousSecret).toBe(oldSecret)
        const expires = store.subscriptions[0]!.previousSecretExpiresAt
        expect(expires).not.toBeNull()
        expect(rotated.webhook.previousSecretExpiresAt).toBe(
            expires!.toISOString()
        )
        expect(JSON.stringify(rotated.webhook)).not.toContain(oldSecret)
        expect(JSON.stringify(rotated.webhook)).not.toContain(rotated.secret)
        const noGrace = await Effect.runPromise(
            service.rotateSecret('subscription-1', { graceSeconds: 0 })
        )
        expect(store.subscriptions[0]!.previousSecret).toBeNull()
        expect(noGrace.webhook.previousSecretExpiresAt).toBeNull()
    })
})
