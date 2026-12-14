import { describe, expect, it } from 'vitest'

import { param } from '@/lib/url-state/search-params/search-params'

import {
    bulkTargets,
    distinctKinds,
    MAX_UNDER_IDS,
    normalizeSort,
    parseSavedViews,
    resolveRedeployEnvironment,
    serviceKey,
    servicesListQuery,
    STATUS_FILTERS,
    upsertView,
    type ServiceEntry,
    type ServiceSort,
} from './model'

function entry(
    patch: Partial<ServiceEntry> & { id: string; name: string }
): ServiceEntry {
    return {
        key: serviceKey('p-web', patch.id),
        description: null,
        projectId: 'p-web',
        projectName: 'Web',
        type: 'application',
        providerId: '',
        active: true,
        port: null,
        updatedAt: '2026-11-01T00:00:00Z',
        latestRelease: null,
        ...patch,
    }
}

const ALL: ServiceEntry[] = [
    entry({ id: 's1', name: 'site' }),
    entry({
        id: 's2',
        name: 'api',
        type: 'worker',
        latestRelease: {
            id: 'r2',
            status: 'failed',
            createdAt: '2026-11-22T10:00:00Z',
        },
    }),
    entry({ id: 's3', name: 'etl', type: 'worker', active: false }),
    entry({
        id: 's4',
        name: 'db',
        type: 'database',
        latestRelease: {
            id: 'r4',
            status: 'building',
            createdAt: '2026-11-24T10:00:00Z',
        },
    }),
]

const NO_FILTER = {
    q: '',
    kind: '',
    status: 'all' as const,
    underIds: null,
    sort: null,
    offset: 0,
    limit: 25,
}

function names(entries: readonly ServiceEntry[]): string[] {
    return entries.map((entry) => entry.name)
}

const ids = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => `s-${String(index)}`)

// ── the server list query ───────────────────────────────────────────────────

describe('servicesListQuery', () => {
    it('sends the default page when nothing is filtered', () => {
        expect(servicesListQuery(NO_FILTER)).toEqual({
            kind: 'query',
            query: {
                limit: 25,
                offset: 0,
                sortBy: 'name',
                sortDirection: 'asc',
            },
        })
    })

    it('searches the service name only, trimmed and wrapped as a LIKE value', () => {
        const page = servicesListQuery({ ...NO_FILTER, q: '  api  ' })
        expect(page).toEqual({
            kind: 'query',
            query: {
                limit: 25,
                offset: 0,
                sortBy: 'name',
                sortDirection: 'asc',
                filter: { name: { operator: 'ilike', value: '%api%' } },
            },
        })
        // Whitespace alone is no search: the filter stays out entirely.
        expect(servicesListQuery({ ...NO_FILTER, q: '   ' })).toEqual(
            servicesListQuery(NO_FILTER)
        )
    })

    it('maps the kind filter to the stored service type', () => {
        expect(
            servicesListQuery({ ...NO_FILTER, kind: 'worker' })
        ).toMatchObject({
            kind: 'query',
            query: { filter: { type: { operator: 'eq', value: 'worker' } } },
        })
    })

    it('does not send a kind the list contract would reject', () => {
        expect(
            servicesListQuery({ ...NO_FILTER, kind: 'not-a-service-type' })
        ).toEqual(servicesListQuery(NO_FILTER))
    })

    it('maps the state filter to isActive and drops it for all', () => {
        expect(
            servicesListQuery({ ...NO_FILTER, status: 'active' })
        ).toMatchObject({
            kind: 'query',
            query: { filter: { isActive: { operator: 'eq', value: true } } },
        })
        expect(
            servicesListQuery({ ...NO_FILTER, status: 'paused' })
        ).toMatchObject({
            kind: 'query',
            query: { filter: { isActive: { operator: 'eq', value: false } } },
        })
        expect(
            servicesListQuery({ ...NO_FILTER, status: 'all' })
        ).not.toHaveProperty('query.filter')
    })

    it('combines every filter into one server query', () => {
        expect(
            servicesListQuery({
                q: 'a',
                kind: 'worker',
                status: 'paused',
                underIds: ['s3'],
                sort: { id: 'name', direction: 'desc' },
                offset: 20,
                limit: 50,
            })
        ).toEqual({
            kind: 'query',
            query: {
                limit: 50,
                offset: 20,
                sortBy: 'name',
                sortDirection: 'desc',
                filter: {
                    name: { operator: 'ilike', value: '%a%' },
                    type: { operator: 'eq', value: 'worker' },
                    isActive: { operator: 'eq', value: false },
                    id: { operator: 'in', value: ['s3'] },
                },
            },
        })
    })

    it('filters by the group subtree ids when the tree resolved one', () => {
        expect(
            servicesListQuery({ ...NO_FILTER, underIds: ['s1', 's2'] })
        ).toMatchObject({
            kind: 'query',
            query: {
                filter: { id: { operator: 'in', value: ['s1', 's2'] } },
            },
        })
    })

    it('does not ask the server for a group with no service', () => {
        expect(servicesListQuery({ ...NO_FILTER, underIds: [] })).toEqual({
            kind: 'empty-group',
        })
    })

    it('refuses to send a partial group filter above the id cap', () => {
        expect(MAX_UNDER_IDS).toBe(500)
        expect(
            servicesListQuery({ ...NO_FILTER, underIds: ids(MAX_UNDER_IDS) })
        ).toMatchObject({ kind: 'query' })
        expect(
            servicesListQuery({
                ...NO_FILTER,
                underIds: ids(MAX_UNDER_IDS + 1),
            })
        ).toEqual({ kind: 'group-too-large', count: MAX_UNDER_IDS + 1 })
    })
})

