import { describe, expect, it } from 'vitest'

import { savedViewAllowedFilterKeys, savedViewScreens } from '../saved-views'

import {
    accessAuditEntrySchema,
    accessAuditFiltersSchema,
    accessRolePatchSchema,
} from './access'

/**
 * A PATCH body must carry exactly what the caller sent.
 *
 * Zod applies a `.default()` to an absent field, so deriving the patch schema
 * from the create body with `.partial()` would inject `rank: 0`,
 * `scope: 'global'` and `description: null` into a label-only edit — silently
 * demoting a role or un-scoping it. This is the regression test for that.
 */
describe('accessRolePatchSchema', () => {
    it('parses a label-only edit without injecting defaults', () => {
        const parsed = accessRolePatchSchema.parse({ label: 'Ops' })
        expect(parsed).toEqual({ label: 'Ops' })
        expect('rank' in parsed).toBe(false)
        expect('scope' in parsed).toBe(false)
        expect('description' in parsed).toBe(false)
        expect('resourceId' in parsed).toBe(false)
    })

    it('keeps an explicit zero rank and null resource', () => {
        expect(
            accessRolePatchSchema.parse({ rank: 0, resourceId: null })
        ).toEqual({ rank: 0, resourceId: null })
    })

    it('strips a name instead of forwarding it', () => {
        expect(
            accessRolePatchSchema.parse({ name: 'renamed', label: 'Ops' })
        ).toEqual({ label: 'Ops' })
    })
})

describe('access audit contract', () => {
    it('accepts every auth-audit filter and rejects an inverted window', () => {
        const filters = {
            action: 'role-change',
            actorId: 'admin-1',
            targetId: 'user-1',
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
            from: '2026-11-01T00:00:00.000Z',
            to: '2026-11-30T23:59:59.000Z',
            correlationId: ' corr-1 ',
            requestId: 'req-1',
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        }
        expect(accessAuditFiltersSchema.parse(filters)).toMatchObject({
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
            correlationId: 'corr-1',
        })
        expect(
            accessAuditFiltersSchema.safeParse({
                from: '2026-11-30T00:00:00.000Z',
                to: '2026-11-01T00:00:00.000Z',
            }).success
        ).toBe(false)
    })

    it('carries nullable correlation fields on an audit entry', () => {
        const entry = accessAuditEntrySchema.parse({
            id: 1,
            action: 'sign-in',
            sentence: 'signed in',
            actor: { kind: 'none', id: null, label: 'Unknown' },
            targetId: null,
            result: 'success',
            ip: null,
            userAgent: null,
            detail: [],
            correlationId: 'corr-1',
            requestId: null,
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
            createdAt: '2026-12-01T00:00:00.000Z',
        })
        expect(entry).toMatchObject({
            correlationId: 'corr-1',
            requestId: null,
        })
    })

    it('registers the auth-audit screen for saved views', () => {
        expect(savedViewScreens).toContain('accessAudit')
        expect(savedViewAllowedFilterKeys.accessAudit).toEqual([
            'action',
            'actorId',
            'targetId',
            'group',
            'resource',
            'outcome',
            'range',
            'from',
            'to',
        ])
    })
})
