import type { CompareMode } from '@/domains/analytics/types'
import { formatNumber, formatPercent } from '@/lib/format'

import { summarizeDeployments } from '../../projects/_utils/workload'

import { compareToPrevious } from './compare'

import type { RunMarkerSource } from './markers'

const plural = (n: number, one: string, many: string): string =>
    `${formatNumber(n)} ${n === 1 ? one : many}`

/**
 * The window's one reading, as a sentence: runs, success rate, rollbacks and a
 * delta when — and only when — the payload carried the previous window.
 *
 * The success rate is withheld below five finished runs ("a rate over four
 * runs" is noise, not evidence), it counts finished runs the same way
 * `/deployments` summarizes them, and a zero baseline says "no runs in the
 * previous period" instead of a fabricated −100% (`wave-4/13` §3, D1).
 */
export function readingOf({
    total,
    rollbacks,
    runs,
    compare,
    previousRuns,
    rangeLabel,
    bucketWords,
}: {
    total: number
    rollbacks: number
    runs: readonly RunMarkerSource[]
    compare: CompareMode
    /** Runs in the preceding equal-length window; absent when not asked for. */
    previousRuns: number | undefined
    rangeLabel: string
    bucketWords: string
}): string {
    const summary = summarizeDeployments(runs)
    const finished = summary.success + summary.failed
    const rate =
        finished >= 5 && summary.successRate !== null
            ? `${formatPercent(summary.successRate, { scale: 'percent' })} success of ${plural(finished, 'finished run', 'finished runs')}`
            : finished === 0
              ? 'no finished runs'
              : `${plural(finished, 'finished run', 'finished runs')} — too few for a rate`

    const parts = [
        plural(total, 'run', 'runs'),
        rate,
        plural(rollbacks, 'rollback', 'rollbacks'),
    ]

    if (compare !== 'none' && previousRuns !== undefined) {
        const delta = compareToPrevious(total, previousRuns)
        parts.push(
            delta.kind === 'no-prior'
                ? 'no runs in the previous period'
                : delta.kind === 'unchanged'
                  ? `unchanged vs the previous period (${plural(previousRuns, 'run', 'runs')})`
                  : `${delta.direction} ${formatPercent(delta.percent, { scale: 'percent' })} vs the previous period (${plural(previousRuns, 'run', 'runs')})`
        )
    }

    parts.push(`${rangeLabel}, per ${bucketWords}, UTC`)
    return parts.join(' · ')
}
