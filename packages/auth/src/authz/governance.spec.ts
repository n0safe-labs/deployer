import { describe, expect, it } from 'vitest'

import { catalogIssues, isMutating, isSystemOnly } from './catalog'
import { checkCustomRole, notAbove, systemRoleSeedRows } from './custom-roles'
import { PERMISSIONS, capabilitiesOfRole } from './definition'
import { generateAuthzSeed, renderSeedReport } from './seed'

describe('catalog', () => {
    it('has no permission the role editor cannot reach', () => {
        expect(catalogIssues()).toEqual([])
    })

    it('derives mutating from risk and systemOnly from the declaration', () => {
        expect(isMutating('project:read')).toBe(false)
        expect(isMutating('secret:reveal')).toBe(false)
        expect(isMutating('project:write')).toBe(true)
        expect(isSystemOnly('project:read')).toBe(false)
    })

    it('refuses an unknown permission at the type level (the union is the check)', () => {
        expect(Object.keys(PERMISSIONS)).toContain('deployment:create')
    })
})

describe('the subset rule', () => {
    const admin = capabilitiesOfRole('superAdmin')
    const viewer = capabilitiesOfRole('viewer')

    it('lets a caller act on a target strictly below it', () => {
        expect(notAbove(admin, viewer)).toBe(true)
    })

    it('refuses an equal set, so two admins cannot demote each other', () => {
        expect(notAbove(admin, admin)).toBe(false)
    })

    it('refuses a target that holds something the caller lacks', () => {
        expect(
            notAbove(['project:read'], ['project:read', 'project:delete'])
        ).toBe(false)
    })
})

describe('custom roles', () => {
    const actor = capabilitiesOfRole('admin')

    it('accepts a subset of what the creator holds', () => {
        expect(
            checkCustomRole({
                draft: {
                    name: 'release-manager',
                    scope: 'project',
                    permissions: ['service:deploy'],
                },
                actorPermissions: capabilitiesOfRole('maintainer'),
            })
        ).toMatchObject({ ok: true })
    })

    it('refuses a permission the creator does not hold', () => {
        expect(
            checkCustomRole({
                draft: {
                    name: 'shadow-owner',
                    scope: 'platform',
                    permissions: ['platform.secret:reveal'],
                },
                actorPermissions: actor,
            })
        ).toMatchObject({ ok: false, reason: 'not-held' })
    })

    it('refuses a system role name and a duplicate at the same scope', () => {
        expect(
            checkCustomRole({
                draft: { name: 'owner', scope: 'project', permissions: [] },
                actorPermissions: actor,
            })
        ).toMatchObject({ ok: false, reason: 'system-role-name' })

        expect(
            checkCustomRole({
                draft: { name: 'custom', scope: 'platform', permissions: [] },
                actorPermissions: actor,
                existing: [{ name: 'custom', scopeKind: 'platform' }],
            })
        ).toMatchObject({ ok: false, reason: 'duplicate-role' })
    })

    it('refuses a role beyond the per-scope cap', () => {
        expect(
            checkCustomRole({
                draft: { name: 'extra', scope: 'project', permissions: [] },
                actorPermissions: actor,
                existing: [{ name: 'one', scopeKind: 'project' }],
                limit: 1,
            })
        ).toMatchObject({ ok: false, reason: 'role-limit' })
    })
})

describe('system role seed rows', () => {
    it('are deterministic and carry a content hash of name, scope and permissions', () => {
        const first = systemRoleSeedRows()
        const second = systemRoleSeedRows()
        expect(first).toEqual(second)
        expect(first.map((row) => row.name)).toEqual(
            [...first.map((row) => row.name)].sort()
        )
        for (const row of first)
            expect(row.contentHash).toMatch(/^[0-9a-f]{8}$/)
    })
})

describe('SEC-052 seed generator', () => {
    const input = {
        users: [
            { id: 'u1', role: 'superAdmin' },
            { id: 'u2', role: 'member' },
            { id: 'u3', role: 'viewer', disabled: true },
        ],
        projects: [
            { id: 'p1', ownerId: 'u1' },
            { id: 'p2', ownerId: null },
        ],
        collaborators: [
            { projectId: 'p1', userId: 'u2', role: 'maintainer' },
            { projectId: 'p1', userId: 'u3', role: 'owner' },
            { projectId: 'p1', userId: 'u1', role: 'wizard' },
        ],
    }

    it('maps the legacy role, ownership and collaborators into grants', () => {
        const result = generateAuthzSeed(input)
        const grants = result.grants.map(
            (grant) => `${grant.source}:${grant.subjectId}:${grant.roleName}`
        )

        // `member` is not a platform role: it migrates to the baseline account.
        expect(grants).toContain('migration:u2:user')
        expect(grants).toContain('ownership:u1:owner')
        expect(grants).toContain('migration:u2:maintainer')
    })

    it('never promotes a project role to the platform', () => {
        const { grants, report } = generateAuthzSeed({
            users: [{ id: 'u1', role: 'owner' }],
            projects: [],
            collaborators: [],
        })
        expect(grants).toEqual([])
        expect(report.dropped[0]?.reason).toBe('unknown platform role "owner"')
    })

    it('reports orphans and unmappable rows instead of writing them', () => {
        const { report } = generateAuthzSeed(input)
        expect(report.projectsWithoutOwner).toEqual(['p2'])
        expect(report.dropped).toEqual([
            {
                ref: 'collaborator:p1:u3',
                reason: 'user is absent or disabled',
            },
            {
                ref: 'collaborator:p1:u1',
                reason: 'unknown project role "wizard"',
            },
        ])
        expect(renderSeedReport(generateAuthzSeed(input))).toContain(
            'DRY RUN (ready)'
        )
    })

    it('blocks when no active account would keep platform access', () => {
        const { report } = generateAuthzSeed({
            ...input,
            users: [{ id: 'u2', role: 'member' }],
        })
        expect(report.ok).toBe(false)
        expect(report.blockers[0]).toMatch(/superAdmin/)
    })

    it('is idempotent: a second run produces the same dedupe keys', () => {
        const first = generateAuthzSeed(input).grants.map(
            (grant) => grant.dedupeKey
        )
        const second = generateAuthzSeed(input).grants.map(
            (grant) => grant.dedupeKey
        )
        expect(new Set(first).size).toBe(first.length)
        expect(second).toEqual(first)
    })
})
