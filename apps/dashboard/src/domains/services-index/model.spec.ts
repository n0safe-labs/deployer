import { describe, expect, it } from 'vitest'

import {
    bulkTargets,
    distinctKinds,
    filterServices,
    flattenServices,
    groupByProject,
    pageOf,
    parseSavedViews,
    normalizeSort,
    parseServiceKey,
    resolveRedeployEnvironment,
    serviceKey,
    sortServices,
    upsertView,
    type ProjectServices,
    type ServiceEntry,
    type ServiceFilter,
    type ServiceSource,
} from './model'

function source(
    patch: Partial<ServiceSource> & { id: string; name: string }
): ServiceSource {
    return {
        description: null,
        type: 'application',
        providerId: '',
        active: true,
        port: null,
        updatedAt: '2026-11-01T00:00:00Z',
        latestRelease: null,
        ...patch,
    }
}

const PROJECTS: ProjectServices[] = [
    {
        project: { id: 'p-web', name: 'Web', archived: false },
        services: [
            source({
                id: 's1',
                name: 'site',
                description: 'the public site',
                providerId: 'github-main',
                latestRelease: {
                    id: 'r1',
                    status: 'success',
                    createdAt: '2026-11-20T10:00:00Z',
                },
            }),
            source({
                id: 's2',
                name: 'api',
                type: 'worker',
                latestRelease: {
                    id: 'r2',
                    status: 'failed',
                    createdAt: '2026-11-22T10:00:00Z',
                },
            }),
        ],
    },
    {
        project: { id: 'p-data', name: 'Data', archived: true },
        services: [
            source({ id: 's3', name: 'etl', type: 'worker', active: false }),
            source({
                id: 's4',
                name: 'db',
                type: 'database',
                latestRelease: {
                    id: 'r4',
                    status: 'building',
                    createdAt: '2026-11-24T10:00:00Z',
                },
            }),
        ],
    },
]

const ALL: ServiceEntry[] = flattenServices(PROJECTS)
const NO_FILTER: ServiceFilter = { q: '', project: '', kind: '', status: 'all' }

function names(entries: readonly ServiceEntry[]): string[] {
    return entries.map((entry) => entry.name)
}

describe('flattenServices', () => {
    it('keeps project then service order and carries the project facts', () => {
        expect(names(ALL)).toEqual(['site', 'api', 'etl', 'db'])
        expect(ALL[0]).toMatchObject({
            description: 'the public site',
            providerId: 'github-main',
        })
        expect(ALL[2]).toMatchObject({
            key: 'p-data/s3',
            projectId: 'p-data',
            projectName: 'Data',
            projectArchived: true,
        })
    })

    it('returns nothing for no projects or empty projects', () => {
        expect(flattenServices([])).toEqual([])
        expect(
            flattenServices([
                {
                    project: { id: 'a', name: 'A', archived: false },
                    services: [],
                },
            ])
        ).toEqual([])
    })
})

describe('service keys', () => {
    it('round-trips', () => {
        expect(parseServiceKey(serviceKey('p', 's'))).toEqual({
            projectId: 'p',
            serviceId: 's',
        })
    })

    it('rejects anything that is not a key', () => {
        expect(parseServiceKey('nothing')).toBeNull()
        expect(parseServiceKey('/s')).toBeNull()
        expect(parseServiceKey('p/')).toBeNull()
    })
})

