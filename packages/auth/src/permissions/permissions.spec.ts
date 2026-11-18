import { describe, expect, it, vi } from 'vitest'

import {
    AuthzUnavailableError,
    PermissionResolver,
    ResourceForbiddenError,
    ResourceResolver,
    assertGrantable,
    evaluate,
    matchesNodeSelector,
    type Grant,
    type PermissionSnapshot,
    type ResolvedResource,
} from './index'

import type { Permission } from '../authz'

const platform = { kind: 'platform' } as const
const projectA = { kind: 'project', id: 'a' } as const

const facts = (
    overrides: Partial<Parameters<typeof evaluate>[0]['facts']> = {}
) => ({
    actorId: 'u1',
    ownerId: null,
    environmentKind: null,
    now: 1_000,
    ...overrides,
})

const allow = (overrides: Partial<Grant> = {}): Grant => ({
    id: 'g-allow',
    subjectId: 'u1',
    effect: 'allow',
    target: { kind: 'permission', permission: 'service:deploy' },
    scope: platform,
    ...overrides,
})

const base = {
    actorId: 'u1',
    permission: 'service:deploy' as const,
    scope: projectA,
    lineage: [projectA, platform],
    roles: {},
}

describe('evaluate (SEC-053)', () => {
    it('allows when a live allow sits on the lineage', () => {
        const decision = evaluate({
            ...base,
            grants: [allow()],
            facts: facts(),
        })
        expect(decision).toMatchObject({ allowed: true, code: 'allowed' })
    })

    it('is deny-first: a matching deny beats an allow', () => {
        const decision = evaluate({
            ...base,
            grants: [
                allow({ id: 'g-allow' }),
                allow({ id: 'g-deny', effect: 'deny' }),
            ],
            facts: facts(),
        })
        expect(decision).toMatchObject({
            allowed: false,
            code: 'explicit-deny',
            ruleIds: ['g-deny'],
        })
    })

    it('skips revoked and expired grants, and says why', () => {
        const expired = allow({ expiresAt: 999 })
        expect(
            evaluate({ ...base, grants: [expired], facts: facts() })
        ).toMatchObject({ allowed: false, code: 'expired' })

        expect(
            evaluate({
                ...base,
                grants: [allow({ revokedAt: 500 })],
                facts: facts(),
            })
        ).toMatchObject({ allowed: false, code: 'expired' })

        expect(
            evaluate({
                ...base,
                grants: [allow({ expiresAt: 5_000 })],
                facts: facts(),
            }).allowed
        ).toBe(true)
    })

    it('applies conditions but keeps an unheld condition from widening a deny', () => {
        const ownerOnly = allow({ condition: { ownerOnly: true } })
        expect(
            evaluate({
                ...base,
                grants: [ownerOnly],
                facts: facts({ ownerId: 'someone-else' }),
            })
        ).toMatchObject({ allowed: false, code: 'condition-failed' })

        expect(
            evaluate({
                ...base,
                grants: [ownerOnly],
                facts: facts({ ownerId: 'u1' }),
            }).allowed
        ).toBe(true)

        const noProduction = allow({
            condition: { notEnvironment: ['production'] },
        })
        expect(
            evaluate({
                ...base,
                grants: [noProduction],
                facts: facts({ environmentKind: 'production' }),
            })
        ).toMatchObject({ allowed: false, code: 'condition-failed' })
    })

    it('honours inheritance: a project grant reaches a service, a sibling does not', () => {
        const serviceScope = { kind: 'service', id: 's1' } as const
        const lineage = [serviceScope, projectA, platform]
        const grant = allow({ scope: projectA })

        expect(
            evaluate({
                ...base,
                scope: serviceScope,
                lineage,
                grants: [grant],
                facts: facts(),
            }).allowed
        ).toBe(true)

        expect(
            evaluate({
                ...base,
                scope: serviceScope,
                lineage,
                grants: [allow({ scope: { kind: 'project', id: 'b' } })],
                facts: facts(),
            })
        ).toMatchObject({ allowed: false, code: 'no-grant' })
    })

    it('has no superAdmin bypass: the role grants exactly what the table says', () => {
        const grant = allow({
            target: { kind: 'role', role: 'superAdmin' },
        })
        const decision = evaluate({
            ...base,
            permission: 'user:delete',
            scope: platform,
            lineage: [platform],
            grants: [grant],
            roles: { superAdmin: ['user:get'] },
            facts: facts(),
        })
        expect(decision).toMatchObject({ allowed: false, code: 'no-grant' })

        // A role the table does not know grants nothing, even if its name is the root role.
        expect(
            evaluate({
                ...base,
                permission: 'user:get',
                scope: platform,
                lineage: [platform],
                grants: [grant],
                roles: {},
                facts: facts(),
            }).allowed
        ).toBe(false)
    })

    it('intersects the credential ceiling', () => {
        const decision = evaluate({
            ...base,
            grants: [allow()],
            ceiling: ['service:read'],
            facts: facts(),
        })
        expect(decision).toMatchObject({ allowed: false, code: 'ceiling' })
    })
})

