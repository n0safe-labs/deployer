import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { CapabilityNotFound } from '../domain/errors/capability-not-found.error'
import { CapabilityRegistry } from '../registry/capability-registry.service'

import { CapabilityDiscoveryService } from './capability-discovery.service'

const registry = new CapabilityRegistry.live()
const discovery = new CapabilityDiscoveryService.live()

const run = <A, E>(effect: Effect.Effect<A, E, CapabilityRegistry>) =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(CapabilityRegistry, registry))
    )

async function failureOf<A, E>(
    effect: Effect.Effect<A, E, CapabilityRegistry>
): Promise<unknown> {
    const exit = await Effect.runPromiseExit(
        effect.pipe(Effect.provideService(CapabilityRegistry, registry))
    )
    if (Exit.isSuccess(exit)) throw new Error('expected the effect to fail')
    return Cause.squash(exit.cause)
}

describe('CapabilityDiscoveryService', () => {
    it('searches by token query across id, name, description and keywords', async () => {
        const result = await run(
            discovery.search({ query: 'deploy', limit: 50 })
        )

        expect(result.total).toBeGreaterThan(0)
        expect(result.items.map((item) => item.id)).toContain(
            'deployments.trigger'
        )
        expect(result.items.every((item) => !('inputSchema' in item))).toBe(
            true
        )
        expect(Object.keys(result.items[0] ?? {}).sort()).toEqual([
            'category',
            'description',
            'domain',
            'id',
            'name',
            'requiresConfirmation',
            'risk',
        ])
    })

    it('filters by domain, category, keywords and limit', async () => {
        const fleet = await run(
            discovery.search({ domain: 'fleet', limit: 20 })
        )
        expect(fleet.items.map((item) => item.id)).toEqual([
            'fleet.nodes',
            'previews.list',
        ])

        const diagnosis = await run(
            discovery.search({ category: 'diagnosis', limit: 20 })
        )
        expect(diagnosis.items.map((item) => item.id)).toEqual([
            'deployments.diagnose',
        ])

        const keyword = await run(
            discovery.search({ keywords: ['deploy'], limit: 20 })
        )
        expect(keyword.items.map((item) => item.id)).toContain(
            'deployments.trigger'
        )
        const missing = await run(
            discovery.search({ keywords: ['no-such-keyword'], limit: 20 })
        )
        expect(missing.total).toBe(0)

        const limited = await run(discovery.search({ limit: 1 }))
        expect(limited.items).toHaveLength(1)
        expect(limited.total).toBeGreaterThan(1)
        expect(limited.limit).toBe(1)
    })

    it('describes the full definition with real JSON Schemas and no execute function', async () => {
        const result = await run(
            discovery.describe({ capabilityId: 'deployments.plan' })
        )

        expect(result.capability.id).toBe('deployments.plan')
        expect(result.capability.inputSchema).toMatchObject({
            type: 'object',
        })
        expect(result.capability.inputSchema).toHaveProperty('properties')
        expect(result.capability.outputSchema).not.toBeNull()
        expect(result.capability.requiredPermissions).toContain(
            'deployment:read'
        )
        expect(result.capability.confirmationTtlSeconds).toBeNull()
        expect(
            Object.prototype.hasOwnProperty.call(result.capability, 'execute')
        ).toBe(false)
    })

    it('fails with CapabilityNotFound when describing an unknown capability', async () => {
        const failure = await failureOf(
            discovery.describe({ capabilityId: 'missing.capability' })
        )
        expect(failure).toBeInstanceOf(CapabilityNotFound)
    })
})
