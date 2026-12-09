import { describe, expect, it } from 'vitest'

import {
    explorerQuery,
    logRangeSince,
    parseSavedLogViews,
    upsertLogView,
} from './model'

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
    it('omits blank filters and sends the window start', () => {
        const query = explorerQuery({
            projectId: '',
            serviceIds: [],
            environment: ' ',
            deploymentId: '',
            levels: [],
            streams: [],
            search: '',
            range: '1h',
        })

        expect(query).toMatchObject({
            since: expect.any(Date),
            limit: 300,
        })
        expect(query).not.toHaveProperty('serviceIds')
        expect(query).not.toHaveProperty('environment')
        expect(query).not.toHaveProperty('search')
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
