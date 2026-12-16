import { describe, expect, it } from 'vitest'

import {
    clampLimitPerKind,
    clampPageLimit,
    clampSearchOffset,
    composeSearchResults,
    domainPath,
    emptySearchResponse,
    escapeLikePattern,
    likeContainsPattern,
    normalizeQuery,
    projectPath,
    scopeForCaller,
    scoreForQuery,
    toIncidentCandidates,
    toPreviewCandidate,
    toReleaseCandidate,
    toRunbookCandidate,
    toScheduleCandidate,
    toTemplateCandidate,
    type SearchCandidate,
} from './search.model'

describe('scoreForQuery ranking ladder', () => {
    it('scores exact, prefix, word-prefix and contains in that order', () => {
        expect(scoreForQuery('api', 'API')).toBe(300)
        expect(scoreForQuery('api', 'api-gateway')).toBe(200)
        // A later word starting with the query outranks a mid-word contain.
        expect(scoreForQuery('api', 'edge apiary')).toBe(150)
        expect(scoreForQuery('api', 'xapi')).toBe(100)
    })

    it('is case-insensitive and scores no match as zero', () => {
        expect(scoreForQuery('API', 'Api')).toBe(300)
        expect(scoreForQuery('Api', 'APIARY')).toBe(200)
        expect(scoreForQuery('api', 'web')).toBe(0)
        expect(scoreForQuery('', 'api')).toBe(0)
        expect(scoreForQuery('api', '')).toBe(0)
    })
})

describe('query normalization and limits', () => {
    it('trims and caps the query at 100 characters', () => {
        expect(normalizeQuery('  api  ')).toBe('api')
        expect(normalizeQuery('   ')).toBe('')
        expect(normalizeQuery('x'.repeat(150))).toHaveLength(100)
    })

    it('defaults the per-kind limit to 5 and clamps to 1..20', () => {
        expect(clampLimitPerKind(undefined)).toBe(5)
        expect(clampLimitPerKind(Number.NaN)).toBe(5)
        expect(clampLimitPerKind(0)).toBe(1)
        expect(clampLimitPerKind(-3)).toBe(1)
        expect(clampLimitPerKind(3)).toBe(3)
        expect(clampLimitPerKind(99)).toBe(20)
    })

    it('defaults the global page limit to 20 and clamps to 1..100', () => {
        expect(clampPageLimit(undefined)).toBe(20)
        expect(clampPageLimit(Number.NaN)).toBe(20)
        expect(clampPageLimit(0)).toBe(1)
        expect(clampPageLimit(-4)).toBe(1)
        expect(clampPageLimit(50)).toBe(50)
        expect(clampPageLimit(999)).toBe(100)
    })

    it('clamps offsets to a non-negative integer', () => {
        expect(clampSearchOffset(undefined)).toBe(0)
        expect(clampSearchOffset(-5)).toBe(0)
        expect(clampSearchOffset(12.9)).toBe(12)
    })
})

describe('LIKE wildcard escaping', () => {
    it('escapes backslash first, then % and _', () => {
        expect(escapeLikePattern('100%')).toBe('100\\%')
        expect(escapeLikePattern('a_b')).toBe('a\\_b')
        expect(escapeLikePattern('a\\b')).toBe('a\\\\b')
        expect(escapeLikePattern('100%_x\\')).toBe('100\\%\\_x\\\\')
        expect(escapeLikePattern('plain')).toBe('plain')
    })

    it('wraps the escaped literal in contains markers', () => {
        expect(likeContainsPattern('50%')).toBe('%50\\%%')
    })
})

describe('scopeForCaller', () => {
    const scopeOf = (platformRole: string | null) =>
        scopeForCaller({
            userId: 'user-1',
            platformRole,
            organizationId: 'org-1',
        })

    it('marks platform admins by rank, not by name alone', () => {
        expect(scopeOf('admin').platformAdmin).toBe(true)
        expect(scopeOf('superAdmin').platformAdmin).toBe(true)
        expect(scopeOf('operator').platformAdmin).toBe(false)
        expect(scopeOf('viewer').platformAdmin).toBe(false)
        expect(scopeOf('not-a-role').platformAdmin).toBe(false)
        expect(scopeOf(null).platformAdmin).toBe(false)
    })

    it('opens the incident audience to operators only', () => {
        expect(scopeOf('operator').incidentAudience).toBe(true)
        expect(scopeOf('admin').incidentAudience).toBe(true)
        expect(scopeOf('viewer').incidentAudience).toBe(false)
        expect(scopeOf(null).incidentAudience).toBe(false)
        expect(scopeOf('operator').platformOperator).toBe(true)
        expect(scopeOf('viewer').platformOperator).toBe(false)
    })
})

