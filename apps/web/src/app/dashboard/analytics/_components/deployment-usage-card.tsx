'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { StatStrip, StatStripItem } from '@/components/dashboard'
import { AuthDashboardProjects } from '@/routes'

import { selectAnalyticsCardState } from '../_utils/history-state'

import { CardBody, DataSourceBadge, NotRecordedNotice } from './card-states'
import { LiveStreamStatus } from './live-stream'

import type { LiveQueryState } from '../_utils/history-state'

export interface DeploymentUsageDay {
    date: string | Date
    deployments: number
    successes: number
    failures: number
    rollbacks: number
    averageDuration: number
}

export interface DeploymentUsageSummary {
    totalDeployments: number
    successRate: number
    averageDeployTime: number
    mostActiveProjects: readonly {
        projectId: string
        projectName: string
        deploymentCount: number
    }[]
}

const seconds = (milliseconds: number): string =>
    Number.isFinite(milliseconds) && milliseconds > 0
        ? `${(milliseconds / 1000).toFixed(1)} s`
        : '—'

const day = (value: string | Date): string => {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? '—' : date.toISOString().slice(0, 10)
}

export function DeploymentUsageCard({
    data,
    summary,
    dataSource,
    rangeLabel,
    query,
    loading,
    error,
    onRetry,
}: {
    data: readonly DeploymentUsageDay[]
    summary: DeploymentUsageSummary | undefined
    dataSource: string | undefined
    rangeLabel: string
    query: LiveQueryState
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const state = selectAnalyticsCardState({
        loading,
        error,
        dataSource,
        hasData: (summary?.totalDeployments ?? 0) > 0 || data.length > 0,
    })
    const notRecorded = state === 'not-recorded'
    const topProject = summary?.mostActiveProjects[0]

    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="text-base">
                        Deployment usage
                    </CardTitle>
                    <CardDescription>
                        Per-day deployment counts and outcomes · {rangeLabel} ·
                        usage buckets are daily
                    </CardDescription>
                </div>
                <DataSourceBadge source={dataSource} />
            </CardHeader>
            <CardContent>
                <CardBody
                    loading={state === 'loading'}
                    error={state === 'error'}
                    onRetry={onRetry}
                    empty={state === 'empty' || notRecorded}
                    height="h-64"
                    emptyText={
                        notRecorded ? (
                            <NotRecordedNotice willAppear="daily deployments, successes, failures and rollbacks appear for the range you pick." />
                        ) : (
                            'No deployments were recorded in this range. Deploy a service, or pick a longer range.'
                        )
                    }
                    emptyAction={
                        notRecorded ? undefined : (
                            <Button asChild size="sm" variant="outline">
                                <AuthDashboardProjects.Link>
                                    Go to projects
                                </AuthDashboardProjects.Link>
                            </Button>
                        )
                    }
                >
                    <StatStrip
                        bare
                        label="Deployment usage summary"
                        className="mb-3"
                    >
                        <StatStripItem
                            label="Deployments"
                            value={summary?.totalDeployments ?? '—'}
                        />
                        <StatStripItem
                            label="Success"
                            value={
                                summary === undefined
                                    ? '—'
                                    : `${String(summary.successRate)}%`
                            }
                        />
                        <StatStripItem
                            label="Average time"
                            value={seconds(summary?.averageDeployTime ?? 0)}
                        />
                        <StatStripItem
                            label="Top project"
                            value={topProject?.projectName ?? '—'}
                            hint={
                                topProject === undefined
                                    ? undefined
                                    : `${String(topProject.deploymentCount)} deploys`
                            }
                        />
                    </StatStrip>
                    {data.length === 0 ? (
                        <p className="text-muted-foreground text-xs">
                            No per-day rows were returned for this range; the
                            totals above cover the whole window.
                        </p>
                    ) : (
                        <ul className="divide-border/50 max-h-44 divide-y overflow-y-auto">
                            {data.map((row) => (
                                <li
                                    key={day(row.date)}
                                    className="flex items-center justify-between gap-3 py-1.5 text-sm"
                                >
                                    <span className="tabular-nums">
                                        {day(row.date)}
                                    </span>
                                    <span className="text-muted-foreground text-xs tabular-nums">
                                        {String(row.deployments)} deployed ·{' '}
                                        {String(row.successes)} ok ·{' '}
                                        {String(row.failures)} failed ·{' '}
                                        {String(row.rollbacks)} rolled back
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </CardBody>
                <LiveStreamStatus query={query} staleAfterMs={130_000} />
            </CardContent>
        </Card>
    )
}
