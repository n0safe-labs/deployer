import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Actor, Scope } from '@deployer/auth/authz'
import type { PermissionStore } from '@deployer/auth/permissions'

import {
    accessPolicy,
    actorCeilingStore,
    armAuthzEnforce,
    installAuthzSettings,
    installMfaPolicy,
    roleTableStore,
} from './access-policy'
import { clearRoleSnapshot, installRoleSnapshot } from '../role-catalog/role-catalog'

const readCapabilities = (
    store: PermissionStore,
    actor: Actor,
    scope: Scope
) => Effect.runPromise(store.capabilities(actor, scope))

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
    })

    it('answers a platform role from the shipped table before any snapshot exists', async () => {
        const store = roleTableStore()

        const admin = await readCapabilities(store, actor('superAdmin'), {
            kind: 'platform',
        })
        const viewer = await readCapabilities(store, actor('viewer'), {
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

        const capabilities = await readCapabilities(roleTableStore(),
            actor('support'),
            { kind: 'platform' }
        )

        expect(capabilities.permissions).toEqual(['audit:read', 'user:list'])
    })

    it("grants nothing for a project scope: membership is the project service's fact, not a platform role's", async () => {
        const store = roleTableStore()

        // Even the highest platform role gets no project capability from here. A project-scoped declaration under
        // `enforce` is therefore a denial — fail-closed, and the reason those routes stay with their owning service.
        const superAdmin = await readCapabilities(store, actor('superAdmin'), {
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

        const capability = await readCapabilities(roleTableStore(), actor('user'), {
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

        const capability = await readCapabilities(roleTableStore(), actor('user'), {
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

        const capability = await readCapabilities(roleTableStore(), actor('user'), {
            kind: 'project',
            id: 'p-1',
        })

        expect(capability.permissions).not.toContain('service:deploy')
    })

    it('grants nothing to a role the catalogue does not list', async () => {
        installRoleSnapshot(9, [
            { name: 'support', permissions: ['audit:read'] },
        ])

        const capabilities = await readCapabilities(roleTableStore(),
            actor('deleted-role'),
            { kind: 'platform' }
        )

        expect(capabilities.permissions).toEqual([])
    })

    it('carries the snapshot and its epoch, so the refresher reads the policy through the port (AUTHZ-019)', async () => {
        const readSnapshot = roleTableStore().snapshot
        expect(readSnapshot).toBeDefined()
        if (readSnapshot === undefined) throw new Error('no snapshot source')

        const before = await Effect.runPromise(readSnapshot())
        expect(before.epoch).toBe(0)
        expect(before.roles.some((role) => role.name === 'superAdmin')).toBe(
            true
        )

        installRoleSnapshot(11, [
            { name: 'support', permissions: ['audit:read'] },
        ])
        const after = await Effect.runPromise(readSnapshot())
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

        const capabilities = await readCapabilities(roleTableStore(),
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

        const outside = await readCapabilities(roleTableStore(),
            { id: 'u1', role: 'release-manager', credential },
            { kind: 'platform' }
        )
        const other = await readCapabilities(roleTableStore(),
            { id: 'u1', role: 'release-manager', credential },
            { kind: 'project', id: 'p-2' }
        )
        const inside = await readCapabilities(roleTableStore(),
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

        const outstanding = await readCapabilities(roleTableStore(),
            { id: 'u1', role: 'operator', mfa: { totp: true, passkey: false } },
            { kind: 'platform' }
        )
        const satisfied = await readCapabilities(roleTableStore(),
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
                Effect.succeed({
                    permissions: ['service:deploy' as const],
                    sources: ['project membership'],
                }),
        }
        const store = actorCeilingStore(sourceStore)

        const outside = await readCapabilities(store,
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
        const inside = await readCapabilities(store,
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
describe('authz init log is once per process', () => {
    const AUTHZ_INIT_LOG_KEY = Symbol.for(
        'deployer.authz.access-policy.init-log'
    )

    beforeEach(() => {
        delete (globalThis as Record<symbol, unknown>)[AUTHZ_INIT_LOG_KEY]
    })

    afterEach(() => {
        delete (globalThis as Record<symbol, unknown>)[AUTHZ_INIT_LOG_KEY]
        vi.restoreAllMocks()
        const previous = process.env.AUTHZ_MODE
        if (previous === undefined) delete process.env.AUTHZ_MODE
        else process.env.AUTHZ_MODE = previous
    })

    it('logs the resolved mode only once across repeated policy reads', () => {
        const debug = vi
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined)
        const previous = process.env.AUTHZ_MODE
        process.env.AUTHZ_MODE = 'shadow'
        try {
            const first = accessPolicy()
            const second = accessPolicy()
            expect(first.mode).toBe(second.mode)
            expect(debug).toHaveBeenCalledTimes(1)
            expect(String(debug.mock.calls[0]?.[0])).toContain('[authz] mode')
        } finally {
            if (previous === undefined) delete process.env.AUTHZ_MODE
            else process.env.AUTHZ_MODE = previous
        }
    })

    it('warns about an invalid mode only once per process', () => {
        const warn = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined)
        const previous = process.env.AUTHZ_MODE
        process.env.AUTHZ_MODE = 'bogus'
        try {
            accessPolicy()
            accessPolicy()
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0]?.[0])).toContain('[authz]')
        } finally {
            if (previous === undefined) delete process.env.AUTHZ_MODE
            else process.env.AUTHZ_MODE = previous
        }
    })
})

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
