import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    AuditRepository,
    actionGroupOf,
    resourceOf,
    type AuditPage,
    type AuditQuery,
    type AuditRow,
} from './audit.repository'

describe('auth audit action classification', () => {
    it('matches the auth-audit screen verb-family heuristics exactly', () => {
        expect(actionGroupOf('sign-in')).toBe('sign-in')
        expect(actionGroupOf('sign-out')).toBe('sign-in')
        expect(actionGroupOf('sso-sign-in')).toBe('sign-in')
        expect(actionGroupOf('login')).toBe('sign-in')
        expect(actionGroupOf('logout')).toBe('sign-in')
        expect(actionGroupOf('passkey-added')).toBe('sign-in')
        expect(actionGroupOf('auth-failed')).toBe('sign-in')

        expect(actionGroupOf('user-deleted')).toBe('removed')
        expect(actionGroupOf('session-revoked')).toBe('removed')
        expect(actionGroupOf('api-key-revoked')).toBe('removed')

        expect(actionGroupOf('user-created')).toBe('created')
        expect(actionGroupOf('role-created')).toBe('created')
        expect(actionGroupOf('invite-accepted')).toBe('created')
        expect(actionGroupOf('api-key-minted')).toBe('created')

        expect(actionGroupOf('role-change')).toBe('changed')
        expect(actionGroupOf('user-updated')).toBe('changed')
        expect(actionGroupOf('passkey-reset')).toBe('sign-in')

        expect(actionGroupOf('ban')).toBe('other')
        expect(actionGroupOf('role-assigned')).toBe('other')
        expect(actionGroupOf('deployment-created')).toBe('created')
    })

    it('respects the screen ordering for overlapping verbs', () => {
        // sign-in is checked before created/removed/changed.
        expect(actionGroupOf('auth-user-created')).toBe('sign-in')
        expect(actionGroupOf('sign-out-revoke')).toBe('sign-in')
        // removed is checked before created/changed.
        expect(actionGroupOf('user-created-removed')).toBe('removed')
        // created is checked before changed.
        expect(actionGroupOf('role-created-updated')).toBe('created')
    })

    it('matches the auth-audit screen resource-noun heuristics exactly', () => {
        expect(resourceOf('invite-created')).toBe('invitations')
        expect(resourceOf('organization-invitation-revoked')).toBe(
            'invitations'
        )
        expect(resourceOf('role-change')).toBe('roles')
        expect(resourceOf('role-created')).toBe('roles')
        expect(resourceOf('api-key-created')).toBe('keys')
        expect(resourceOf('apikey-rotated')).toBe('keys')
        expect(resourceOf('passkey-added')).toBe('keys')
        expect(resourceOf('session-revoked')).toBe('sessions')
        expect(resourceOf('user-created')).toBe('people')
        expect(resourceOf('account-updated')).toBe('people')
        expect(resourceOf('password-changed')).toBe('people')
        expect(resourceOf('sign-in')).toBe('people')
        expect(resourceOf('ban')).toBe('other')
        expect(resourceOf('auth-failed')).toBe('other')
        expect(resourceOf('deployment-created')).toBe('other')
    })

    it('respects the screen ordering for overlapping nouns', () => {
        expect(resourceOf('role-invitation-created')).toBe('invitations')
        expect(resourceOf('invitation-key-created')).toBe('invitations')
        expect(resourceOf('api-key-session')).toBe('keys')
        expect(resourceOf('user-session-revoked')).toBe('sessions')
    })

    it('normalises action names to lowercase', () => {
        expect(actionGroupOf('ROLE-CHANGE')).toBe('changed')
        expect(resourceOf('API-KEY-REVOKED')).toBe('keys')
    })
})

const row = (id: number, overrides: Partial<AuditRow> = {}): AuditRow => ({
    id,
    action: 'role-change',
    organizationId: null,
    actorId: 'admin-1',
    targetId: 'user-1',
    result: 'success',
    ip: null,
    userAgent: null,
    detail: {},
    correlationId: 'corr-1',
    requestId: 'req-1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    createdAt: new Date('2026-11-03T10:00:00.000Z'),
})

describe('AuditRepository.listAll', () => {
    it('keeps every filter on every cursor page', async () => {
        const repository = new AuditRepository.live()
        const seen: AuditQuery[] = []
        repository.list = (query: AuditQuery) => {
            seen.push(query)
            const page: AuditPage =
                query.beforeId === undefined
                    ? {
                          data: [row(5), row(4)],
                          meta: { limit: 2, hasMore: true },
                      }
                    : { data: [row(3)], meta: { limit: 2, hasMore: false } }
            return Effect.succeed(page)
        }
        const query: AuditQuery = {
            action: 'role-change',
            organizationId: 'org-1',
            actorId: 'admin-1',
            targetId: 'user-1',
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
            from: '2026-11-01T00:00:00.000Z',
            to: '2026-11-30T23:59:59.000Z',
            correlationId: 'corr-1',
            requestId: 'req-1',
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
            limit: 2,
        }

        const rows = await Effect.runPromise(
            repository
                .listAll(query)
                .pipe(
                    Effect.provideService(DatabasePort, { db: null } as never)
                )
        )

        expect(rows.map((entry) => entry.id)).toEqual([5, 4, 3])
        expect(seen).toHaveLength(2)
        expect(seen[0]).toEqual(query)
        expect(seen[1]).toEqual({ ...query, beforeId: 4 })
    })
})
