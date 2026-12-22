import { describe, expect, it } from 'vitest'

import {
    auditContract,
    auditFiltersSchema,
    auditOrgFeedContract,
    auditOrgFeedQuerySchema,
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
            organizationId: null,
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
            organizationId: null,
            correlationId: null,
            requestId: null,
            traceparent: null,
        })
    })

    it('parses the org feed query with cursor defaults and bounds', () => {
        const parsed = auditOrgFeedQuerySchema.parse({
            organizationId: ' org-1 ',
            afterId: '42',
            actionPrefix: 'access-',
            outcome: 'refused',
            from: '2026-11-01T00:00:00.000Z',
            to: '2026-11-30T23:59:59.000Z',
        })
        expect(parsed).toMatchObject({
            organizationId: 'org-1',
            afterId: 42,
            limit: 100,
            actionPrefix: 'access-',
            outcome: 'refused',
        })
        expect(auditOrgFeedQuerySchema.parse({}).limit).toBe(100)
        expect(auditOrgFeedQuerySchema.safeParse({ afterId: -1 }).success).toBe(
            false
        )
        expect(auditOrgFeedQuerySchema.safeParse({ limit: 501 }).success).toBe(
            false
        )
        expect(
            auditOrgFeedQuerySchema.safeParse({ organizationId: '../other' })
                .success
        ).toBe(false)
        expect(
            auditOrgFeedQuerySchema.safeParse({
                from: '2026-11-30T00:00:00.000Z',
                to: '2026-11-01T00:00:00.000Z',
            }).success
        ).toBe(false)
    })

    it('exposes the GET /audit/org-feed contract in the audit router', () => {
        expect(auditContract.orgFeed).toBeDefined()
        const meta = (
            auditOrgFeedContract as unknown as {
                '~orpc': {
                    meta: { '~openapi': { method: string; path: string } }
                }
            }
        )['~orpc'].meta['~openapi']
        expect(meta).toMatchObject({
            method: 'GET',
            path: '/audit/org-feed',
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
