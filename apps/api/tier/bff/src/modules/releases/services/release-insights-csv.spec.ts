import { describe, expect, it } from 'vitest'

import type { ReleaseInsights } from '@deployer/bff-contracts'

import { releaseInsightsCsvOf } from './release-insights-csv'

/**
 * The export is a formatting of the read's own answer.
 *
 * These cases pin the file a caller downloads: the exact columns, ISO timestamps,
 * an unknown rate as an empty cell (never 0), no totals row, and a row count that
 * matches the series the chart shows.
 */

const insights = (
    series: ReleaseInsights['series'],
    range: ReleaseInsights['range'] = '7d'
): ReleaseInsights => ({
    range,
    granularity: 'day',
    grouping: 'service',
    totals: {
        releases: 2,
        rollbacks: 1,
        successRate: 50,
        averageDurationMs: null,
    },
    previous: null,
    series,
    breakdown: [],
    events: [],
    eventsTruncated: false,
    failureReasons: [],
    notChecked: [],
    generatedAt: '2026-12-14T00:00:00.000Z',
})

describe('releaseInsightsCsvOf', () => {
    it('writes the header and one row per series bucket', () => {
        const answer = releaseInsightsCsvOf(
            insights([
                {
                    at: '2026-12-01T00:00:00.000Z',
                    releases: 2,
                    rollbacks: 1,
                    successRate: 50,
                },
                {
                    at: '2026-12-02T00:00:00.000Z',
                    releases: 0,
                    rollbacks: 0,
                    successRate: null,
                },
            ])
        )

        expect(answer.content).toBe(
            [
                'at,releases,rollbacks,successRate',
                '2026-12-01T00:00:00.000Z,2,1,50',
                '2026-12-02T00:00:00.000Z,0,0,',
                '',
            ].join('\n')
        )
        expect(answer.rows).toBe(2)
        expect(answer.filename).toBe('releases-insights-7d.csv')
        expect(answer.contentType).toBe('text/csv; charset=utf-8')
    })

    it('leaves the cell empty for an unknown rate, never zero', () => {
        const answer = releaseInsightsCsvOf(
            insights([
                {
                    at: '2026-12-03T00:00:00.000Z',
                    releases: 0,
                    rollbacks: 0,
                    successRate: null,
                },
            ])
        )

        expect(answer.content.split('\n')[1]).toBe(
            '2026-12-03T00:00:00.000Z,0,0,'
        )
    })

    it('writes the header alone when the series is empty', () => {
        const answer = releaseInsightsCsvOf(insights([]))

        expect(answer.content).toBe('at,releases,rollbacks,successRate\n')
        expect(answer.rows).toBe(0)
    })

    it('names the file after the range it was read for', () => {
        const answer = releaseInsightsCsvOf(insights([], '30d'))

        expect(answer.filename).toBe('releases-insights-30d.csv')
    })
})