describe('assertGrantable (SEC-054)', () => {
    const grantor = {
        permissions: ['role:assign', 'user:get'],
        rank: 2,
        role: 'admin',
    }

    it('caps a grant at the grantor’s own capabilities', () => {
        expect(
            assertGrantable({
                grantor,
                request: {
                    effect: 'allow',
                    target: { kind: 'permission', permission: 'user:delete' },
                    permissions: ['user:delete'],
                    scope: projectA,
                },
            })
        ).toMatchObject({ code: 'not-held' })
    })

    it('requires a strictly lower rank for a role grant', () => {
        expect(
            assertGrantable({
                grantor,
                request: {
                    effect: 'allow',
                    target: { kind: 'role', role: 'admin' },
                    permissions: ['user:get'],
                    scope: platform,
                    rank: 2,
                },
            })
        ).toMatchObject({ code: 'outranks' })

        expect(
            assertGrantable({
                grantor,
                request: {
                    effect: 'allow',
                    target: { kind: 'role', role: 'viewer' },
                    permissions: ['user:get'],
                    scope: platform,
                    rank: 0,
                },
            })
        ).toBeNull()
    })

    it('never grants a reserved role through an invite, and only the root role grants it', () => {
        const request = {
            effect: 'allow' as const,
            target: { kind: 'role' as const, role: 'superAdmin' },
            permissions: ['user:get'],
            scope: platform,
            rank: 3,
        }
        expect(
            assertGrantable({
                grantor: { ...grantor, role: 'superAdmin' },
                request: { ...request, source: 'invite' },
            })
        ).toMatchObject({ code: 'reserved-role' })

        expect(assertGrantable({ grantor, request })).toMatchObject({
            code: 'reserved-role',
        })

        // The root role is the one role that may grant itself; equality is allowed only there.
        expect(
            assertGrantable({
                grantor: {
                    permissions: ['user:get'],
                    rank: 3,
                    role: 'superAdmin',
                },
                request,
            })
        ).toBeNull()
    })

    it('grants ownership only to an owner, and lets the recovery path through', () => {
        const request = {
            effect: 'allow' as const,
            target: { kind: 'permission' as const, permission: 'user:get' },
            permissions: ['user:get'],
            scope: projectA,
            owner: true,
        }
        expect(assertGrantable({ grantor, request })).toMatchObject({
            code: 'owner-only',
        })
        expect(
            assertGrantable({ grantor: { ...grantor, ownerOf: true }, request })
        ).toBeNull()
        expect(
            assertGrantable({
                grantor,
                request: { ...request, source: 'recovery' },
            })
        ).toBeNull()
    })

    it('refuses a permission the catalogue does not declare', () => {
        expect(
            assertGrantable({
                grantor,
                request: {
                    effect: 'allow',
                    target: { kind: 'permission', permission: 'nope:nope' },
                    permissions: ['nope:nope'],
                    scope: platform,
                },
            })
        ).toMatchObject({ code: 'unknown-permission' })
    })
})

