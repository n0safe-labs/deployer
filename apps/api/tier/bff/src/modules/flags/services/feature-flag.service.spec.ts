import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { FlagsClientsPort } from '../flags.clients.port'

import { FeatureFlagService } from './feature-flag.service'

const FLAG_ID = '11111111-1111-4111-8111-111111111111'

const flag = {
    id: FLAG_ID,
    key: 'checkout.v2',
    name: 'Checkout v2',
    description: '',
    kind: 'boolean' as const,
    value: true,
    enabled: true,
    scopeKind: 'platform' as const,
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    rowVersion: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
}

function makeService(runtime: Record<string, unknown>) {
    const bindEffect = vi.fn(() => runtime)
    const service = provideTo(new FeatureFlagService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(FlagsClientsPort, { bindEffect } as never)
        )
    )
    return { service, bindEffect, runtime }
}

describe('the feature-flag forwarding surface', () => {
    it('forwards list/get/create/update/delete/evaluate/events to the runtime client', async () => {
        const runtime = {
            list: vi.fn(() =>
                Effect.succeed({
                    items: [flag],
                    generatedAt: '2026-12-01T00:00:00.000Z',
                })
            ),
            get: vi.fn(() => Effect.succeed(flag)),
            create: vi.fn(() => Effect.succeed(flag)),
            update: vi.fn(() => Effect.succeed(flag)),
            delete: vi.fn(() => Effect.succeed({ deleted: true })),
            evaluate: vi.fn(() =>
                Effect.succeed({
                    key: 'checkout.v2',
                    value: true,
                    kind: 'boolean',
                    source: 'fallback',
                    reason: 'unknown',
                    flagId: null,
                    scopeKind: null,
                })
            ),
            events: vi.fn(() =>
                Effect.succeed({
                    events: [],
                    generatedAt: '2026-12-01T00:00:00.000Z',
                })
            ),
        }
        const { service, bindEffect } = makeService(runtime)

        await expect(
            Effect.runPromise(service.list({ scopeKind: 'platform' }))
        ).resolves.toMatchObject({
            items: [flag],
        })
        expect(runtime.list).toHaveBeenCalledWith({
            query: { scopeKind: 'platform' },
        })

        await expect(Effect.runPromise(service.get(FLAG_ID))).resolves.toBe(
            flag
        )
        expect(runtime.get).toHaveBeenCalledWith({ params: { id: FLAG_ID } })

        const body = {
            key: 'checkout.v3',
            name: 'Checkout v3',
            description: '',
            kind: 'boolean' as const,
            value: true,
            enabled: true,
            scopeKind: 'platform' as const,
            projectId: null,
            environmentId: null,
            serviceId: null,
            priority: 0,
            rolloutPercentage: 100,
        }
        await expect(Effect.runPromise(service.create(body))).resolves.toBe(
            flag
        )
        expect(runtime.create).toHaveBeenCalledWith(body)

        const patch = { value: false, rowVersion: 1, note: 'Kill it' }
        await expect(
            Effect.runPromise(service.update(FLAG_ID, patch))
        ).resolves.toBe(flag)
        expect(runtime.update).toHaveBeenCalledWith({
            params: { id: FLAG_ID },
            body: patch,
        })

        await expect(
            Effect.runPromise(
                service.remove(FLAG_ID, { rowVersion: 2, note: 'gone' })
            )
        ).resolves.toEqual({ deleted: true })
        expect(runtime.delete).toHaveBeenCalledWith({
            params: { id: FLAG_ID },
            query: { rowVersion: 2, note: 'gone' },
        })

        const evaluationInput = {
            key: 'checkout.v2',
            context: {},
            fallback: false,
        }
        await expect(
            Effect.runPromise(service.evaluate(evaluationInput))
        ).resolves.toMatchObject({
            reason: 'unknown',
        })
        expect(runtime.evaluate).toHaveBeenCalledWith(evaluationInput)

        await expect(
            Effect.runPromise(service.events(FLAG_ID))
        ).resolves.toMatchObject({ events: [] })
        expect(runtime.events).toHaveBeenCalledWith({ params: { id: FLAG_ID } })

        expect(bindEffect).toHaveBeenCalledWith('runtime', expect.anything())
    })
})