describe('servicesListQuery sort', () => {
    const sortOf = (sort: ServiceSort | null) => {
        const page = servicesListQuery({ ...NO_FILTER, sort })
        if (page.kind !== 'query') throw new Error(page.kind)
        return {
            sortBy: page.query.sortBy,
            sortDirection: page.query.sortDirection,
        }
    }

    it('maps the sortable columns to the fields the server sorts by', () => {
        expect(sortOf({ id: 'name', direction: 'asc' })).toEqual({
            sortBy: 'name',
            sortDirection: 'asc',
        })
        expect(sortOf({ id: 'kind', direction: 'desc' })).toEqual({
            sortBy: 'type',
            sortDirection: 'desc',
        })
        expect(sortOf({ id: 'deployed', direction: 'desc' })).toEqual({
            sortBy: 'updatedAt',
            sortDirection: 'desc',
        })
    })

    it('falls back to name ascending for a column the server cannot sort', () => {
        for (const id of ['where', 'project', 'status', 'release', 'nope']) {
            expect(sortOf({ id, direction: 'desc' })).toEqual({
                sortBy: 'name',
                sortDirection: 'asc',
            })
        }
        expect(sortOf(null)).toEqual({
            sortBy: 'name',
            sortDirection: 'asc',
        })
    })
})

describe('the sort wire format', () => {
    it('round-trips `<id>:<direction>` through the URL param', () => {
        const wire = param.sort({ id: 'name', direction: 'asc' })
        const serialised = wire.serialize({
            id: 'deployed',
            direction: 'desc',
        })
        expect(serialised).toBe('deployed:desc')
        expect(wire.parse(serialised)).toEqual({
            id: 'deployed',
            direction: 'desc',
        })
        // Default never appears in the URL, and the absent value parses back to it.
        expect(wire.serialize({ id: 'name', direction: 'asc' })).toBeNull()
        expect(wire.parse(null)).toEqual({ id: 'name', direction: 'asc' })
    })

    it('keeps the same query after a trip through the URL', () => {
        const wire = param.sort({ id: 'name', direction: 'asc' })
        const sort = wire.parse(
            wire.serialize(normalizeSort({ id: 'deployed', direction: 'asc' }))
        )
        expect(servicesListQuery({ ...NO_FILTER, sort })).toMatchObject({
            kind: 'query',
            query: { sortBy: 'updatedAt', sortDirection: 'asc' },
        })
    })
})

// ── vocabulary ─────────────────────────────────────────────────────────────

describe('status filters', () => {
    it('offers no failed state: the list cannot filter a release fact', () => {
        expect(STATUS_FILTERS).toEqual(['all', 'active', 'paused'])
    })

    it('reads a stored failed view back as all', () => {
        const views = parseSavedViews(
            JSON.stringify([{ name: 'Failing', status: 'failed' }])
        )
        expect(views[0]?.status).toBe('all')
    })
})

describe('distinctKinds', () => {
    it('lists each kind once, sorted', () => {
        expect(distinctKinds(ALL)).toEqual([
            'application',
            'database',
            'worker',
        ])
    })

    it('keeps a selected kind that is not on this page', () => {
        expect(
            distinctKinds([entry({ id: 's9', name: 'x' })], 'worker')
        ).toEqual(['application', 'worker'])
        expect(distinctKinds([entry({ id: 's9', name: 'x' })], '')).toEqual([
            'application',
        ])
    })
})

describe('serviceKey', () => {
    it('is unique per project and service', () => {
        expect(serviceKey('p', 's')).toBe('p/s')
        expect(serviceKey('', 's')).toBe('/s')
    })
})

