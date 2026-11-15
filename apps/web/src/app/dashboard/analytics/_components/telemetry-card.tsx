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

export interface TelemetryPoint {
    dataSource?: string | undefined
    points: number
}

function TelemetryRow({
    label,
    willAppear,
    telemetry,
    loading,
    error,
}: {
    label: string
    willAppear: string
    telemetry: TelemetryPoint | undefined
    loading: boolean
    error: boolean
}) {
    const state = selectAnalyticsCardState({
        loading,
        error,
        dataSource: telemetry?.dataSource,
        hasData: (telemetry?.points ?? 0) > 0,
    })
    return (
        <div className="space-y-1 rounded-lg border p-3">
            <p className="text-sm font-medium">{label}</p>
            {state === 'not-recorded' ? (
                <div className="text-muted-foreground text-sm">
                    <NotRecordedNotice willAppear={willAppear} />
                </div>
            ) : state === 'loading' ? (
                <p className="text-muted-foreground text-sm">
                    Reading telemetry…
                </p>
            ) : state === 'error' ? (
                <p className="text-muted-foreground text-sm">
                    The telemetry read failed.
                </p>
            ) : state === 'empty' ? (
                <p className="text-muted-foreground text-sm">
                    Recorded, but no points in this window.
                </p>
            ) : (
                <p className="text-muted-foreground text-sm tabular-nums">
                    {telemetry?.points} points recorded in this window.
                </p>
            )}
        </div>
    )
}

/**
 * Application (APM) and database metrics have no collector in this platform, so the
 * API returns `dataSource: 'unavailable'` and no points. The card says so instead of
 * drawing a flat zero line, which would read as "healthy".
 */
export function TelemetryCard({
    application,
    database,
    loading,
    error,
    onRetry,
}: {
    application: TelemetryPoint | undefined
    database: TelemetryPoint | undefined
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const source =
        application?.dataSource === database?.dataSource
            ? application?.dataSource
            : undefined
    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="text-base">
                        Application &amp; database telemetry
                    </CardTitle>
                    <CardDescription>
                        Request, error and database metrics need a collector.
                        Until one is connected, these are reported as not
                        recorded rather than as zero.
                    </CardDescription>
                </div>
                <DataSourceBadge source={source} />
            </CardHeader>
            <CardContent>
                <CardBody
                    loading={loading}
                    error={error}
                    onRetry={onRetry}
                    empty={false}
                    height="h-40"
                    emptyText=""
                >
                    <div className="grid gap-3 md:grid-cols-2">
                        <TelemetryRow
                            label="Application (APM)"
                            willAppear="request counts, error rate and response times appear for the selected range."
                            telemetry={application}
                            loading={loading}
                            error={error}
                        />
                        <TelemetryRow
                            label="Database"
                            willAppear="connections, slow queries and cache hit ratio appear for the selected range."
                            telemetry={database}
                            loading={loading}
                            error={error}
                        />
                    </div>
                </CardBody>
            </CardContent>
        </Card>
    )
}
