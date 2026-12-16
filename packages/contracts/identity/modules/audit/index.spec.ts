import { describe, expect, it } from 'vitest'

import {
    auditContract,
    auditFiltersSchema,
    auditRetentionEnforceContract,
    authAuditEventRowSchema,
} from './index'

describe('identity audit contract', () => {
    it('accepts the shared auth-audit filters and rejects an inverted window', () => {
        const parsed = auditFiltersSchema.parse({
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
            beforeId: 10,
        })
        expect(parsed).toMatchObject({
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
            correlationId: 'corr-1',
        })
        expect(
            auditFiltersSchema.safeParse({
                from: '2026-11-30T00:00:00.000Z',
                to: '2026-11-01T00:00:00.000Z',
            }).success
        ).toBe(false)
    })

    it('carries nullable correlation fields on an audit row', () => {
        const row = authAuditEventRowSchema.parse({
            id: 1,
            action: 'sign-in',
            actorId: null,
            targetId: null,
            result: 'success',
            ip: null,
            userAgent: null,
            detail: {},
            correlationId: null,
            requestId: null,
            traceparent: null,
            createdAt: '2026-12-01T00:00:00.000Z',
        })
        expect(row).toMatchObject({
            correlationId: null,
            requestId: null,
            traceparent: null,
        })
    })

    it('exposes the auth-audit retention enforcement procedure', () => {
        expect(auditContract.retentionEnforce).toBeDefined()
        const meta = (
            auditRetentionEnforceContract as unknown as {
                '~orpc': {
                    meta: { '~openapi': { method: string; path: string } }
                }
            }
        )['~orpc'].meta['~openapi']
        expect(meta).toMatchObject({
            method: 'POST',
            path: '/audit/retention/enforce',
        })
    })
})
