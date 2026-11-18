'use client'

import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { selectAnalyticsCardState } from '../_utils/history-state'

import { CardBody, DataSourceBadge, NotRecordedNotice } from './card-states'

/**
 * A polled metric that has no collector behind it (application APM, Postgres
 * statistics). The procedure is still called: when a collector is connected the
 * card learns about it, but until then it states the gap instead of drawing a
 * zero-filled series that reads as "healthy and idle".
 */
export function MetricSourceCard({
    title,
    description,
    willAppear,
    dataSource,
    pointCount,
    loading,
    error,
    onRetry,
}: {
    title: string
    description: string
    willAppear: string
    dataSource: string | undefined
    pointCount: number
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const state = selectAnalyticsCardState({
        loading,
        error,
        dataSource,
        hasData: pointCount > 0,
    })
    const notRecorded = state === 'not-recorded'
    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="text-base">{title}</CardTitle>
                    <CardDescription>{description}</CardDescription>
                </div>
                <DataSourceBadge source={dataSource} />
            </CardHeader>
            <CardContent>
                <CardBody
                    loading={state === 'loading'}
                    error={state === 'error'}
                    onRetry={onRetry}
                    empty={state === 'empty' || notRecorded}
                    height="h-28"
                    emptyText={
                        notRecorded ? (
                            <NotRecordedNotice willAppear={willAppear} />
                        ) : (
                            'No points were recorded for this range.'
                        )
                    }
                >
                    <p className="text-muted-foreground text-sm">
                        {String(pointCount)} points recorded from{' '}
                        {dataSource ?? 'the platform'}.
                    </p>
                </CardBody>
            </CardContent>
        </Card>
    )
}
