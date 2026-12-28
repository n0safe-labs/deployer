import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { CapabilityNotFound } from '../domain/errors/capability-not-found.error'
import { DuplicateCapabilityError } from '../domain/errors/duplicate-capability.error'

import { builtinCapabilities } from './builtin-capabilities'
import { CapabilityRegistry } from './capability-registry.service'

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<unknown> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected the effect to fail')
    return Cause.squash(exit.cause)
}

describe('CapabilityRegistry', () => {
    it('registers the explicit allowlist and finds a known capability', async () => {
        const registry = new CapabilityRegistry.live()
        const ids = registry.list().map((capability) => capability.id)

        expect(ids).toContain('projects.list')
        expect(ids).toContain('deployments.diagnose')
        expect(ids).toContain('deployments.plan')
        expect(ids).toContain('deployments.trigger')
        expect(ids).toContain('releaseSets.create')
        expect(ids).toContain('previews.list')
        expect(ids).toContain('groups.schema')
        expect(ids).toContain('databases.backups')
        expect(ids).toHaveLength(30)
        expect(registry.definitions()).toHaveLength(30)

        const found = await Effect.runPromise(registry.find('deployments.plan'))
        expect(found.id).toBe('deployments.plan')
    })

    it('fails with typed CapabilityNotFound for an unknown id', async () => {
        const registry = new CapabilityRegistry.live()
        const failure = await failureOf(registry.find('nope.unknown'))

        expect(failure).toBeInstanceOf(CapabilityNotFound)
        expect((failure as CapabilityNotFound).kind).toBe('not_found')
    })

    it('rejects duplicate capability ids at construction', () => {
        const duplicate = [
            ...builtinCapabilities.slice(0, 1),
            ...builtinCapabilities.slice(0, 1),
        ]
        expect(() => new CapabilityRegistry.live(duplicate)).toThrow(
            DuplicateCapabilityError
        )
    })
})
