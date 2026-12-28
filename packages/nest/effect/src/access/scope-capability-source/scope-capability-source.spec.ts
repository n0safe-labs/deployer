import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { CapabilitySet, Scope } from '@deployer/auth/authz'
import type { PermissionStore } from '@deployer/auth/permissions'

import {
    scopeCapabilityStore,
    type ScopeCapabilitySource,
} from './scope-capability-source'

const actor = { id: 'u1', role: 'viewer' }
const PROJECT: Scope = { kind: 'project', id: 'p1' }

function storeOf(
    platform: readonly string[],
    scoped: readonly string[] = []
): PermissionStore {
    return {
        capabilities: (_actor, scope) =>
            Effect.succeed({
                permissions:
                    scope.kind === 'platform'
                        ? ([...platform] as CapabilitySet['permissions'])
                        : ([...scoped] as CapabilitySet['permissions']),
                sources:
                    scope.kind === 'platform' ? ['platform'] : ['scoped'],
            }),
    }
}

const sourceOf = (permissions: readonly string[]): ScopeCapabilitySource => ({
    capabilities: () =>
        Effect.succeed({
            permissions: [...permissions] as CapabilitySet['permissions'],
            sources: ['source'],
        }),
})

describe('scopeCapabilityStore', () => {
    it('keeps the platform answer for the platform scope', async () => {
        const store = scopeCapabilityStore(storeOf(['role:read']), () => [
            sourceOf(['service:deploy']),
        ])

        const answer = await Effect.runPromise(
            store.capabilities(actor, { kind: 'platform' })
        )

        expect(answer.permissions).toEqual(['role:read'])
        expect(answer.sources).toEqual(['platform'])
    })

    it('unions the custom scoped grants of the base store with a source', async () => {
        const store = scopeCapabilityStore(
            storeOf(['role:read'], ['service:deploy']),
            () => [sourceOf(['project:read'])]
        )

        const answer = await Effect.runPromise(
            store.capabilities(actor, PROJECT)
        )

        expect([...answer.permissions].sort()).toEqual([
            'project:read',
            'role:read',
            'service:deploy',
        ])
        expect(answer.sources).toEqual(['platform', 'scoped', 'source'])
    })

    it('unions every source that answers instead of letting the first win', async () => {
        const store = scopeCapabilityStore(storeOf([]), () => [
            sourceOf(['project:read']),
            sourceOf(['service:deploy']),
        ])

        const answer = await Effect.runPromise(
            store.capabilities(actor, PROJECT)
        )

        expect([...answer.permissions].sort()).toEqual([
            'project:read',
            'service:deploy',
        ])
    })

    it('keeps the platform fallback when no source claims the scope', async () => {
        const store = scopeCapabilityStore(storeOf(['role:read']), () => [])

        const answer = await Effect.runPromise(
            store.capabilities(actor, PROJECT)
        )

        expect(answer.permissions).toEqual(['role:read'])
    })
})