describe('filterServices', () => {
    it('returns everything for an empty filter', () => {
        expect(filterServices(ALL, NO_FILTER)).toHaveLength(4)
    })

    it('filters by project and kind', () => {
        expect(
            names(filterServices(ALL, { ...NO_FILTER, project: 'p-web' }))
        ).toEqual(['site', 'api'])
        expect(
            names(filterServices(ALL, { ...NO_FILTER, kind: 'worker' }))
        ).toEqual(['api', 'etl'])
        expect(
            names(
                filterServices(ALL, {
                    ...NO_FILTER,
                    kind: 'worker',
                    project: 'p-data',
                })
            )
        ).toEqual(['etl'])
    })

    it('filters by status', () => {
        expect(
            names(filterServices(ALL, { ...NO_FILTER, status: 'active' }))
        ).toEqual(['site', 'api', 'db'])
        expect(
            names(filterServices(ALL, { ...NO_FILTER, status: 'paused' }))
        ).toEqual(['etl'])
        expect(
            names(filterServices(ALL, { ...NO_FILTER, status: 'failed' }))
        ).toEqual(['api'])
    })

    it('searches name, project and kind without regard to case', () => {
        expect(names(filterServices(ALL, { ...NO_FILTER, q: 'SIT' }))).toEqual([
            'site',
        ])
        expect(names(filterServices(ALL, { ...NO_FILTER, q: 'data' }))).toEqual(
            ['etl', 'db']
        )
        expect(
            names(filterServices(ALL, { ...NO_FILTER, q: 'database' }))
        ).toEqual(['db'])
        expect(filterServices(ALL, { ...NO_FILTER, q: 'zzz' })).toEqual([])
    })

    it('combines every criterion', () => {
        expect(
            names(
                filterServices(ALL, {
                    q: 'a',
                    project: 'p-web',
                    kind: 'worker',
                    status: 'failed',
                })
            )
        ).toEqual(['api'])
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
})

describe('sortServices', () => {
    it('sorts by name ascending by default', () => {
        expect(names(sortServices(ALL, null))).toEqual([
            'api',
            'db',
            'etl',
            'site',
        ])
    })

    it('sorts descending', () => {
        expect(
            names(sortServices(ALL, { id: 'name', direction: 'desc' }))
        ).toEqual(['site', 'etl', 'db', 'api'])
    })

    it('sorts by project and breaks ties by service name', () => {
        expect(
            names(sortServices(ALL, { id: 'project', direction: 'asc' }))
        ).toEqual(['db', 'etl', 'api', 'site'])
    })

    it('sorts by group path, falling back to the project name for an unplaced service', () => {
        // Paths by hand: site -> acme/web, api -> acme/api, etl -> '' (unplaced, project "Data"), db -> zeta/data.
        const paths: Record<string, string> = {
            s1: 'acme/web',
            s2: 'acme/api',
            s3: '',
            s4: 'zeta/data',
        }
        const whereOf = (entry: ServiceEntry) => paths[entry.id] ?? ''
        // Keys: acme/api, acme/web, Data, zeta/data; "Data" sorts between "acme" and "zeta" ignoring case.
        expect(
            names(sortServices(ALL, { id: 'where', direction: 'asc' }, whereOf))
        ).toEqual(['api', 'site', 'etl', 'db'])
        expect(
            names(
                sortServices(ALL, { id: 'where', direction: 'desc' }, whereOf)
            )
        ).toEqual(['db', 'etl', 'site', 'api'])
    })

    it('maps the old project sort to where', () => {
        expect(normalizeSort({ id: 'project', direction: 'desc' })).toEqual({
            id: 'where',
            direction: 'desc',
        })
        expect(normalizeSort({ id: 'name', direction: 'asc' })).toEqual({
            id: 'name',
            direction: 'asc',
        })
        expect(normalizeSort(null)).toBeNull()
        const views = parseSavedViews(
            JSON.stringify([
                { name: 'V', sort: { id: 'project', direction: 'asc' } },
            ])
        )
        expect(views[0]?.sort).toEqual({ id: 'where', direction: 'asc' })
    })

    it('sorts by last deploy with never-deployed services as the oldest', () => {
        expect(
            names(sortServices(ALL, { id: 'deployed', direction: 'desc' }))
        ).toEqual(['db', 'api', 'site', 'etl'])
        expect(
            names(sortServices(ALL, { id: 'deployed', direction: 'asc' }))[0]
        ).toBe('etl')
    })

    it('sorts by release state, moving first and no release last', () => {
        expect(
            names(sortServices(ALL, { id: 'release', direction: 'asc' }))
        ).toEqual(['db', 'api', 'site', 'etl'])
    })

    it('sorts active services before paused ones', () => {
        expect(
            names(sortServices(ALL, { id: 'status', direction: 'asc' }))
        ).toEqual(['db', 'api', 'site', 'etl'])
    })

    it('does not mutate its input', () => {
        const before = names(ALL)
        sortServices(ALL, { id: 'name', direction: 'desc' })
        expect(names(ALL)).toEqual(before)
    })

    it('falls back to name for an unknown column', () => {
        expect(
            names(sortServices(ALL, { id: 'nope', direction: 'asc' }))
        ).toEqual(['api', 'db', 'etl', 'site'])
    })
})

describe('groupByProject', () => {
    it('groups by project, ordered by project name, keeping entry order', () => {
        const groups = groupByProject(ALL)
        expect(groups.map((group) => group.projectName)).toEqual([
            'Data',
            'Web',
        ])
        expect(names(groups[1]?.entries ?? [])).toEqual(['site', 'api'])
        expect(groups[0]?.projectArchived).toBe(true)
    })

    it('returns no groups for no entries', () => {
        expect(groupByProject([])).toEqual([])
    })
})

describe('pageOf', () => {
    it('slices a page and tolerates an offset past the end', () => {
        expect(pageOf([1, 2, 3, 4, 5], 2, 2)).toEqual([3, 4])
        expect(pageOf([1, 2, 3], 10, 5)).toEqual([])
        expect(pageOf([1, 2, 3], -4, 2)).toEqual([1, 2])
    })
})

describe('bulkTargets', () => {
    it('pauses the active services and leaves the paused ones', () => {
        const { targets, skipped } = bulkTargets('pause', ALL)
        expect(names(targets)).toEqual(['site', 'api', 'db'])
        expect(names(skipped)).toEqual(['etl'])
    })

    it('does not resume services of an archived project', () => {
        const { targets, skipped } = bulkTargets('resume', ALL)
        expect(targets).toEqual([])
        expect(names(skipped)).toHaveLength(4)
    })

    it('redeploys active services that are not rolling out and not archived', () => {
        const { targets, skipped } = bulkTargets('redeploy', ALL)
        expect(names(targets)).toEqual(['site', 'api'])
        expect(names(skipped)).toEqual(['etl', 'db'])
    })
})

describe('saved views', () => {
    it('parses a stored list', () => {
        const views = parseSavedViews(
            JSON.stringify([
                {
                    name: ' Failing ',
                    q: 'api',
                    project: 'p-web',
                    kind: 'worker',
                    status: 'failed',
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
                status: 'failed',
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