describe('normalizeSort', () => {
    it('maps the old project sort to where and leaves the rest', () => {
        expect(normalizeSort({ id: 'project', direction: 'desc' })).toEqual({
            id: 'where',
            direction: 'desc',
        })
        expect(normalizeSort({ id: 'name', direction: 'asc' })).toEqual({
            id: 'name',
            direction: 'asc',
        })
        expect(normalizeSort(null)).toBeNull()
    })
})

// ── bulk ────────────────────────────────────────────────────────────────────

describe('bulkTargets', () => {
    it('pauses the active services and leaves the paused ones', () => {
        const { targets, skipped } = bulkTargets('pause', ALL)
        expect(names(targets)).toEqual(['site', 'api', 'db'])
        expect(names(skipped)).toEqual(['etl'])
    })

    it('resumes the paused services', () => {
        const { targets, skipped } = bulkTargets('resume', ALL)
        expect(names(targets)).toEqual(['etl'])
        expect(names(skipped)).toEqual(['site', 'api', 'db'])
    })

    it('redeploys active services that are not rolling out', () => {
        const { targets, skipped } = bulkTargets('redeploy', ALL)
        expect(names(targets)).toEqual(['site', 'api'])
        expect(names(skipped)).toEqual(['etl', 'db'])
    })
})

// ── saved views ─────────────────────────────────────────────────────────────

describe('saved views', () => {
    it('parses a stored list', () => {
        const views = parseSavedViews(
            JSON.stringify([
                {
                    name: ' Failing ',
                    q: 'api',
                    project: 'p-web',
                    kind: 'worker',
                    status: 'paused',
                    group: true,
                    sort: { id: 'name', direction: 'desc' },
                },
            ])
        )
        expect(views).toEqual([
            {
                name: 'Failing',
                q: 'api',
                project: 'p-web',
                kind: 'worker',
                status: 'paused',
                group: true,
                sort: { id: 'name', direction: 'desc' },
            },
        ])
    })

    it('repairs fields and drops entries it cannot use', () => {
        const views = parseSavedViews(
            JSON.stringify([
                { name: 'A', status: 'bogus', sort: { id: 1 } },
                { q: 'no name' },
                4,
                null,
            ])
        )
        expect(views).toEqual([
            {
                name: 'A',
                q: '',
                project: '',
                kind: '',
                status: 'all',
                group: false,
                sort: null,
            },
        ])
    })

    it('survives garbage and absence', () => {
        expect(parseSavedViews(null)).toEqual([])
        expect(parseSavedViews('{not json')).toEqual([])
        expect(parseSavedViews('{"a":1}')).toEqual([])
    })

    it('replaces a view of the same name, ignoring case', () => {
        const base = {
            q: '',
            project: '',
            kind: '',
            status: 'all' as const,
            group: false,
            sort: null,
        }
        const next = upsertView([{ name: 'Failing', ...base }], {
            name: 'failing',
            ...base,
            q: 'x',
        })
        expect(next).toHaveLength(1)
        expect(next[0]).toMatchObject({ name: 'failing', q: 'x' })
    })
})

// ── bulk redeploy target ───────────────────────────────────────────────────

describe('resolveRedeployEnvironment', () => {
    const env = (id: string, name: string, kind: string, active = true) => ({
        id,
        name,
        kind,
        active,
    })

    it('prefers the active production environment', () => {
        expect(
            resolveRedeployEnvironment([
                env('e-stable', 'staging', 'stable'),
                env('e-prod', 'Production', 'production'),
            ])
        ).toMatchObject({ id: 'e-prod' })
    })

    it('falls back to the first active stable environment', () => {
        expect(
            resolveRedeployEnvironment([
                env('e-preview', 'preview', 'preview'),
                env('e-stable', 'staging', 'stable'),
                env('e-other', 'qa', 'preview'),
            ])
        ).toMatchObject({ id: 'e-stable' })
    })

    it('falls back to the first active environment when none is stable', () => {
        expect(
            resolveRedeployEnvironment([
                env('e-first', 'preview', 'preview'),
                env('e-second', 'qa', 'preview'),
            ])
        ).toMatchObject({ id: 'e-first' })
    })

    it('never picks a paused environment', () => {
        expect(
            resolveRedeployEnvironment([
                env('e-prod', 'production', 'production', false),
                env('e-stable', 'staging', 'stable', false),
            ])
        ).toBeNull()
    })

    it('returns null when the service has no active environment', () => {
        expect(resolveRedeployEnvironment([])).toBeNull()
    })
})
