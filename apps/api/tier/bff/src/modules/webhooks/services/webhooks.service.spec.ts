import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    Webhook,
    WebhookCreateBody,
    WebhookDeliveryDetail,
} from '@deployer/bff-contracts/modules/webhooks'
import { webhooksContract } from '@deployer/bff-contracts/modules/webhooks'

import { WebhooksClientsPort } from '../webhooks.clients.port'

import { WebhooksService } from './webhooks.service'

const NOW = '2026-12-08T12:00:00.000Z'
const WEBHOOK_ID = '77777777-7777-4777-8777-777777777777'

const webhook = (overrides: Partial<Webhook> = {}): Webhook => ({
    id: WEBHOOK_ID,
    name: 'Deploy hooks',
    url: 'https://hooks.example.com/deployer',
    eventTypes: ['deployment.failed'],
    projectId: null,
    environmentId: null,
    enabled: true,
    active: true,
    headerNames: ['X-Tenant'],
    secretConfigured: true,
    secretRotatedAt: null,
    previousSecretExpiresAt: null,
    timeoutMs: 10_000,
    retry: { maxAttempts: 5, backoffBaseMs: 1000, backoffMaxMs: 60_000 },
    createdAt: NOW,
    updatedAt: NOW,
    lastDelivery: null,
    ...overrides,
})

const deliveryRow = {
    id: '88888888-8888-4888-8888-888888888888',
    subscriptionId: WEBHOOK_ID,
    subscriptionName: 'Deploy hooks',
    eventId: '99999999-9999-4999-8999-999999999999',
    eventType: 'deployment.failed',
    status: 'delivered' as const,
    attempts: 1,
    maxAttempts: 5,
    nextAttemptAt: NOW,
    lastStatusCode: 202,
    lastError: null,
    occurredAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: NOW,
}

const makeService = (runtime: Record<string, unknown>) => {
    const effectFor = vi.fn(() => runtime)
    const service = provideTo(new WebhooksService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(WebhooksClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor, runtime }
}

describe('the webhooks screen forwarding', () => {
    it('binds the runtime client and returns the list unchanged', async () => {
        const list = { webhooks: [webhook()], generatedAt: NOW }
        const { service, effectFor } = makeService({
            list: vi.fn(() => Effect.succeed(list)),
        })
        const result = await Effect.runPromise(service.list())
        expect(effectFor).toHaveBeenCalledWith('runtime', webhooksContract)
        expect(result).toBe(list)
    })

    it('forwards a create body unchanged and keeps the one-time secret', async () => {
        const create = vi.fn(() =>
            Effect.succeed({
                webhook: webhook(),
                secret: 'a-generated-secret-1234',
            })
        )
        const { service } = makeService({ create })
        const input: WebhookCreateBody = {
            name: 'Deploy hooks',
            url: 'https://hooks.example.com/deployer',
            eventTypes: ['deployment.failed'],
            enabled: true,
            active: true,
            timeoutMs: 10_000,
        }
        const result = await Effect.runPromise(service.create(input))
        expect(create).toHaveBeenCalledWith(input)
        expect(result.webhook.id).toBe(WEBHOOK_ID)
        expect(result.secret).toBe('a-generated-secret-1234')
    })

    it('forwards update, test, rotation, list and detail', async () => {
        const update = vi.fn(() => Effect.succeed(webhook({ name: 'Renamed' })))
        const test = vi.fn(() =>
            Effect.succeed({
                delivered: true,
                statusCode: 202,
                error: null,
                eventId: '99999999-9999-4999-8999-999999999999',
                at: NOW,
            })
        )
        const rotateSecret = vi.fn(() =>
            Effect.succeed({
                webhook: webhook({ secretRotatedAt: NOW }),
                secret: 'a-new-secret-value-1234',
            })
        )
        const deliveries = vi.fn(() =>
            Effect.succeed({ deliveries: [deliveryRow], generatedAt: NOW })
        )
        const deliveryDetail: WebhookDeliveryDetail = {
            delivery: deliveryRow,
            attempts: [
                {
                    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    deliveryId: deliveryRow.id,
                    attempt: 1,
                    status: 'delivered',
                    statusCode: 202,
                    error: null,
                    requestPayload: { id: deliveryRow.eventId },
                    responseBody: null,
                    startedAt: NOW,
                    finishedAt: NOW,
                    createdAt: NOW,
                },
            ],
            payload: { deploymentId: 'deployment-1' },
            generatedAt: NOW,
        }
        const delivery = vi.fn(() => Effect.succeed(deliveryDetail))
        const { service } = makeService({
            update,
            test,
            rotateSecret,
            deliveries,
            delivery,
        })

        await Effect.runPromise(service.update(WEBHOOK_ID, { name: 'Renamed' }))
        expect(update).toHaveBeenCalledWith({
            params: { id: WEBHOOK_ID },
            body: { name: 'Renamed' },
        })

        const tested = await Effect.runPromise(service.test(WEBHOOK_ID))
        expect(tested).toMatchObject({ delivered: true, statusCode: 202 })

        await Effect.runPromise(
            service.rotateSecret(WEBHOOK_ID, {
                secret: 'a-new-secret-value-1234',
            })
        )
        expect(rotateSecret).toHaveBeenCalledWith({
            params: { id: WEBHOOK_ID },
            body: { secret: 'a-new-secret-value-1234' },
        })

        const rows = await Effect.runPromise(
            service.deliveries({ subscriptionId: WEBHOOK_ID, limit: 20 })
        )
        expect(deliveries).toHaveBeenCalledWith({
            query: { subscriptionId: WEBHOOK_ID, limit: 20 },
        })
        expect(rows.deliveries).toHaveLength(1)

        const detail = await Effect.runPromise(service.delivery(deliveryRow.id))
        expect(delivery).toHaveBeenCalledWith({
            params: { id: deliveryRow.id },
        })
        expect(detail.attempts).toHaveLength(1)
    })

    it('forwards a redelivery and returns the new delivery', async () => {
        const redeliver = vi.fn(() =>
            Effect.succeed({
                ...deliveryRow,
                id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            })
        )
        const { service } = makeService({ redeliver })
        const result = await Effect.runPromise(
            service.redeliver(deliveryRow.id)
        )
        expect(redeliver).toHaveBeenCalledWith({
            params: { id: deliveryRow.id },
        })
        expect(result.id).toBe('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    })

    it('does not swallow a runtime refusal', async () => {
        const refusal = new Error('forbidden')
        const { service } = makeService({
            create: () => Effect.fail(refusal),
        })
        await expect(
            Effect.runPromise(
                service.create({
                    name: 'x',
                    url: 'https://hooks.example.com',
                    eventTypes: ['deployment.failed'],
                    enabled: true,
                    active: true,
                    timeoutMs: 10_000,
                })
            )
        ).rejects.toBe(refusal)
    })
})
