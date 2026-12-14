import { describe, expect, it } from 'vitest'

import {
    activityActorLabel,
    activityKindLabel,
    activityListInput,
    activityTargetLabel,
    hasActiveActivityFilters,
    isWatched,
    normalizeActivityWindowValue,
    safeActivityHref,
    watchFor,
    watchLabel,
    watchNotVisibleRefusal,
    watchNotVisibleSentence,
    type ActivityFilterState,
} from './models'

const NO_FILTERS: ActivityFilterState = {
    kind: 'all',
    actor: '',
    from: '',
    to: '',
    page: 1,
}

describe('activityKindLabel', () => {
    it('uses the documented word for a known kind', () => {
        expect(activityKindLabel('deployment_started')).toBe(
            'Deployment started'
        )
        expect(activityKindLabel('comment_posted')).toBe('Comment posted')
    })

    it('humanises an unknown stored kind instead of dropping the row', () => {
        expect(activityKindLabel('cache_warmed')).toBe('Cache warmed')
        expect(activityKindLabel('')).toBe('Activity')
    })
})

describe('activityActorLabel', () => {
    it('names the platform for a system row', () => {
        expect(
            activityActorLabel({
                actorKind: 'system',
                actorName: null,
                isOwn: false,
            })
        ).toBe('System')
    })

    it('names the caller "You" for their own row', () => {
        expect(
            activityActorLabel({
                actorKind: 'user',
                actorName: 'Ada',
                isOwn: true,
            })
        ).toBe('You')
    })

    it('uses the resolved name, and "Someone" when none resolved', () => {
        expect(
            activityActorLabel({
                actorKind: 'user',
                actorName: 'Ada Lovelace',
                isOwn: false,
            })
        ).toBe('Ada Lovelace')
        expect(
            activityActorLabel({
                actorKind: 'user',
                actorName: null,
                isOwn: false,
            })
        ).toBe('Someone')
    })

    it('passes a stored target label through and keeps null honest', () => {
        expect(activityTargetLabel({ resourceLabel: 'api' })).toBe('api')
        expect(activityTargetLabel({ resourceLabel: null })).toBeNull()
    })
})

describe('safeActivityHref', () => {
    it('allows internal dashboard paths only', () => {
        expect(safeActivityHref('/services/s1')).toBe('/services/s1')
        expect(safeActivityHref('https://example.test/x')).toBeNull()
        expect(safeActivityHref('//example.test/x')).toBeNull()
        expect(safeActivityHref('services/s1')).toBeNull()
    })
})

describe('normalizeActivityWindowValue', () => {
    it('reads a bare date as its whole day at each edge', () => {
        expect(normalizeActivityWindowValue('2026-01-02', 'from')).toBe(
            '2026-01-02T00:00:00.000Z'
        )
        expect(normalizeActivityWindowValue('2026-01-02', 'to')).toBe(
            '2026-01-02T23:59:59.999Z'
        )
    })

    it('normalises a parseable datetime and leaves empty open', () => {
        expect(
            normalizeActivityWindowValue('2026-01-02T03:04:05Z', 'from')
        ).toBe('2026-01-02T03:04:05.000Z')
        expect(normalizeActivityWindowValue('  ', 'to')).toBeNull()
    })

    it('passes an unparseable value through for the typed refusal', () => {
        expect(normalizeActivityWindowValue('next week', 'from')).toBe(
            'next week'
        )
    })
})

describe('activityListInput', () => {
    it('omits every default and keeps the grammar page', () => {
        expect(activityListInput('p1', NO_FILTERS)).toEqual({
            projectId: 'p1',
            page: 1,
            pageSize: 20,
        })
    })

    it('maps kind, actor and window into the procedure query', () => {
        expect(
            activityListInput('p1', {
                kind: 'deployment_finished',
                actor: '  u7 ',
                from: '2026-01-01',
                to: '2026-01-31',
                page: 3,
            })
        ).toEqual({
            projectId: 'p1',
            kinds: ['deployment_finished'],
            actorId: 'u7',
            from: '2026-01-01T00:00:00.000Z',
            to: '2026-01-31T23:59:59.999Z',
            page: 3,
            pageSize: 20,
        })
    })

    it('clamps a bogus page back to the first', () => {
        expect(activityListInput('p1', { ...NO_FILTERS, page: 0 }).page).toBe(1)
    })
})

describe('hasActiveActivityFilters', () => {
    it('is false for the empty state and true for any narrowing value', () => {
        expect(hasActiveActivityFilters(NO_FILTERS)).toBe(false)
        expect(
            hasActiveActivityFilters({ ...NO_FILTERS, kind: 'service_created' })
        ).toBe(true)
        expect(hasActiveActivityFilters({ ...NO_FILTERS, actor: ' u1 ' })).toBe(
            true
        )
        expect(
            hasActiveActivityFilters({ ...NO_FILTERS, from: '2026-01-01' })
        ).toBe(true)
    })
})

const WATCHES = [
    {
        id: 'w1',
        projectId: 'p1',
        resourceKind: 'project' as const,
        resourceId: 'p1',
        resourceLabel: 'Platform',
        createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
        id: 'w2',
        projectId: 'p1',
        resourceKind: 'service' as const,
        resourceId: 's1',
        resourceLabel: null,
        createdAt: '2026-01-02T00:00:00.000Z',
    },
]

describe('watch-state derivation', () => {
    it('matches on the (resourceKind, resourceId) triple only', () => {
        expect(isWatched(WATCHES, 'project', 'p1')).toBe(true)
        expect(isWatched(WATCHES, 'service', 'p1')).toBe(false)
        expect(isWatched(WATCHES, 'service', 's1')).toBe(true)
        expect(isWatched(WATCHES, 'service', 's2')).toBe(false)
        expect(watchFor(WATCHES, 'service', 's1')?.id).toBe('w2')
    })

    it('falls back to the id when no label resolved', () => {
        expect(watchLabel(WATCHES[0]!)).toBe('Platform')
        expect(watchLabel(WATCHES[1]!)).toBe('s1')
    })
})

describe('watchNotVisibleRefusal', () => {
    const refusal = {
        code: 'WATCH_NOT_VISIBLE',
        data: {
            code: 'watch_not_visible',
            projectId: 'p9',
            resourceKind: 'service',
            resourceId: 's9',
        },
    }

    it('reads the refused triple from the typed payload', () => {
        expect(watchNotVisibleRefusal(refusal)).toEqual({
            projectId: 'p9',
            resourceKind: 'service',
            resourceId: 's9',
        })
    })

    it('reads nothing from other failures or a malformed payload', () => {
        expect(watchNotVisibleRefusal(new Error('boom'))).toBeNull()
        expect(
            watchNotVisibleRefusal({
                code: 'WATCH_NOT_VISIBLE',
                data: { code: 'watch_not_visible', projectId: 'p9' },
            })
        ).toBeNull()
    })

    it('names the object in the refusal sentence', () => {
        expect(watchNotVisibleSentence('The api service')).toBe(
            'The api service is not visible to you, so it cannot be watched. It may have been deleted, or you may not have access to its project.'
        )
    })
})
