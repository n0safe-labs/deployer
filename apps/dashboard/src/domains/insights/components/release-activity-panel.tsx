'use client'

import {
    EmptyState,
    NotChecked,
    Panel,
    ReadError,
    Skeleton,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { ReleasesInsights } from '@/routes'

import { useReleaseActivity } from '../hooks'
import { activitySummary, windowSuccessRate, type ActivityDay } from '../model'

const BAR_HEIGHT = 96

function dayWords(day: string): string {
    return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
    })
}

function barTitle(day: ActivityDay): string {
    if (day.total === 0) return `${dayWords(day.day)}: no deployments`
    return `${dayWords(day.day)}: ${String(day.total)} ${day.total === 1 ? 'deployment' : 'deployments'}`
}

/**
 * The last 14 days of releases, one column per day. The server's series carries one window-wide
 * success rate, not a per-day outcome split, so the columns show totals and the rate is stated
 * once below the chart. Plain divs, with the same numbers as a sentence for a screen reader and
 * a title on every column.
 */
export function ReleaseActivityPanel() {
    const { query, rows, unread, notChecked } = useReleaseActivity(14)
    const max = Math.max(1, ...rows.map((day) => day.total))
    const total = rows.reduce((sum, day) => sum + day.total, 0)
    const summary = activitySummary(rows)
    const rate = windowSuccessRate(query.data?.totals)

    return (
        <Panel
            title="Deployment activity"
            meta="14 days"
            actions={
                <AppLink
                    href={ReleasesInsights()}
                    className="text-primary text-sm font-medium hover:underline"
                >
                    Insights
                </AppLink>
            }
            padded
        >
            {query.isPending ? (
                <Skeleton className="h-28 w-full" />
            ) : unread ? (
                <ReadError
                    what="deployment activity"
                    onRetry={() => void query.refetch()}
                />
            ) : notChecked ? (
                <NotChecked
                    sources={['deployment history']}
                    onRetry={() => void query.refetch()}
                />
            ) : total === 0 ? (
                <EmptyState
                    title="No deployment in the last 14 days"
                    hint="Each day a service ships, a column appears here."
                />
            ) : (
                <figure className="space-y-3">
                    <div
                        role="img"
                        aria-label={summary}
                        className="border-border flex items-end gap-1 border-b pb-px"
                        style={{ height: BAR_HEIGHT }}
                    >
                        {rows.map((day) => {
                            const height =
                                day.total === 0
                                    ? 0
                                    : Math.max(
                                          4,
                                          (day.total / max) * BAR_HEIGHT
                                      )
                            return (
                                // Neutral fill: the column counts deployments, not outcomes.
                                <div
                                    key={day.day}
                                    title={barTitle(day)}
                                    className="bg-muted-foreground min-w-0 flex-1"
                                    style={{ height }}
                                />
                            )
                        })}
                    </div>
                    <div
                        className="text-muted-foreground flex justify-between text-xs"
                        aria-hidden
                    >
                        <span>{dayWords(rows[0]?.day ?? '')}</span>
                        <span>Today</span>
                    </div>
                    <figcaption className="text-muted-foreground space-y-1 text-sm">
                        <p>{summary}</p>
                        <p>
                            {rate === null
                                ? 'No finished deployment in the 30-day window.'
                                : `Success rate over the 30-day window: ${String(Math.round(rate))}%`}
                        </p>
                    </figcaption>
                </figure>
            )}
        </Panel>
    )
}