describe('PermissionResolver (SEC-055)', () => {
    const snapshot: PermissionSnapshot = {
        epoch: 7,
        roles: [
            { name: 'viewer', permissions: ['service:read'] },
            {
                name: 'deployer',
                permissions: ['service:read', 'service:deploy'],
            },
        ],
        grants: [
            {
                id: 'g1',
                subjectId: 'u1',
                effect: 'allow',
                target: { kind: 'role', role: 'deployer' },
                scope: projectA,
            },
            {
                id: 'g2',
                subjectId: 'u1',
                effect: 'deny',
                target: { kind: 'permission', permission: 'service:read' },
                scope: projectA,
            },
        ],
    }

    const request = {
        subjectId: 'u1',
        scope: projectA,
        lineage: [projectA, platform],
        facts: { now: 1_000 },
    }

    it('expands roles, applies a deny, and memoises the snapshot', async () => {
        const read = vi.fn(() => Promise.resolve(snapshot))
        const resolver = new PermissionResolver({ read })

        const capabilities = await resolver.capabilities(request)
        expect([...capabilities]).toEqual(['service:deploy'])
        expect(
            (await resolver.decide({ ...request, permission: 'service:read' }))
                .allowed
        ).toBe(false)

        await resolver.capabilities(request)
        expect(read).toHaveBeenCalledTimes(1)
        expect(resolver.epoch).toBe(7)
    })

    it('fails closed: a reader error is AuthzUnavailable, never an allow', async () => {
        const resolver = new PermissionResolver(
            { read: async () => Promise.reject(new Error('db down')) },
            { ttlMs: 0 }
        )
        await expect(resolver.capabilities(request)).rejects.toBeInstanceOf(
            AuthzUnavailableError
        )
        await expect(
            resolver.decide({ ...request, permission: 'service:deploy' })
        ).rejects.toBeInstanceOf(AuthzUnavailableError)
    })

    it('keeps deciding from a warm cache, and `fresh` bypasses it', async () => {
        const read = vi.fn(() => Promise.resolve(snapshot))
        const resolver = new PermissionResolver({ read })

        await resolver.capabilities(request)
        await resolver.capabilities(request)
        expect(read).toHaveBeenCalledTimes(1)

        await resolver.capabilities({ ...request, fresh: true })
        expect(read).toHaveBeenCalledTimes(2)
    })

    it('uses the per-request memo instead of recomputing', async () => {
        const resolver = new PermissionResolver({
            read: () => Promise.resolve(snapshot),
        })
        const memo = new Map<string, readonly Permission[]>()
        await resolver.capabilities({ ...request, memo })
        await resolver.capabilities({ ...request, memo })
        expect(memo.size).toBe(1)
    })
})

describe('ResourceResolver (SEC-056)', () => {
    const stored: ResolvedResource = {
        ref: { kind: 'service', id: 's1' },
        ancestry: [
            { kind: 'environment', id: 'prod' },
            { kind: 'project', id: 'a' },
        ],
        attributes: {
            ownerId: 'u9',
            environmentKind: 'production',
            labels: { region: 'eu' },
        },
    }
    const resolver = new ResourceResolver((ref) =>
        Promise.resolve(
            ref.kind === 'service' && ref.id === 's1' ? stored : null
        )
    )

    it('refuses a claimed parent the stored resource does not have', async () => {
        await expect(
            resolver.resolve(stored.ref, {
                claimedParent: { kind: 'project', id: 'b' },
            })
        ).rejects.toBeInstanceOf(ResourceForbiddenError)
    })

    it('includes the environment only when the request carries one', async () => {
        const resolved = await resolver.resolve(stored.ref)
        const without = resolver.lineageOf(resolved)
        expect(without.map((ref) => ref.kind)).toEqual([
            'service',
            'project',
            'platform',
        ])

        const withEnv = resolver.lineageOf(resolved, {
            kind: 'environment',
            id: 'prod',
        })
        expect(withEnv.map((ref) => ref.kind)).toEqual([
            'service',
            'environment',
            'project',
            'platform',
        ])
    })

    it('refuses an environment the stored resource does not have', async () => {
        await expect(
            resolver.resolve(stored.ref, {
                environment: { kind: 'environment', id: 'dev' },
            })
        ).rejects.toBeInstanceOf(ResourceForbiddenError)
    })

    it('matches a node selector against labels', () => {
        expect(matchesNodeSelector({ region: 'eu' }, { region: 'eu' })).toBe(
            true
        )
        expect(matchesNodeSelector({ region: 'eu' }, { region: 'us' })).toBe(
            false
        )
        expect(matchesNodeSelector(undefined, {})).toBe(true)
    })
})
