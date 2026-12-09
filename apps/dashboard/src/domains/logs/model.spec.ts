import { describe, expect, it } from 'vitest'

import {
    explorerQuery,
    logRangeSince,
    logRetentionLabel,
    parseSavedLogViews,
    upsertLogView,
} from './model'

const SINCE = new Date('2026-12-09T11:00:00.000Z')

describe('log explorer saved views', () => {
    it('parses what localStorage holds and drops malformed entries', () => {
        const views = parseSavedLogViews(
            JSON.stringify([
                {
                    name: 'Errors in production',
                    serviceIds: ['svc-1'],
                    environment: 'production',
                    levels: 'error',
                    range: '6h',
                },
                { name: '', range: '1h' },
                { nope: true },
            ])
        )

        expect(views).toHaveLength(1)
        expect(views[0]).toMatchObject({
            name: 'Errors in production',
            serviceIds: ['svc-1'],
            environment: 'production',
            levels: 'error',
            range: '6h',
        })
    })

    it('replaces a view with the same name case-insensitively', () => {
        const views = upsertLogView([], {
            name: 'Mine',
            projectId: '',
            serviceIds: [],
            environment: '',
            deploymentId: '',
            levels: '',
            streams: '',
            search: '',
            range: '24h',
        })
        const next = upsertLogView(views, {
            name: 'mine',
            projectId: '',
            serviceIds: [],
            environment: 'production',
            deploymentId: '',
            levels: 'error',
            streams: 'stderr',
            search: 'boom',
            range: '1h',
        })

        expect(next).toHaveLength(1)
        expect(next[0]).toMatchObject({
            name: 'mine',
            environment: 'production',
            levels: 'error',
            streams: 'stderr',
        })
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
