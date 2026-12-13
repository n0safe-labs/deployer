import type {
    ReleaseInsights,
    ReleaseInsightsCsv,
} from '@deployer/bff-contracts'

const HEADER = 'at,releases,rollbacks,successRate'

/**
 * The screen's own answer as CSV.
 *
 * ── WHY IT TAKES THE INSIGHTS, NOT THE RANGE ────────────────────────────────
 * A second query would be a second computation of one fact: a rounding or a window
 * that moved between the two calls would ship a file that disagrees with the chart.
 * Formatting the object the read returned keeps the export and the screen identical
 * by construction.
 *
 * A bucket with no rate is an EMPTY cell, not `0`: the file must say "unknown", the
 * same way the chart does. No totals row — the series is the file.
 */
export function releaseInsightsCsvOf(
    insights: ReleaseInsights
): ReleaseInsightsCsv {
    const rows = insights.series.map((bucket) =>
        [
            bucket.at,
            String(bucket.releases),
            String(bucket.rollbacks),
            bucket.successRate === null ? '' : String(bucket.successRate),
        ].join(',')
    )
    return {
        filename: `releases-insights-${insights.range}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: `${[HEADER, ...rows].join('\n')}\n`,
        rows: rows.length,
    }
}
