import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    accessDecisionLog,
    accessDecisionLogCapacity,
    accessDecisionLogSize,
    actorKindOf,
    clearAccessDecisionLog,
    recordAccessDecision,
    recordDecisionEvent,
    redactActorId,
    redactReason,
    redactScope,
    redactScopeId,
    setDecisionLogSink,
    type AccessDecisionDraft,
} from './decision-log'

import type { DecisionEvent } from '../../authz'

afterEach(() => {
    clearAccessDecisionLog()
    setDecisionLogSink(null)
    vi.restoreAllMocks()
})

const draft = (
    overrides: Partial<AccessDecisionDraft> = {}
): AccessDecisionDraft => ({
    actor: { id: 'user-1', role: 'viewer' },
    permission: 'service:deploy',
    scope: { kind: 'service', id: 'svc-1' },
    allowed: true,
    reason: 'role viewer grants service:deploy',
    mode: 'shadow',
    ...overrides,
})

describe('redactActorId', () => {
    it('is a stable, prefixed, 12-hex-character handle that does not contain the id', () => {
        const handle = redactActorId('user-1')
        expect(handle).toMatch(/^u_[0-9a-f]{12}$/)
        expect(redactActorId('user-1')).toBe(handle)
        expect(redactActorId('user-2')).not.toBe(handle)
        expect(handle).not.toContain('user-1')
    })

    it('prefixes the principal kind, so a system actor is not mistaken for a person', () => {
        expect(redactActorId('sys', 'system')).toMatch(/^y_[0-9a-f]{12}$/)
        expect(redactActorId('anon', 'anonymous')).toMatch(/^n_[0-9a-f]{12}$/)
        expect(redactActorId('svc', 'service')).toMatch(/^s_[0-9a-f]{12}$/)
    })
})

describe('actorKindOf', () => {
    it('reads the two roles that are not people, and treats the rest as a user', () => {
        expect(actorKindOf(null)).toBe('anonymous')
        expect(actorKindOf({ id: 's', role: 'system' })).toBe('system')
        expect(actorKindOf({ id: 'a', role: 'anonymous' })).toBe('anonymous')
        expect(actorKindOf({ id: 'u', role: 'superAdmin' })).toBe('user')
    })
})

describe('redactReason', () => {
    it('scrubs addresses, credentials, long hex and base64 blobs', () => {
        const reason = redactReason(
            'jane@example.com tried Bearer sk-abcdef0123456789 and 0123456789abcdef0123456789abcdef plus ' +
                'YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo='
        )
        expect(reason).not.toContain('jane@example.com')
        expect(reason).toContain('[email]')
        expect(reason).toContain('Bearer [redacted]')
        expect(reason).toContain('[hex]')
        expect(reason).toContain('[token]')
    })

    it('leaves an ordinary reason readable and caps a long one', () => {
        expect(redactReason('role viewer grants service:read')).toBe(
            'role viewer grants service:read'
        )
        const long = redactReason('x '.repeat(400))
        expect(long.length).toBeLessThanOrEqual(240)
        expect(long.endsWith('…')).toBe(true)
    })
})

describe('redactScope', () => {
    it('truncates a UUID id to its first 8 characters', () => {
        expect(redactScopeId('3f2a1b4c-1111-4222-8333-444444444444')).toBe(
            '3f2a1b4c'
        )
        expect(redactScope({ kind: 'service' })).toEqual({ kind: 'service' })
    })

    it('keeps a short slug and hashes anything that looks like an address or a blob', () => {
        expect(redactScopeId('payments-api')).toBe('payments-api')
        expect(redactScopeId('jane@example.com')).toMatch(/^id_[0-9a-f]{12}$/)
        expect(redactScopeId('x'.repeat(80))).toMatch(/^id_[0-9a-f]{12}$/)
    })
})

