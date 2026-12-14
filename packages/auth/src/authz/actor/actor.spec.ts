import { describe, expect, it } from 'vitest'

import {
    actorFromSession,
    allCeiling,
    anonymousActor,
    ceilingRefusal,
    credentialScopeCovers,
    effectiveCredentialPermissions,
    intersectCeilings,
    mfaPolicyApplies,
    mfaPolicyRefusal,
    mfaSatisfies,
    setupClaimActor,
    systemActor,
    webhookActor,
    withCeiling,
    type Ceiling,
} from './actor'

const scope = { kind: 'project', id: 'p-1' } as const
const permission = 'service:deploy' as const

describe('AuthenticatedActor', () => {
    it('a session is assignable to the gate actor and starts with no ceiling', () => {
        const actor = actorFromSession({
            userId: 'u-1',
            role: 'viewer',
            sessionId: 's-1',
        })
        const gateActor: { id: string; role: string } = actor

        expect(gateActor).toMatchObject({ id: 'u-1', role: 'viewer' })
        expect(actor.ceiling).toEqual(allCeiling())
        expect(actor.assurance).toEqual({ aal: 1 })
        expect(actor.sessionId).toBe('s-1')
    })

    it('gives every non-user principal an AAL0 credential and no session', () => {
        expect(anonymousActor()).toMatchObject({
            principal: 'anonymous',
            credential: 'none',
            assurance: { aal: 0 },
        })
        expect(systemActor('scheduler')).toMatchObject({
            id: 'system:scheduler',
            principal: 'system',
        })
        expect(webhookActor('hook-1')).toMatchObject({
            principal: 'webhook',
            credential: 'webhook_signature',
            credentialId: 'hook-1',
        })
        expect(setupClaimActor()).toMatchObject({
            principal: 'setup_claim',
            credential: 'setup_claim',
        })
    })

    it('narrows ceilings by intersection, never by union', () => {
        const first: Ceiling = {
            kind: 'scoped',
            permissions: ['service:read', 'service:deploy'],
            scopes: [scope, { kind: 'platform' }],
            maxRisk: 'write',
            expiresAt: new Date('2026-12-01T00:00:00.000Z'),
        }
        const second: Ceiling = {
            kind: 'scoped',
            permissions: ['service:deploy'],
            scopes: [scope],
            maxRisk: 'read',
            readOnly: true,
        }

        expect(intersectCeilings(first, second)).toEqual({
            kind: 'scoped',
            permissions: ['service:deploy'],
            scopes: [scope],
            maxRisk: 'read',
            readOnly: true,
            expiresAt: new Date('2026-12-01T00:00:00.000Z'),
        })
        expect(intersectCeilings(allCeiling(), second)).toEqual(second)
        expect(intersectCeilings(first, allCeiling())).toEqual(first)
    })

    it('applies a ceiling to an existing actor without dropping the credential facts', () => {
        const actor = withCeiling(
            actorFromSession({
                userId: 'u-1',
                role: 'admin',
                sessionId: 's-1',
            }),
            { kind: 'scoped', readOnly: true }
        )

        expect(actor.principal).toBe('user')
        expect(actor.ceiling).toEqual({ kind: 'scoped', readOnly: true })
    })
})

describe('ceilingRefusal', () => {
    const check = (
        ceiling: Ceiling,
        overrides: Partial<Parameters<typeof ceilingRefusal>[0]> = {}
    ) =>
        ceilingRefusal({
            ceiling,
            permission,
            risk: 'write',
            scope,
            now: new Date('2026-11-16T00:00:00.000Z'),
            ...overrides,
        })

    it('allows an unrestricted ceiling', () => {
        expect(check(allCeiling())).toBeNull()
    })

    it('refuses an expired credential', () => {
        expect(
            check({
                kind: 'scoped',
                expiresAt: new Date('2026-11-15T00:00:00.000Z'),
            })
        ).toBe('credential expired')
    })

    it('refuses a mutating action on a read-only credential, but allows a read', () => {
        expect(check({ kind: 'scoped', readOnly: true })).toBe(
            'read-only credential'
        )
        expect(
            check(
                { kind: 'scoped', readOnly: true },
                { risk: 'read', permission: 'service:read' }
            )
        ).toBeNull()
    })

    it('refuses a risk above the cap', () => {
        expect(check({ kind: 'scoped', maxRisk: 'read' })).toContain(
            'risk above'
        )
        expect(check({ kind: 'scoped', maxRisk: 'write' })).toBeNull()
    })

    it('refuses a permission outside the cap', () => {
        expect(check({ kind: 'scoped', permissions: ['service:read'] })).toBe(
            'permission outside the credential ceiling'
        )
    })

    it('matches an id-less scope against every id of its kind, and never a sibling project', () => {
        expect(
            check({ kind: 'scoped', scopes: [{ kind: 'project' }] })
        ).toBeNull()
        expect(
            check({
                kind: 'scoped',
                scopes: [{ kind: 'project', id: 'p-2' }],
            })
        ).toBe('scope outside the credential ceiling')
    })

    it('refuses outside an API key’s scope or recorded permissions (AUTH-056)', () => {
        const credential = {
            role: 'viewer',
            scope: {
                type: 'environment',
                projectId: 'p-1',
                environmentId: 'e-1',
            },
            permissions: ['service:deploy' as const],
        } as const

        expect(
            check(allCeiling(), {
                credential,
                scope: { kind: 'environment', id: 'e-1' },
            })
        ).toBeNull()
        expect(
            check(allCeiling(), {
                credential,
                scope: { kind: 'environment', id: 'e-2' },
            })
        ).toBe('scope outside the credential scope')
        expect(
            check(allCeiling(), {
                credential,
                scope: { kind: 'environment', id: 'e-1' },
                permission: 'service:read',
            })
        ).toBe('permission outside the credential permissions')
    })
})

