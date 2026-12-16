import { describe, expect, it } from 'vitest'

import {
    clampRecentLimit,
    normalizeResourceShortcut,
    normalizeSavedViewName,
    recentIdsBeyondKeep,
    savedViewNameCollision,
    savedViewUpsertKey,
    staleFor,
    type SavedViewRecord,
} from './saved-views.model'

/**
 * The pure saved-view rules. The allowed filter keys asserted here are the
 * dashboard URL parameters themselves (services page `LIST`, releases page
 * `LIST`, incidents page `LIST`): a key the screen does not read must report
 * stale, a key it reads must not.
 */

describe('staleFor', () => {
    it('is clean when every key is one the services screen reads', () => {
        expect(
            staleFor('services', {
                q: 'api',
                under: 'group-1',
                kind: 'web',
                status: 'active',
                group: true,
                sort: 'name',
            })
        ).toEqual({ stale: false, staleKeys: [] })
    })

    it('lists an unknown key and stays stale, without dropping it', () => {
        expect(staleFor('services', { q: 'api', bogus: 'x' })).toEqual({
            stale: true,
            staleKeys: ['bogus'],
        })
    })

    it('treats the releases deep-link param as not a filter', () => {
        expect(staleFor('releases', { run: 'release-1' })).toEqual({
            stale: true,
            staleKeys: ['run'],
        })
        expect(
            staleFor('releases', {
                q: '',
                status: 'failed',
                env: 'prod',
                service: 'svc-1',
                sort: 'createdAt.desc',
            })
        ).toEqual({ stale: false, staleKeys: [] })
    })

    it('accepts the incidents screen keys and rejects pagination', () => {
        expect(
            staleFor('incidents', {
                state: 'open',
                severity: 'blocking',
                service: 'svc-1',
                window: '7d',
            })
        ).toEqual({ stale: false, staleKeys: [] })
        expect(staleFor('incidents', { offset: 40 })).toEqual({
            stale: true,
            staleKeys: ['offset'],
        })
    })

    it('accepts the logs screen keys and rejects keys from other screens', () => {
        expect(
            staleFor('logs', {
                project: 'proj-1',
                service: 'svc-1',
                environment: 'production',
                deployment: 'dep-1',
                level: 'error',
                stream: 'stderr',
                q: 'level:error timeout',
                range: '1h',
            })
        ).toEqual({ stale: false, staleKeys: [] })
        expect(staleFor('logs', { project: 'proj-1', under: 'grp-1' })).toEqual(
            {
                stale: true,
                staleKeys: ['under'],
            }
        )
        expect(staleFor('logs', { offset: 300 })).toEqual({
            stale: true,
            staleKeys: ['offset'],
        })
    })

    it('accepts the audit screen keys and rejects keys from other screens', () => {
        expect(
            staleFor('audit', {
                q: 'deploy',
                action: 'service.create',
                actor: 'user-1',
                resource: 'service',
                project: 'proj-1',
                service: 'svc-1',
                from: '2026-12-01',
                to: '2026-12-09',
            })
        ).toEqual({ stale: false, staleKeys: [] })
        expect(
            staleFor('audit', { q: 'deploy', range: '1h', sort: 'name' })
        ).toEqual({
            stale: true,
            staleKeys: ['range', 'sort'],
        })
    })

    it('is stale for a screen outside the registry, listing every key', () => {
        expect(staleFor('deployments', { q: 'api', status: 'failed' })).toEqual(
            {
                stale: true,
                staleKeys: ['q', 'status'],
            }
        )
        expect(staleFor('deployments', {})).toEqual({
            stale: true,
            staleKeys: [],
        })
    })
})

const record = (overrides: Partial<SavedViewRecord> = {}): SavedViewRecord => ({
    id: '11111111-1111-4111-8111-111111111111',
    ownerId: 'user-1',
    projectId: null,
    organizationId: null,
    scope: 'user',
    screen: 'services',
    name: 'Mine',
    filters: {},
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
})

