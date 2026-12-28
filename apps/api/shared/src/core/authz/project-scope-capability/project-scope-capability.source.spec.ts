import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { decide } from '@deployer/auth/authz'
import { platformRoleStore } from '@deployer/nest-effect/authz'

import {
    accessPolicy,
    clearScopeCapabilitySources,
    installScopeCapabilitySource,
    scopeCapabilityStore,
} from '../access-policy/access-policy'
import { ProjectScopeCapabilitySource } from './project-scope-capability.source'

import type { GlobalDatabase } from '../../modules/database/global/global-database/global-database.service'

/**
 * A database whose single membership read answers with `row`.
 *
 * The source issues exactly one joined `select`, so the chain is faked at that boundary: owner + this actor's
 * collaborator role for the project. `undefined` is "no such project".
 */
function databaseOf(
    row: { ownerId: string; role: string | null } | undefined
): { readonly db: GlobalDatabase } {
    const chain = {
        from: () => chain,
        leftJoin: () => chain,
        where: () => chain,
        limit: () => Effect.succeed(row === undefined ? [] : [row]),
    }
    return {
        db: { select: () => chain },
    } as unknown as { readonly db: GlobalDatabase }
}

const PROJECT = { kind: 'project', id: 'proj-1' } as const

function decisionFor(
    row: { ownerId: string; role: string | null } | undefined,
    actor: { id: string; role: string },
    permission: 'project:read' | 'project:write' | 'service:deploy'
) {
    const source = new ProjectScopeCapabilitySource.live(databaseOf(row))
    const store = scopeCapabilityStore(platformRoleStore(), () => [source])
    return Effect.runPromise(store.capabilities(actor, PROJECT)).then(
        (capabilities) =>
            decide({
                permission,
                scope: PROJECT,
                capabilities,
                facts: { actorId: actor.id, now: Date.now() },
            })
    )
}

describe('ProjectScopeCapabilitySource', () => {
    it('allows the owner to read the project', async () => {
        const decision = await decisionFor(
            { ownerId: 'owner-1', role: null },
            // A platform `user` holds nothing, so the answer can only come from the project row.
            { id: 'owner-1', role: 'user' },
            'project:read'
        )

        expect(decision.allowed).toBe(true)
    })

    it('allows a deployer to deploy but not to administer the project', async () => {
        const deployer = { id: 'deployer-1', role: 'user' }
        const row = { ownerId: 'owner-1', role: 'deployer' }

        await expect(
            decisionFor(row, deployer, 'service:deploy')
        ).resolves.toMatchObject({
            allowed: true,
        })
        await expect(
            decisionFor(row, deployer, 'project:write')
        ).resolves.toMatchObject({
            allowed: false,
        })
    })

    it('denies a non-member', async () => {
        const decision = await decisionFor(
            { ownerId: 'owner-1', role: null },
            { id: 'stranger', role: 'user' },
            'project:read'
        )

        expect(decision.allowed).toBe(false)
    })

    it('exposes the Effect-native project capability read', async () => {
        const source = new ProjectScopeCapabilitySource.live(
            databaseOf({ ownerId: 'owner-1', role: null })
        )

        const capabilities = await Effect.runPromise(
            source.projectCapabilitiesEffect('owner-1', 'proj-1')
        )

        expect(capabilities?.sources).toContain('project owner')
    })

    it('answers scope capability queries as an Effect', async () => {
        const source = new ProjectScopeCapabilitySource.live(
            databaseOf({ ownerId: 'owner-1', role: null })
        )

        const effect = source.capabilities({
            actorId: 'owner-1',
            scope: PROJECT,
        })
        expect(Effect.isEffect(effect)).toBe(true)

        const capabilities = await Effect.runPromise(effect)
        expect(capabilities?.sources).toContain('project owner')
    })

    it('reaches the process policy once the tier installs it', async () => {
        installScopeCapabilitySource(
            new ProjectScopeCapabilitySource.live(
                databaseOf({ ownerId: 'owner-1', role: null })
            )
        )
        try {
            const capabilities = await Effect.runPromise(
                accessPolicy().store.capabilities(
                    { id: 'owner-1', role: 'user' },
                    PROJECT
                )
            )
            expect(capabilities.permissions).toContain('project:read')
        } finally {
            clearScopeCapabilitySources()
        }
    })

    it('allows a platform superAdmin through the platform store', async () => {
        const decision = await decisionFor(
            // Not a member: the project row answers empty, so only the platform role can grant.
            { ownerId: 'owner-1', role: null },
            { id: 'root-1', role: 'superAdmin' },
            'project:read'
        )

        expect(decision.allowed).toBe(true)
    })
})
