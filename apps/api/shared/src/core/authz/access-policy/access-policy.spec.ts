import { afterEach, describe, expect, it } from 'vitest'

import { runWithTenant } from '../../modules/tenant/tenant-context'
import {
    clearRoleSnapshot,
    installRoleSnapshot,
} from '../role-catalog/role-catalog'

import {
    accessPolicy,
    actorCeilingStore,
    armAuthzEnforce,
    effectiveMfaPolicyFor,
    installAuthzSettings,
    installMfaOrganizationPolicies,
    installMfaPolicy,
    roleTableStore,
} from './access-policy'

/**
 * The gate's capability source (`SEC-062`), which is where an enforcement flip actually gets its answers.
 *
 * Two failure modes are worth a test each: a custom role being refused because the store only knew the shipped table
 * (a lockout), and a platform role being mistaken for a project capability (privilege escalation).
 */
const actor = (role: string) => ({ id: 'u1', role })

describe('roleTableStore', () => {
    afterEach(() => {
        clearRoleSnapshot()
        installMfaPolicy(null)
        installMfaOrganizationPolicies({})
    })

    it('answers a platform role from the shipped table before any snapshot exists', async () => {
        const store = roleTableStore()

        const admin = await store.capabilities(actor('superAdmin'), {
            kind: 'platform',
        })
        const viewer = await store.capabilities(actor('viewer'), {
            kind: 'platform',
        })

        expect(admin.permissions).toContain('user:delete')
        expect(viewer.permissions).not.toContain('user:delete')
        expect(viewer.permissions).toContain('cluster:read')
    })

    it('honours a CUSTOM role once the catalogue snapshot is installed', async () => {
        installRoleSnapshot(9, [
            { name: 'support', permissions: ['audit:read', 'user:list'] },
        ])

        const capabilities = await roleTableStore().capabilities(
            actor('support'),
            { kind: 'platform' }
        )

        expect(capabilities.permissions).toEqual(['audit:read', 'user:list'])
    })

    it("grants nothing for a project scope: membership is the project service's fact, not a platform role's", async () => {
        const store = roleTableStore()

        // Even the highest platform role gets no project capability from here. A project-scoped declaration under
        // `enforce` is therefore a denial — fail-closed, and the reason those routes stay with their owning service.
        const superAdmin = await store.capabilities(actor('superAdmin'), {
            kind: 'project',
            id: 'p-1',
        })

        expect(superAdmin.permissions).toEqual([])
        expect(superAdmin.sources).toEqual([])
    })

    it('answers a custom project assignment at the project scope (FEAT-112)', async () => {
        installRoleSnapshot(
            10,
            [
                {
                    name: 'release-manager',
                    permissions: ['service:deploy'],
                    scope: 'project',
                    resourceId: 'p-1',
                },
            ],
            [
                {
                    id: 'g-1',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'release-manager',
                    scope: { kind: 'project', id: 'p-1' },
                    effect: 'allow',
                },
            ]
        )

        const capability = await roleTableStore().capabilities(actor('user'), {
            kind: 'project',
            id: 'p-1',
        })

        expect(capability.permissions).toEqual(['service:deploy'])
        expect(capability.sources).toEqual(['release-manager@project:p-1'])
    })

    it('never lets a project assignment grant a platform capability', async () => {
        installRoleSnapshot(
            10,
            [
                {
                    name: 'bad-project-role',
                    permissions: ['user:delete', 'service:deploy'],
                    scope: 'project',
                },
            ],
            [
                {
                    id: 'g-1',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'bad-project-role',
                    scope: { kind: 'project', id: 'p-1' },
                    effect: 'allow',
                },
            ]
        )

        const capability = await roleTableStore().capabilities(actor('user'), {
            kind: 'project',
            id: 'p-1',
        })

        expect(capability.permissions).not.toContain('user:delete')
        expect(capability.permissions).toContain('service:deploy')
    })

    it('applies a deny from an assignment over the built-in grant', async () => {
        installRoleSnapshot(
            10,
            [
                {
                    name: 'no-deploy',
                    permissions: ['service:deploy'],
                    scope: 'project',
                },
            ],
            [
                {
                    id: 'g-1',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'no-deploy',
                    scope: { kind: 'project', id: 'p-1' },
                    effect: 'deny',
                },
            ]
        )

        const capability = await roleTableStore().capabilities(actor('user'), {
            kind: 'project',
            id: 'p-1',
        })

        expect(capability.permissions).not.toContain('service:deploy')
    })

    it('grants nothing to a role the catalogue does not list', async () => {
        installRoleSnapshot(9, [
            { name: 'support', permissions: ['audit:read'] },
        ])

        const capabilities = await roleTableStore().capabilities(
            actor('deleted-role'),
            { kind: 'platform' }
        )

        expect(capabilities.permissions).toEqual([])
    })

    it('carries the snapshot and its epoch, so the refresher reads the policy through the port (AUTHZ-019)', async () => {
        const readSnapshot = roleTableStore().snapshot
        expect(readSnapshot).toBeDefined()
        if (readSnapshot === undefined) throw new Error('no snapshot source')

        const before = await readSnapshot()
        expect(before.epoch).toBe(0)
        expect(before.roles.some((role) => role.name === 'superAdmin')).toBe(
            true
        )

        installRoleSnapshot(11, [
            { name: 'support', permissions: ['audit:read'] },
        ])
        const after = await readSnapshot()
        expect(after).toEqual({
            epoch: 11,
            roles: [
                {
                    name: 'support',
                    permissions: ['audit:read'],
                    resourceId: null,
                },
            ],
            assignments: [],
        })
    })

    it('intersects an API key with the permissions it recorded (AUTH-056)', async () => {
        installRoleSnapshot(12, [
            { name: 'viewer', permissions: ['project:read', 'user:list'] },
        ])

        const capabilities = await roleTableStore().capabilities(
            {
                id: 'u1',
                role: 'viewer',
                credential: {
                    role: 'viewer',
                    scope: { type: 'platform' },
                    permissions: ['project:read'],
                },
            },
            { kind: 'platform' }
        )

        expect(capabilities.permissions).toEqual(['project:read'])
        expect(capabilities.sources).toContain('credential ceiling')
    })

    it('refuses a project-scoped key outside its project, even at the platform', async () => {
        installRoleSnapshot(
            12,
            [
                {
                    name: 'release-manager',
                    permissions: ['service:deploy'],
                    scope: 'project',
                    resourceId: 'p-1',
                },
            ],
            [
                {
                    id: 'g-1',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'release-manager',
                    scope: { kind: 'project', id: 'p-1' },
                    effect: 'allow',
                },
            ]
        )
        const credential = {
            role: 'release-manager',
            scope: { type: 'project' as const, projectId: 'p-1' },
            permissions: ['service:deploy' as const],
        }

        const outside = await roleTableStore().capabilities(
            { id: 'u1', role: 'release-manager', credential },
            { kind: 'platform' }
        )
        const other = await roleTableStore().capabilities(
            { id: 'u1', role: 'release-manager', credential },
            { kind: 'project', id: 'p-2' }
        )
        const inside = await roleTableStore().capabilities(
            { id: 'u1', role: 'release-manager', credential },
            { kind: 'project', id: 'p-1' }
        )

        expect(outside.permissions).toEqual([])
        expect(other.permissions).toEqual([])
        expect(inside.permissions).toEqual(['service:deploy'])
    })

    it('keeps only reads while the organisation MFA policy is unsatisfied (AUTH-064)', async () => {
        installRoleSnapshot(13, [
            {
                name: 'operator',
                permissions: ['project:read', 'service:deploy'],
            },
        ])
        installMfaPolicy({
            enabled: true,
            factor: 'passkey',
            roles: ['operator'],
            projects: [],
        })

        const outstanding = await roleTableStore().capabilities(
            { id: 'u1', role: 'operator', mfa: { totp: true, passkey: false } },
            { kind: 'platform' }
        )
        const satisfied = await roleTableStore().capabilities(
            { id: 'u1', role: 'operator', mfa: { totp: false, passkey: true } },
            { kind: 'platform' }
        )

        expect(outstanding.permissions).toEqual(['project:read'])
        expect(outstanding.sources).toContain('mfa policy')
        expect(satisfied.permissions).toContain('service:deploy')
    })

    it('applies the key ceiling to a scope source union too (SEC-059)', async () => {
        const sourceStore = {
            capabilities: () =>
                Promise.resolve({
                    permissions: ['service:deploy' as const],
                    sources: ['project membership'],
                }),
        }
        const store = actorCeilingStore(sourceStore)

        const outside = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                credential: {
                    role: 'operator',
                    scope: { type: 'project', projectId: 'p-1' },
                    permissions: ['service:deploy'],
                },
            },
            { kind: 'environment', id: 'e-9' }
        )
        const inside = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                credential: {
                    role: 'operator',
                    scope: { type: 'project', projectId: 'p-1' },
                    permissions: ['service:deploy'],
                },
            },
            { kind: 'project', id: 'p-1' }
        )

        expect(outside.permissions).toEqual([])
        expect(inside.permissions).toEqual(['service:deploy'])
    })
})