const candidate = (
    overrides: Partial<SearchCandidate> = {}
): SearchCandidate => ({
    id: 'id-1',
    kind: 'service',
    name: 'api',
    path: '/services/id-1',
    subtitle: null,
    projectId: 'project-1',
    scoreTexts: ['api'],
    ...overrides,
})

describe('composeSearchResults', () => {
    it('counts matching rows before the per-kind slice and sums the total', () => {
        const services = Array.from({ length: 7 }, (_, index) =>
            candidate({
                id: `svc-${String(index)}`,
                name: `api-${String(index)}`,
                path: `/services/svc-${String(index)}`,
                scoreTexts: [`api-${String(index)}`],
            })
        )
        const result = composeSearchResults({
            query: 'api',
            limitPerKind: 2,
            candidates: services,
        })

        expect(result.counts.service).toBe(7)
        expect(result.counts.project).toBe(0)
        expect(result.total).toBe(7)
        expect(
            result.items.filter((item) => item.kind === 'service')
        ).toHaveLength(2)
        // Prefix ties break by name ascending.
        expect(result.items.map((item) => item.id)).toEqual(['svc-0', 'svc-1'])
    })

    it('orders globally by score, then name, then id; zero scores drop out', () => {
        const result = composeSearchResults({
            query: 'api',
            limitPerKind: 5,
            candidates: [
                candidate({ id: 'b', name: 'xapi', scoreTexts: ['xapi'] }),
                candidate({
                    id: 'a',
                    kind: 'project',
                    name: 'api',
                    path: '/groups/a',
                    scoreTexts: ['api'],
                }),
                candidate({ id: 'c', name: 'apiary', scoreTexts: ['apiary'] }),
                candidate({ id: 'd', name: 'web', scoreTexts: ['web'] }),
            ],
        })

        expect(result.items.map((item) => [item.id, item.score])).toEqual([
            ['a', 300],
            ['c', 200],
            ['b', 100],
        ])
        expect(result.total).toBe(3)
        expect(result.counts.incident).toBe(0)
    })

    it('filters by kind and project and keeps counts/total on visible filtered rows', () => {
        const result = composeSearchResults({
            query: 'api',
            limitPerKind: 5,
            kind: 'service',
            projectId: 'project-1',
            candidates: [
                candidate({
                    id: 'svc-1',
                    kind: 'service',
                    projectId: 'project-1',
                }),
                candidate({
                    id: 'svc-2',
                    kind: 'service',
                    projectId: 'project-2',
                }),
                candidate({
                    id: 'proj-1',
                    kind: 'project',
                    projectId: 'project-1',
                    name: 'api',
                    scoreTexts: ['api'],
                }),
            ],
        })
        expect(result.counts.service).toBe(1)
        expect(result.counts.project).toBe(0)
        expect(result.total).toBe(1)
        expect(result.items.map((item) => item.id)).toEqual(['svc-1'])
    })

    it('pages the globally ranked list when offset or limit is present', () => {
        const candidates = Array.from({ length: 5 }, (_, index) =>
            candidate({
                id: `svc-${String(index)}`,
                name: `api-${String(index)}`,
                path: `/services/svc-${String(index)}`,
                scoreTexts: [`api-${String(index)}`],
                projectId: 'project-1',
            })
        )
        const page = composeSearchResults({
            query: 'api',
            limitPerKind: 1,
            offset: 1,
            limit: 2,
            candidates,
        })
        expect(page.total).toBe(5)
        expect(page.counts.service).toBe(5)
        expect(page.items.map((item) => item.id)).toEqual(['svc-1', 'svc-2'])
        // Either bound opts into pagination; an offset without a limit uses the default page size.
        const offsetOnly = composeSearchResults({
            query: 'api',
            limitPerKind: 1,
            offset: 3,
            candidates,
        })
        expect(offsetOnly.items.map((item) => item.id)).toEqual([
            'svc-3',
            'svc-4',
        ])
        const limitOnly = composeSearchResults({
            query: 'api',
            limitPerKind: 1,
            limit: 2,
            candidates,
        })
        expect(limitOnly.items.map((item) => item.id)).toEqual([
            'svc-0',
            'svc-1',
        ])
    })

    it('maps schedule, preview, runbook and template rows to routes', () => {
        const schedule = toScheduleCandidate({
            id: 'sch-1',
            serviceId: 'svc-1',
            serviceName: 'api',
            name: 'nightly',
            scheduleKind: 'cron',
            expression: '0 2 * * *',
            enabled: true,
            projectId: 'project-1',
        })
        expect(schedule).toMatchObject({
            kind: 'schedule',
            path: '/services/svc-1/schedules',
            projectId: 'project-1',
        })
        const preview = toPreviewCandidate({
            id: 'prv-1',
            serviceName: 'web',
            pullRequestNumber: 7,
            repositoryFullName: 'acme/web',
            previewName: 'pr-7-web',
            status: 'ready',
            projectId: 'project-1',
        })
        expect(preview).toMatchObject({
            kind: 'preview',
            name: 'web #7',
            path: '/previews/prv-1',
        })
        const runbook = toRunbookCandidate({
            id: 'rb-1',
            name: 'Restart',
            description: '',
            triggerKind: 'manual',
            enabled: true,
            projectId: null,
        })
        expect(runbook).toMatchObject({
            kind: 'runbook',
            path: '/runbooks/rb-1',
            subtitle: 'manual',
        })
        const template = toTemplateCandidate({
            id: 'tpl-1',
            key: 'static-site',
            name: 'Static Site',
            kind: 'deploy',
            version: '1.0.0',
            status: 'active',
        })
        expect(template).toMatchObject({
            kind: 'template',
            path: '/templates/tpl-1',
            projectId: null,
            scoreTexts: ['Static Site', 'static-site'],
        })
    })

    it('scores a candidate by its best match text', () => {
        const found = toReleaseCandidate({
            id: '22222222-2222-4222-8222-222222222222',
            containerName: null,
            environment: 'production',
            status: 'success',
            serviceId: 'svc-1',
            serviceName: 'api',
            projectId: 'project-1',
        })
        expect(found.name).toBe('run 22222222')
        expect(found.subtitle).toBe('production · success')
        expect(found.path).toBe(
            '/releases/22222222-2222-4222-8222-222222222222'
        )

        const result = composeSearchResults({
            query: 'api',
            limitPerKind: 5,
            candidates: [found],
        })
        // The service name is an exact match even though the run name is not.
        expect(result.items).toHaveLength(1)
        expect(result.items[0]?.score).toBe(300)
    })
})

