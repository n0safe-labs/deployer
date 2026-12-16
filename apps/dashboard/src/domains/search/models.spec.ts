import { describe, expect, it } from 'vitest'

import {
    emptySearchResponse,
    groupSearchResults,
    SEARCH_KIND_FILTERS,
    SEARCH_KIND_LABELS,
    searchKindOf,
} from './models'

describe('emptySearchResponse', () => {
    it('answers zero for every kind and no items', () => {
        const empty = emptySearchResponse('  ')
        expect(empty.query).toBe('  ')
        expect(empty.total).toBe(0)
        expect(empty.items).toEqual([])
        expect(empty.counts).toEqual({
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
        })
    })
})

describe('search kind labels and filtering', () => {
    it('labels every kind and maps URL values safely', () => {
        expect(SEARCH_KIND_LABELS.schedule).toBe('Schedules')
        expect(SEARCH_KIND_LABELS.preview).toBe('Previews')
        expect(SEARCH_KIND_LABELS.runbook).toBe('Runbooks')
        expect(SEARCH_KIND_LABELS.template).toBe('Templates')
        expect(SEARCH_KIND_FILTERS).toContain('all')
        expect(SEARCH_KIND_FILTERS).toContain('template')
        expect(searchKindOf('preview')).toBe('preview')
        expect(searchKindOf('all')).toBeUndefined()
        expect(searchKindOf('bogus')).toBeUndefined()
    })
})

describe('groupSearchResults', () => {
    it('groups by kind in contract order and drops empty kinds', () => {
        const groups = groupSearchResults([
            {
                id: 'i1',
                kind: 'incident',
                name: 'Checkout down',
                path: '/inbox/incidents/i1',
                subtitle: null,
                projectId: null,
                score: 1,
            },
            {
                id: 's2',
                kind: 'service',
                name: 'api',
                path: '/services/s2',
                subtitle: 'Payments',
                projectId: 'p1',
                score: 2,
            },
            {
                id: 's1',
                kind: 'service',
                name: 'web',
                path: '/services/s1',
                subtitle: null,
                projectId: 'p1',
                score: 3,
            },
        ])
        expect(groups.map((group) => group.kind)).toEqual([
            'service',
            'incident',
        ])
        expect(groups[0]?.heading).toBe('Services')
        // Server order inside a kind is kept, never re-sorted here.
        expect(groups[0]?.items.map((item) => item.id)).toEqual(['s2', 's1'])
    })

    it('returns no groups for no items', () => {
        expect(groupSearchResults([])).toEqual([])
    })
})
