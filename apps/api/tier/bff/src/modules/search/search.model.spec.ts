import { describe, expect, it } from 'vitest'

import {
    clampLimitPerKind,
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
    toReleaseCandidate,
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