describe('credential scope and permissions', () => {
    it('covers the platform, its project, or its environment — never a sibling', () => {
        expect(
            credentialScopeCovers({ type: 'platform' }, { kind: 'platform' })
        ).toBe(true)
        expect(
            credentialScopeCovers(
                { type: 'project', projectId: 'p-1' },
                { kind: 'project', id: 'p-1' }
            )
        ).toBe(true)
        expect(
            credentialScopeCovers(
                { type: 'project', projectId: 'p-1' },
                { kind: 'project', id: 'p-2' }
            )
        ).toBe(false)
        expect(
            credentialScopeCovers(
                {
                    type: 'environment',
                    projectId: 'p-1',
                    environmentId: 'e-1',
                },
                { kind: 'environment', id: 'e-1' }
            )
        ).toBe(true)
        expect(
            credentialScopeCovers(
                { type: 'platform' },
                { kind: 'environment', id: 'e-1' }
            )
        ).toBe(true)
    })

    it('intersects the resolved grants with the key’s recorded set', () => {
        const permissions = ['project:read', 'service:deploy'] as const
        expect(
            effectiveCredentialPermissions({
                permissions,
                scope: { kind: 'platform' },
                credential: {
                    role: 'viewer',
                    scope: { type: 'platform' },
                    permissions: ['project:read'],
                },
            })
        ).toEqual(['project:read'])
        expect(
            effectiveCredentialPermissions({
                permissions,
                scope: { kind: 'platform' },
                credential: {
                    role: 'viewer',
                    scope: { type: 'project', projectId: 'p-1' },
                },
            })
        ).toEqual([])
    })
})

describe('organisation MFA policy (AUTH-064)', () => {
    const policy = {
        enabled: true,
        factor: 'passkey',
        roles: ['admin'],
        projects: [],
    } as const

    it('applies only to the named roles unless the list is empty', () => {
        expect(mfaPolicyApplies(policy, { role: 'admin' })).toBe(true)
        expect(mfaPolicyApplies(policy, { role: 'viewer' })).toBe(false)
        expect(
            mfaPolicyApplies({ ...policy, roles: [] }, { role: 'viewer' })
        ).toBe(true)
        expect(
            mfaPolicyApplies(
                { ...policy, projects: ['p-1'] },
                { role: 'admin', projectId: 'p-2' }
            )
        ).toBe(false)
        // Unknown project is treated as inside: a process that cannot name the project must not bypass the policy.
        expect(
            mfaPolicyApplies(
                { ...policy, projects: ['p-1'] },
                { role: 'admin' }
            )
        ).toBe(true)
    })

    it('accepts a passkey for every factor and never accepts TOTP for a passkey', () => {
        expect(mfaSatisfies(policy, { totp: false, passkey: true })).toBe(true)
        expect(mfaSatisfies(policy, { totp: true, passkey: false })).toBe(false)
        expect(
            mfaSatisfies({ factor: 'totp' }, { totp: true, passkey: false })
        ).toBe(true)
        expect(mfaSatisfies(policy, undefined)).toBe(false)
    })

    it('leaves reads open and refuses mutations until the factor exists', () => {
        expect(
            mfaPolicyRefusal({
                policy,
                role: 'admin',
                methods: { totp: false, passkey: false },
                risk: 'read',
            })
        ).toBeNull()
        expect(
            mfaPolicyRefusal({
                policy,
                role: 'admin',
                methods: { totp: true, passkey: false },
                risk: 'write',
            })
        ).toContain('passkey')
        expect(
            mfaPolicyRefusal({
                policy,
                role: 'viewer',
                methods: undefined,
                risk: 'write',
            })
        ).toBeNull()
    })
})
