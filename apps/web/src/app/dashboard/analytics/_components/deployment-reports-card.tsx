'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { RelativeTime } from '../../_components/relative-time'
import { selectAnalyticsCardState } from '../_utils/history-state'

import { CardBody, DataSourceBadge } from './card-states'

export interface DeploymentReportRow {
    id: string
    name: string
    status: string
    generatedAt?: string | Date | undefined
    period: { start: string | Date; end: string | Date }
    format: string
    size?: number | undefined
}

const day = (value: string | Date): string =>
    new Date(value).toISOString().slice(0, 10)

/**
 * Generated usage reports. The list is the only report surface the API exposes a
 * read for, so an empty list means none were generated — not that history is
 * missing — and the card says which fields a row will carry.
 */
export function DeploymentReportsCard({
    rows,
    loading,
    error,
    onRetry,
}: {
    rows: DeploymentReportRow[]
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const state = selectAnalyticsCardState({
        loading,
        error,
        dataSource: loading ? undefined : 'reports',
        hasData: rows.length > 0,
    })
    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="text-base">
                        Deploy usage reports
                    </CardTitle>
                    <CardDescription>
                        Reports stored by the analytics service. Each row names
                        the period it covers, its format and its generation
                        status.
                    </CardDescription>
                </div>
                <DataSourceBadge
                    source={
                        state === 'data' || state === 'empty'
                            ? 'reports'
                            : undefined
                    }
                />
            </CardHeader>
            <CardContent>
                <CardBody
                    loading={state === 'loading'}
                    error={state === 'error'}
                    onRetry={onRetry}
                    empty={state === 'empty' || state === 'not-recorded'}
                    height="h-40"
                    emptyText="No usage reports have been generated yet. Once one is, its period, format, size and status appear here."
                    emptyAction={
                        <Button size="sm" variant="outline" onClick={onRetry}>
                            Check again
                        </Button>
                    }
                >
                    <ul className="divide-border/50 divide-y">
                        {rows.map((row) => (
                            <li
                                key={row.id}
                                className="flex flex-wrap items-center justify-between gap-2 py-2"
                            >
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-medium">
                                        {row.name}
                                    </p>
                                    <p className="text-muted-foreground text-xs tabular-nums">
                                        {day(row.period.start)} →{' '}
                                        {day(row.period.end)} · {row.format}
                                        {row.size === undefined
                                            ? ''
                                            : ` · ${String(row.size)} B`}
                                    </p>
                                </div>
                                <span className="flex shrink-0 items-center gap-2">
                                    {row.generatedAt === undefined ? null : (
                                        <span className="text-muted-foreground text-xs">
                                            <RelativeTime
                                                value={row.generatedAt}
                                            />
                                        </span>
                                    )}
                                    <Badge variant="outline">
                                        {row.status}
                                    </Badge>
                                </span>
                            </li>
                        ))}
                    </ul>
                </CardBody>
            </CardContent>
        </Card>
    )
}