/**
 * `SEC-083`: an area may only be flipped to `enforce` by a process whose boot audit proved that every mounted controller
 * declares access. A settings row is data — an operator can type `enforce` before the coverage exists — so the policy
 * clamps it to `shadow` instead of turning an undeclared procedure into a lockout.
 */
describe('per-area enforce is gated on proved coverage', () => {
    afterEach(() => {
        installAuthzSettings({})
        armAuthzEnforce(false)
    })

    it('keeps an area in shadow until the boot audit arms enforce', () => {
        installAuthzSettings({ user: 'enforce' })

        expect(accessPolicy().modeFor?.('user:delete')).toBe('shadow')

        armAuthzEnforce(true)
        expect(accessPolicy().modeFor?.('user:delete')).toBe('enforce')
    })

    it('goes back to shadow when the coverage flag is cleared', () => {
        armAuthzEnforce(true)
        installAuthzSettings({ user: 'enforce' })
        armAuthzEnforce(false)

        expect(accessPolicy().modeFor?.('user:delete')).toBe('shadow')
    })

    it('still clamps an armed area when the kill switch is on', () => {
        const previous = process.env.AUTHZ_MODE
        process.env.AUTHZ_MODE = 'shadow'
        try {
            armAuthzEnforce(true)
            installAuthzSettings({ user: 'enforce' }, 'shadow')

            expect(accessPolicy().modeFor?.('user:delete')).toBe('shadow')
        } finally {
            if (previous === undefined) delete process.env.AUTHZ_MODE
            else process.env.AUTHZ_MODE = previous
        }
    })
})

