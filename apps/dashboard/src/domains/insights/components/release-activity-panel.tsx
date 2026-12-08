'use client'

import {
    EmptyState,
    NotChecked,
    Panel,
    ReadError,
    Skeleton,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'

import { useReleaseActivity } from '../hooks'
import { activitySummary, type ActivityDay } from '../model'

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
    const parts = [
        `${String(day.total)} ${day.total === 1 ? 'deployment' : 'deployments'}`,
    ]
    if (day.succeeded > 0) parts.push(`${String(day.succeeded)} live`)
    if (day.failed > 0) parts.push(`${String(day.failed)} failed`)
    if (day.open > 0) parts.push(`${String(day.open)} not finished`)
    return `${dayWords(day.day)}: ${parts.join(', ')}`
}

/**
 * The last 14 days of releases, one column per day: live below, failed above. Real data (the
 * release insights); the failed share is derived from each day's success rate. Plain divs, with
 * the same numbers as a sentence for a screen reader and a title on every column.
 */
export function ReleaseActivityPanel() {
    const { query, rows, unread, notChecked } = useReleaseActivity(14)
    const max = Math.max(1, ...rows.map((day) => day.total))
    const total = rows.reduce((sum, day) => sum + day.total, 0)
    const summary = activitySummary(rows)

    return (
        <Panel
            title="Deployment activity"
            meta="14 days"
            actions={
                <AppLink
                    href="/releases/insights"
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
                    hint="Each day a service ships, a column appears here: live deployments below, failed ones above."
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
                            const part = (count: number) =>
                                day.total === 0
                                    ? 0
                                    : (count / day.total) * height
                            return (
                                <div
                                    key={day.day}
                                    title={barTitle(day)}
                                    className="flex h-full min-w-0 flex-1 flex-col-reverse"
                                >
                                    <div
                                        className="bg-live w-full"
                                        style={{ height: part(day.succeeded) }}
                                    />
                                    <div
                                        className="bg-muted-foreground w-full"
                                        style={{ height: part(day.open) }}
                                    />
                                    <div
                                        className="bg-fault w-full"
                                        style={{ height: part(day.failed) }}
                                    />
                                </div>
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
                    <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                        <span className="inline-flex items-center gap-1.5">
                            <span
                                aria-hidden
                                className="bg-live inline-block size-2.5"
                            />
                            Live
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                            <span
                                aria-hidden
                                className="bg-fault inline-block size-2.5"
                            />
                            Failed
                        </span>
                        <span className="text-muted-foreground">{summary}</span>
                    </figcaption>
                </figure>
            )}
        </Panel>
    )
}