describe('recordAccessDecision', () => {
    it('derives the resource, action, status and code from the permission and the answer', () => {
        const entry = recordAccessDecision(draft())
        expect(entry).toMatchObject({
            permission: 'service:deploy',
            resource: 'service',
            action: 'deploy',
            decision: 'allow',
            wouldStatus: 200,
            wouldCode: 'OK',
            mode: 'shadow',
            enforced: false,
            undeclared: false,
        })
        expect(entry.at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    })

    it('a shadow-mode denial records the would-be 403 and stays unenforced', () => {
        const entry = recordAccessDecision(
            draft({ allowed: false, reason: 'no grant for service:deploy' })
        )
        expect(entry).toMatchObject({
            decision: 'deny',
            wouldStatus: 403,
            wouldCode: 'FORBIDDEN',
            enforced: false,
        })
    })

    it('an enforce-mode allow is enforced too: the gate ran and let the call through', () => {
        expect(recordAccessDecision(draft({ mode: 'enforce' })).enforced).toBe(
            true
        )
    })

    it('stores a redacted actor and a redacted reason, never the raw pair', () => {
        const entry = recordAccessDecision(
            draft({
                actor: { id: 'user-1', role: 'viewer' },
                reason: 'jane@example.com has no grant',
            })
        )
        expect(entry.actor.id).not.toContain('user-1')
        expect(entry.actor).toMatchObject({ role: 'viewer', kind: 'user' })
        expect(entry.reason).toBe('[email] has no grant')
    })

    it('records an anonymous caller without inventing an actor', () => {
        const entry = recordAccessDecision(draft({ actor: null }))
        expect(entry.actor).toMatchObject({
            role: 'anonymous',
            kind: 'anonymous',
        })
        expect(entry.actor.id).toMatch(/^n_[0-9a-f]{12}$/)
    })

    it('carries an optional correlation id', () => {
        expect(
            recordAccessDecision(draft({ correlationId: 'req-1' }))
                .correlationId
        ).toBe('req-1')
    })

    it('falls back to now for an invalid Date instead of throwing', () => {
        expect(() =>
            recordAccessDecision(draft({ at: new Date(Number.NaN) }))
        ).not.toThrow()
    })
})

describe('the bounded buffer', () => {
    it('never grows past its capacity and keeps the newest entries', () => {
        clearAccessDecisionLog(3)
        expect(accessDecisionLogCapacity()).toBe(3)
        for (const reason of ['d1', 'd2', 'd3', 'd4', 'd5']) {
            recordAccessDecision(draft({ reason }))
        }
        expect(accessDecisionLogSize()).toBe(3)
        expect(accessDecisionLog().map((entry) => entry.reason)).toEqual([
            'd3',
            'd4',
            'd5',
        ])
    })

    it('limit keeps the newest end of the timeline, oldest first', () => {
        for (const reason of ['a', 'b', 'c']) {
            recordAccessDecision(draft({ reason }))
        }
        expect(accessDecisionLog(2).map((entry) => entry.reason)).toEqual([
            'b',
            'c',
        ])
        expect(accessDecisionLog(0)).toEqual([])
        expect(accessDecisionLog(-1)).toEqual([])
        expect(accessDecisionLog(99)).toHaveLength(3)
    })

    it('clear empties the buffer and restores or replaces the bound', () => {
        clearAccessDecisionLog(2)
        recordAccessDecision(draft())
        clearAccessDecisionLog()
        expect(accessDecisionLogSize()).toBe(0)
        expect(accessDecisionLogCapacity()).toBe(500)
        clearAccessDecisionLog(Number.NaN)
        expect(accessDecisionLogCapacity()).toBe(500)
    })
})

describe('the decision sink', () => {
    it('receives the same redacted entry that is buffered', () => {
        const seen: string[] = []
        setDecisionLogSink((entry) => seen.push(entry.actor.id))
        const entry = recordAccessDecision(draft())
        expect(seen).toEqual([entry.actor.id])
    })

    it('a throwing sink can never break the request or lose the entry', () => {
        setDecisionLogSink(() => {
            throw new Error('disk full')
        })
        expect(() => recordAccessDecision(draft())).not.toThrow()
        expect(accessDecisionLogSize()).toBe(1)
    })

    it('detaches with null', () => {
        const sink = vi.fn()
        setDecisionLogSink(sink)
        setDecisionLogSink(null)
        recordAccessDecision(draft())
        expect(sink).not.toHaveBeenCalled()
    })
})

describe('recordDecisionEvent', () => {
    const event = (mode: DecisionEvent['mode']): DecisionEvent => ({
        decision: {
            allowed: false,
            reason: 'no grant',
            permission: 'project:delete',
            scope: { kind: 'project', id: 'p1' },
        },
        actor: { id: 'user-1', role: 'viewer' },
        mode,
        enforced: mode === 'enforce',
        undeclared: false,
    })

    it('records a shadow would-deny as 403, unenforced', () => {
        const entry = recordDecisionEvent(event('shadow'))
        expect(entry).toMatchObject({
            decision: 'deny',
            wouldStatus: 403,
            enforced: false,
            resource: 'project',
            action: 'delete',
        })
    })

    it('records an enforce denial as enforced', () => {
        expect(recordDecisionEvent(event('enforce'))?.enforced).toBe(true)
    })

    it('off decides nothing, so it records nothing', () => {
        expect(recordDecisionEvent(event('off'))).toBeNull()
        expect(accessDecisionLogSize()).toBe(0)
    })

    it('forwards a correlation id', () => {
        expect(
            recordDecisionEvent(event('shadow'), 'req-9')?.correlationId
        ).toBe('req-9')
    })
})
