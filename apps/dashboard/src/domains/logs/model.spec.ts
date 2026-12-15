import { describe, expect, it } from 'vitest'

import {
    DEFAULT_LOG_VIEW_STATE,
    explorerQuery,
    fromLogViewFilters,
    logHighlightTerm,
    logRangeSince,
    logRetentionLabel,
    toLogViewFilters,
} from './model'

const SINCE = new Date('2026-12-09T11:00:00.000Z')

describe('log explorer saved views', () => {
    it('serialises every allowed URL filter including project', () => {
        const state = {
            ...DEFAULT_LOG_VIEW_STATE,
            project: 'proj-1',
            service: 'svc-1',
            environment: 'production',
            deployment: 'dep-1',
            level: 'error' as const,
            stream: 'stderr' as const,
            q: 'level:error -timeout',
            range: '1h' as const,
        }
        expect(toLogViewFilters(state)).toEqual({
            project: 'proj-1',
            service: 'svc-1',
            environment: 'production',
            deployment: 'dep-1',
            level: 'error',
            stream: 'stderr',
            q: 'level:error -timeout',
            range: '1h',
        })
    })

    it('maps stored filters back to URL state with defaults for missing keys', () => {
        expect(fromLogViewFilters({ project: 'proj-1', q: 'boom' })).toEqual({
            state: {
                ...DEFAULT_LOG_VIEW_STATE,
                project: 'proj-1',
                q: 'boom',
            },
            ignoredKeys: [],
        })
    })

    it('applies only recognised keys and reports stale or malformed ones', () => {
        expect(
            fromLogViewFilters({
                project: 'proj-1',
                level: 'error',
                stream: 'stderr',
                range: '6h',
                service: 'svc-1',
                under: 'grp-1',
                from: '2026-12-01',
            })
        ).toEqual({
            state: {
                ...DEFAULT_LOG_VIEW_STATE,
                project: 'proj-1',
                level: 'error',
                stream: 'stderr',
                range: '6h',
                service: 'svc-1',
            },
            ignoredKeys: ['from', 'under'],
        })
        expect(
            fromLogViewFilters({
                level: 'debug',
                stream: 2,
                range: 'forever',
                q: 7,
            })
        ).toEqual({
            state: DEFAULT_LOG_VIEW_STATE,
            ignoredKeys: ['level', 'q', 'range', 'stream'],
        })
    })
})

describe('log highlight term', () => {
    it('picks the first positive bare or quoted term', () => {
        expect(logHighlightTerm('timeout "bad host"')).toBe('timeout')
        expect(logHighlightTerm('"bad host" timeout')).toBe('bad host')
        expect(logHighlightTerm('  level:error   -timeout   "disk full"')).toBe(
            'disk full'
        )
    })

    it('skips filters, negations and empty queries', () => {
        expect(logHighlightTerm('level:error stream:stderr')).toBe('')
        expect(logHighlightTerm('-timeout -"disk full"')).toBe('')
        expect(logHighlightTerm('')).toBe('')
        expect(logHighlightTerm('""')).toBe('')
        expect(logHighlightTerm('foo:bar')).toBe('')
    })

    it('handles an unclosed quote as one phrase', () => {
        expect(logHighlightTerm('level:error "connection reset')).toBe(
            'connection reset'
        )
    })
})

describe('log explorer query', () => {
    it('omits blank filters and sends the pinned window start', () => {
        const query = explorerQuery({
            projectId: '',
            serviceIds: [],
            environment: ' ',
            deploymentId: '',
            levels: [],
            streams: [],
            search: '',
            since: SINCE,
        })

        expect(query).toMatchObject({
            since: SINCE,
            limit: 300,
        })
        expect(query).not.toHaveProperty('serviceIds')
        expect(query).not.toHaveProperty('environment')
        expect(query).not.toHaveProperty('search')
    })

    it('forwards the project filter and service when present', () => {
        const query = explorerQuery({
            projectId: 'proj-1',
            serviceIds: ['svc-1'],
            environment: 'production',
            deploymentId: '',
            levels: ['error'],
            streams: ['stderr'],
            search: 'level:error timeout',
            since: SINCE,
        })

        expect(query).toMatchObject({
            projectId: 'proj-1',
            serviceIds: ['svc-1'],
            environment: 'production',
            levels: ['error'],
            streams: ['stderr'],
            search: 'level:error timeout',
        })
    })

    it('does not apply a window start to an older page', () => {
        const query = explorerQuery({
            projectId: '',
            serviceIds: [],
            environment: '',
            deploymentId: '',
            levels: [],
            streams: [],
            search: '',
            since: SINCE,
            before: '2026-12-09T10:00:00.000Z',
        })

        expect(query).not.toHaveProperty('since')
        expect(query).toHaveProperty(
            'before',
            new Date('2026-12-09T10:00:00.000Z')
        )
    })

    it('turns a relative window into a real instant', () => {
        expect(
            logRangeSince(
                '15m',
                new Date('2026-12-09T12:00:00.000Z')
            ).toISOString()
        ).toBe('2026-12-09T11:45:00.000Z')
    })
})

describe('log retention words', () => {
    const from = '2026-12-02T10:00:00.000Z'

    it('says the window is unknown when the store did not answer', () => {
        expect(
            logRetentionLabel({
                retentionFrom: undefined,
                storeRead: false,
                hasServices: true,
            })
        ).toBe('Retention window unknown — the store did not answer.')
        expect(
            logRetentionLabel({
                retentionFrom: from,
                storeRead: false,
                hasServices: true,
            })
        ).toBe('Retention window unknown — the store did not answer.')
        expect(
            logRetentionLabel({
                retentionFrom: from,
                storeRead: true,
                hasServices: false,
            })
        ).toBe('Retention window unknown — the store did not answer.')
    })

    it('reads the epoch as retention off, never as 1970', () => {
        expect(
            logRetentionLabel({
                retentionFrom: new Date(0).toISOString(),
                storeRead: true,
                hasServices: true,
            })
        ).toBe('Retention is off; the store is not pruning by age.')
    })

    it('renders the start of the kept window as a local date', () => {
        expect(
            logRetentionLabel({
                retentionFrom: from,
                storeRead: true,
                hasServices: true,
            })
        ).toBe(`History kept from ${new Date(from).toLocaleDateString()}`)
    })
})
