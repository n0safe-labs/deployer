import { describe, expect, it } from 'vitest'

import {
    favouriteFor,
    isFavourite,
    serialiseFilters,
    staleReason,
    type SavedView,
} from './models'

import {
    savedViewAllowedFilterKeys,
    savedViewScopes,
    savedViewScreens,
} from '@deployer/bff-contracts/modules/saved-views'

describe('serialiseFilters', () => {
    it('keeps precisely the allowed keys, verbatim', () => {
        expect(
            serialiseFilters(['q', 'status', 'group', 'sort'], {
                q: 'pay',
                status: 'paused',
                group: true,
                sort: 'name:asc',
                offset: 40,
                run: 'r1',
            })
        ).toEqual({ q: 'pay', status: 'paused', group: true, sort: 'name:asc' })
    })

    it('drops values the filter map cannot hold', () => {
        expect(
            serialiseFilters(['q', 'sort'], {
                q: 'pay',
                sort: { id: 'name', direction: 'asc' },
            })
        ).toEqual({ q: 'pay' })
    })
})

describe('staleReason', () => {
    it('names the stale keys as stored', () => {
        expect(staleReason({ staleKeys: ['under', 'sort'] })).toBe(
            'No longer understood: under, sort'
        )
    })
})

describe('newly wired screens and organization scope', () => {
    it('lists organization scope and the list-screen filter keys', () => {
        expect(savedViewScopes).toContain('organization')
        for (const screen of [
            'databases',
            'storage',
            'builds',
            'previews',
            'requests',
            'schedules',
            'inbox',
        ] as const) {
            expect(savedViewScreens).toContain(screen)
            expect(savedViewAllowedFilterKeys[screen]).toBeDefined()
        }
        expect(
            serialiseFilters(savedViewAllowedFilterKeys.databases, {
                q: 'pg',
                engine: 'postgres',
                status: 'running',
                project: 'p1',
                sort: 'name:asc',
                offset: 40,
                create: true,
            })
        ).toEqual({
            q: 'pg',
            engine: 'postgres',
            status: 'running',
            project: 'p1',
            sort: 'name:asc',
        })
        expect(
            serialiseFilters(savedViewAllowedFilterKeys.inbox, {
                q: 'db',
                state: 'open',
                kind: 'approval',
                source: 'approvals',
                severity: 'blocking',
                owner: 'me',
                approval: 'a1',
                offset: 20,
                limit: 50,
            })
        ).toEqual({
            q: 'db',
            state: 'open',
            kind: 'approval',
            source: 'approvals',
            severity: 'blocking',
            owner: 'me',
            approval: 'a1',
        })
    })

    it('round-trips the access audit screen filters', () => {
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
        expect(
            serialiseFilters(savedViewAllowedFilterKeys.accessAudit, {
                action: 'role-change',
                actorId: 'u1',
                targetId: 'u2',
                group: 'changed',
                resource: 'roles',
                outcome: 'refused',
                range: 'custom',
                from: '2026-11-01',
                to: '2026-11-02',
                extra: 'not-stored',
            })
        ).toEqual({
            action: 'role-change',
            actorId: 'u1',
            targetId: 'u2',
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
            range: 'custom',
            from: '2026-11-01',
            to: '2026-11-02',
        })
    })

    it('models an organization view with organizationId and no projectId', () => {
        const view: Pick<SavedView, 'scope' | 'projectId' | 'organizationId'> =
            {
                scope: 'organization',
                projectId: null,
                organizationId: 'org-1',
            }
        expect(staleReason({ staleKeys: [] })).toBe(
            'Some saved filters are no longer understood'
        )
        expect(view.organizationId).toBe('org-1')
    })
})

describe('favourite lookup', () => {
    const favourites = [
        {
            id: 'f1',
            kind: 'service',
            resourceId: 's1',
            name: 'api',
            path: '/services/s1',
            createdAt: '2026-01-01T00:00:00.000Z',
        },
    ]

    it('keys on kind + resourceId, not on the favourite id alone', () => {
        expect(isFavourite(favourites, 'service', 's1')).toBe(true)
        expect(isFavourite(favourites, 'release', 's1')).toBe(false)
        expect(favouriteFor(favourites, 'service', 's1')?.id).toBe('f1')
        expect(favouriteFor(favourites, 'service', 's9')).toBeUndefined()
    })
})