describe('savedViewUpsertKey', () => {
    it('keys a user view by owner, screen and name', () => {
        const a = savedViewUpsertKey(record())
        const same = savedViewUpsertKey(record({ filters: { q: 'x' } }))
        const otherOwner = savedViewUpsertKey(record({ ownerId: 'user-2' }))
        const otherScreen = savedViewUpsertKey(record({ screen: 'releases' }))
        expect(same).toBe(a)
        expect(otherOwner).not.toBe(a)
        expect(otherScreen).not.toBe(a)
    })

    it('keys an organization view by organization, not by who saved it', () => {
        const mine = savedViewUpsertKey(
            record({
                scope: 'organization',
                organizationId: 'org-1',
                ownerId: 'user-1',
            })
        )
        const theirs = savedViewUpsertKey(
            record({
                scope: 'organization',
                organizationId: 'org-1',
                ownerId: 'user-2',
            })
        )
        const otherOrg = savedViewUpsertKey(
            record({
                scope: 'organization',
                organizationId: 'org-2',
                ownerId: 'user-1',
            })
        )
        expect(theirs).toBe(mine)
        expect(otherOrg).not.toBe(mine)
    })

    it('accepts the new list screens and rejects unknown keys', () => {
        expect(
            staleFor('databases', {
                q: 'pg',
                engine: 'postgres',
                status: 'running',
                project: 'proj-1',
                sort: 'name:asc',
            })
        ).toEqual({ stale: false, staleKeys: [] })
        expect(staleFor('requests', { route: '/api', offset: 20 })).toEqual({
            stale: true,
            staleKeys: ['offset', 'route'],
        })
        expect(
            staleFor('inbox', {
                q: 'db',
                state: 'open',
                kind: 'approval',
                source: 'approvals',
                severity: 'blocking',
                owner: 'me',
                approval: 'approval-1',
            })
        ).toEqual({ stale: false, staleKeys: [] })
    })

    it('keys a project view by project, not by who saved it', () => {
        const mine = savedViewUpsertKey(
            record({
                scope: 'project',
                projectId: 'project-1',
                ownerId: 'user-1',
            })
        )
        const theirs = savedViewUpsertKey(
            record({
                scope: 'project',
                projectId: 'project-1',
                ownerId: 'user-2',
            })
        )
        const otherProject = savedViewUpsertKey(
            record({
                scope: 'project',
                projectId: 'project-2',
                ownerId: 'user-1',
            })
        )
        expect(theirs).toBe(mine)
        expect(otherProject).not.toBe(mine)
    })
})

describe('savedViewNameCollision', () => {
    const mine = record({ id: 'row-1', name: 'Alpha' })
    const sibling = record({ id: 'row-2', name: 'Beta' })

    it('finds the other row a rename would land on', () => {
        expect(
            savedViewNameCollision([mine, sibling], {
                ...mine,
                name: 'Beta',
                excludeId: mine.id,
            })?.id
        ).toBe(sibling.id)
    })

    it('does not collide with itself or with a free name', () => {
        expect(
            savedViewNameCollision([mine, sibling], {
                ...mine,
                name: 'Alpha',
                excludeId: mine.id,
            })
        ).toBeNull()
        expect(
            savedViewNameCollision([mine, sibling], {
                ...mine,
                name: 'Gamma',
                excludeId: mine.id,
            })
        ).toBeNull()
    })

    it('does not collide across screens or scope owners', () => {
        expect(
            savedViewNameCollision([sibling], {
                ...mine,
                screen: 'releases',
                name: 'Beta',
                excludeId: mine.id,
            })
        ).toBeNull()
        expect(
            savedViewNameCollision([sibling], {
                ...mine,
                ownerId: 'user-2',
                name: 'Beta',
                excludeId: mine.id,
            })
        ).toBeNull()
    })
})

describe('normalizeSavedViewName', () => {
    it('trims and accepts a normal name', () => {
        expect(normalizeSavedViewName('  Mine  ')).toBe('Mine')
    })

    it('refuses empty and over-long names', () => {
        expect(normalizeSavedViewName('   ')).toBeNull()
        expect(normalizeSavedViewName('x'.repeat(121))).toBeNull()
        expect(normalizeSavedViewName('x'.repeat(120))).toBe('x'.repeat(120))
    })
})

describe('clampRecentLimit', () => {
    it('defaults to 10 and caps at 50', () => {
        expect(clampRecentLimit(undefined)).toBe(10)
        expect(clampRecentLimit(0)).toBe(10)
        expect(clampRecentLimit(-3)).toBe(10)
        expect(clampRecentLimit(Number.NaN)).toBe(10)
        expect(clampRecentLimit(25)).toBe(25)
        expect(clampRecentLimit(999)).toBe(50)
    })
})

describe('recentIdsBeyondKeep', () => {
    const rows = Array.from({ length: 55 }, (_, index) => ({
        id: `row-${String(index)}`,
    }))

    it('keeps the newest 50 and names the rest for deletion', () => {
        expect(recentIdsBeyondKeep(rows)).toEqual([
            'row-50',
            'row-51',
            'row-52',
            'row-53',
            'row-54',
        ])
    })

    it('deletes nothing at or under the bound', () => {
        expect(recentIdsBeyondKeep(rows.slice(0, 50))).toEqual([])
        expect(recentIdsBeyondKeep([])).toEqual([])
    })
})

describe('normalizeResourceShortcut', () => {
    it('trims every field of a valid write', () => {
        expect(
            normalizeResourceShortcut({
                kind: ' service ',
                resourceId: ' svc-1 ',
                name: ' API ',
                path: ' /services/svc-1 ',
            })
        ).toEqual({
            ok: true,
            value: {
                kind: 'service',
                resourceId: 'svc-1',
                name: 'API',
                path: '/services/svc-1',
            },
        })
    })

    it('refuses empty or over-long fields with a reason', () => {
        expect(
            normalizeResourceShortcut({
                kind: '',
                resourceId: 'svc-1',
                name: 'API',
                path: '/services/svc-1',
            })
        ).toMatchObject({ ok: false })
        expect(
            normalizeResourceShortcut({
                kind: 'service',
                resourceId: 'svc-1',
                name: 'API',
                path: 'x'.repeat(501),
            })
        ).toMatchObject({ ok: false })
    })
})