describe('organisation MFA policy live enforcement', () => {
    afterEach(() => {
        clearRoleSnapshot()
        installMfaPolicy(null)
        installMfaOrganizationPolicies({})
    })

    const platformOperator = () => {
        installRoleSnapshot(14, [
            {
                name: 'operator',
                permissions: ['project:read', 'service:deploy'],
            },
            { name: 'user', permissions: ['project:read', 'service:deploy'] },
        ])
    }

    it('merges the platform floor with an organisation override without weakening it', () => {
        installMfaPolicy({
            enabled: true,
            factor: 'passkey',
            roles: ['operator'],
            projects: [],
        })
        installMfaOrganizationPolicies({
            'org-1': {
                enabled: true,
                factor: 'totp',
                roles: ['owner'],
                projects: ['p-1'],
            },
        })
        expect(effectiveMfaPolicyFor('org-1')).toMatchObject({
            enabled: true,
            factor: 'passkey',
            roles: ['operator', 'owner'],
            // The platform floor covers every project (`[]`), which stays stricter than the org's subset.
            projects: [],
        })
        expect(effectiveMfaPolicyFor('org-2')).toMatchObject({
            enabled: true,
            factor: 'passkey',
            roles: ['operator'],
            projects: [],
        })
        expect(effectiveMfaPolicyFor()).toMatchObject({
            enabled: true,
            factor: 'passkey',
        })
    })

    it('denies mutations for an actor in the organisation lacking the required factor, and allows a satisfying one', async () => {
        platformOperator()
        installMfaOrganizationPolicies({
            'org-1': {
                enabled: true,
                factor: 'passkey',
                roles: ['operator'],
                projects: [],
            },
        })
        const store = roleTableStore()
        const outstanding = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                organizationId: 'org-1',
                mfa: { totp: true, passkey: false },
            },
            { kind: 'platform' }
        )
        const satisfied = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                organizationId: 'org-1',
                mfa: { totp: false, passkey: true },
            },
            { kind: 'platform' }
        )

        const otherOrganization = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                organizationId: 'org-2',
                mfa: { totp: false, passkey: false },
            },
            { kind: 'platform' }
        )

        expect(outstanding.permissions).toEqual(['project:read'])
        expect(outstanding.sources).toContain('mfa policy')
        expect(satisfied.permissions).toEqual([
            'project:read',
            'service:deploy',
        ])
        expect(otherOrganization.permissions).toEqual([
            'project:read',
            'service:deploy',
        ])
    })

    it('cannot let an organisation override weaken the platform floor', async () => {
        platformOperator()
        installMfaPolicy({
            enabled: true,
            factor: 'passkey',
            roles: ['operator'],
            projects: [],
        })
        installMfaOrganizationPolicies({
            'org-1': {
                enabled: true,
                factor: 'totp',
                roles: ['operator'],
                projects: [],
            },
        })
        const store = roleTableStore()
        const totpOnly = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                organizationId: 'org-1',
                mfa: { totp: true, passkey: false },
            },
            { kind: 'platform' }
        )
        const passkey = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                organizationId: 'org-1',
                mfa: { totp: false, passkey: true },
            },
            { kind: 'platform' }
        )

        expect(totpOnly.permissions).toEqual(['project:read'])
        expect(totpOnly.sources).toContain('mfa policy')
        expect(passkey.permissions).toEqual(['project:read', 'service:deploy'])
    })

    it('honours the organisation policy role and project scope, leaving other roles and projects untouched', async () => {
        installMfaOrganizationPolicies({
            'org-1': {
                enabled: true,
                factor: 'totp',
                roles: ['operator'],
                projects: [],
            },
        })
        platformOperator()
        const store = roleTableStore()
        const otherRole = await store.capabilities(
            { id: 'u1', role: 'user', organizationId: 'org-1' },
            { kind: 'platform' }
        )
        expect(otherRole.permissions).toEqual([
            'project:read',
            'service:deploy',
        ])

        clearRoleSnapshot()
        installRoleSnapshot(
            15,
            [
                {
                    name: 'operator',
                    permissions: ['service:deploy'],
                    scope: 'project',
                },
            ],
            [
                {
                    id: 'g-p1',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'operator',
                    scope: { kind: 'project', id: 'p-1' },
                    effect: 'allow',
                },
                {
                    id: 'g-p2',
                    subjectType: 'user',
                    subjectId: 'u1',
                    role: 'operator',
                    scope: { kind: 'project', id: 'p-2' },
                    effect: 'allow',
                },
            ]
        )
        installMfaOrganizationPolicies({
            'org-1': {
                enabled: true,
                factor: 'totp',
                roles: ['operator'],
                projects: ['p-1'],
            },
        })
        const inScope = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                organizationId: 'org-1',
            },
            { kind: 'project', id: 'p-1' }
        )
        const outOfScope = await store.capabilities(
            {
                id: 'u1',
                role: 'operator',
                organizationId: 'org-1',
            },
            { kind: 'project', id: 'p-2' }
        )
        expect(inScope.permissions).toEqual([])
        expect(inScope.sources).toContain('mfa policy')
        expect(outOfScope.permissions).toEqual(['service:deploy'])
    })

    it('still enforces the platform policy when the org row is disabled', async () => {
        platformOperator()
        installMfaPolicy({
            enabled: true,
            factor: 'passkey',
            roles: ['operator'],
            projects: [],
        })
        installMfaOrganizationPolicies({
            'org-1': {
                enabled: false,
                factor: 'either',
                roles: ['operator'],
                projects: [],
            },
        })
        const store = roleTableStore()
        const otherOrg = await store.capabilities(
            { id: 'u1', role: 'operator', organizationId: 'org-2' },
            { kind: 'platform' }
        )
        const disabledOrg = await store.capabilities(
            { id: 'u1', role: 'operator', organizationId: 'org-1' },
            { kind: 'platform' }
        )
        expect(otherOrg.permissions).toEqual(['project:read'])
        expect(otherOrg.sources).toContain('mfa policy')
        expect(disabledOrg.permissions).toEqual(['project:read'])
        expect(disabledOrg.sources).toContain('mfa policy')
    })

    it('falls back to the disabled default when neither layer exists and reads the active tenant from ALS', async () => {
        platformOperator()
        installMfaPolicy(null)
        const store = roleTableStore()
        const otherOrg = await store.capabilities(
            { id: 'u1', role: 'operator', organizationId: 'org-2' },
            { kind: 'platform' }
        )
        expect(otherOrg.permissions).toEqual(['project:read', 'service:deploy'])
        expect(effectiveMfaPolicyFor('org-1')).toMatchObject({
            enabled: false,
            factor: 'either',
            roles: [],
            projects: [],
        })

        installMfaOrganizationPolicies({
            'org-1': {
                enabled: true,
                factor: 'passkey',
                roles: ['operator'],
                projects: [],
            },
        })
        const viaAls = await runWithTenant('org-1', () =>
            store.capabilities(
                { id: 'u1', role: 'operator' },
                { kind: 'platform' }
            )
        )
        expect(viaAls.permissions).toEqual(['project:read'])
        expect(viaAls.sources).toContain('mfa policy')
    })
})