describe('empty response and paths', () => {
    it('answers the zero response for an empty query', () => {
        expect(emptySearchResponse('')).toEqual({
            query: '',
            total: 0,
            counts: {
                project: 0,
                service: 0,
                release: 0,
                database: 0,
                domain: 0,
                incident: 0,
                schedule: 0,
                preview: 0,
                runbook: 0,
                template: 0,
            },
            items: [],
        })
    })

    it('builds group paths from slug chains, falling back to /groups', () => {
        expect(projectPath(['northwind', 'aurora'])).toBe(
            '/groups/northwind/aurora'
        )
        expect(projectPath(null)).toBe('/groups')
        expect(projectPath([])).toBe('/groups')
        expect(domainPath(['northwind', 'aurora'])).toBe(
            '/groups/northwind/aurora?tab=settings&section=domains'
        )
        expect(domainPath(null)).toBe('/groups')
    })

    it('folds incident rows into generation candidates with encoded paths', () => {
        const candidates = toIncidentCandidates([
            {
                id: 'row-1',
                channelId: 'channel-1',
                resourceKey: 'service:11111111-1111-4111-8111-111111111111',
                eventType: 'service.down',
                state: 'open',
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                notifyCount: 1,
            },
        ])

        expect(candidates).toHaveLength(1)
        expect(candidates[0]).toMatchObject({
            kind: 'incident',
            subtitle: 'open',
            projectId: null,
        })
        expect(candidates[0]?.path).toBe(
            `/inbox/incidents/${encodeURIComponent('service:11111111-1111-4111-8111-111111111111@1796083200000')}`
        )
        expect(candidates[0]?.scoreTexts).toContain('service.down')
    })
})
