import { describe, expect, it } from 'vitest'

import {
    actorFromSession,
    allCeiling,
    anonymousActor,
    ceilingRefusal,
    intersectCeilings,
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
})
