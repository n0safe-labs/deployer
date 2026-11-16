'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { PageHeader, ScopeLabel, TableSkeleton } from '@/components/dashboard'
import {
    useApplicationMetrics,
    useDatabaseMetrics,
    useDeploymentMetrics,
    useDeploymentUsage,
    useRealTimeMetrics,
    useReportList,
    useServiceHealth,
} from '@/domains/analytics/hooks'
import type { Granularity, TimeRange } from '@/domains/analytics/types'
import { DashboardAnalytics } from '@/routes'

import { InlineError } from '../projects/_components/workload/WorkloadStates'

import { DataSourceBadge, NotRecordedNotice } from './_components/card-states'
import { DeploymentActivityCard } from './_components/deployment-activity-card'
import { DeploymentReportsCard } from './_components/deployment-reports-card'
import { ResourceSnapshotCard } from './_components/resource-snapshot-card'
import { ServiceHealthCard } from './_components/service-health-card'
import { TelemetryCard } from './_components/telemetry-card'
import { selectAnalyticsCardState } from './_utils/history-state'
import {
    allowedGranularities,
    bucketLabel,
    coerceGranularity,
    TIME_RANGE_LABELS,
    usageRangeFor,
} from './_utils/range'

const GRANULARITY_LABELS: Record<Granularity, string> = {
    minute: 'Per minute',
    hour: 'Per hour',
    day: 'Per day',
}

/**
 * Analytics — what the platform is doing now (resources, service health) and
 * what it did over a range (deployments). The range and bucket size apply to the
 * deployment cards only; resources are a live reading.
 */
function AnalyticsPage() {
    const [timeRange, setTimeRange] = useState<TimeRange>('1d')
    const [requestedGranularity, setGranularity] = useState<Granularity>('hour')
    const granularity = coerceGranularity(timeRange, requestedGranularity)
    const usage = usageRangeFor(timeRange)

    const realTime = useRealTimeMetrics()
    const deploymentMetrics = useDeploymentMetrics(timeRange, granularity)
    const serviceHealth = useServiceHealth()
    const deploymentUsage = useDeploymentUsage(usage.range)
    const reports = useReportList()
    const applicationMetrics = useApplicationMetrics(timeRange, granularity)
    const databaseMetrics = useDatabaseMetrics(timeRange, granularity)

    const refreshAll = () => {
        void realTime.refetch()
        void deploymentMetrics.refetch()
        void serviceHealth.refetch()
        void deploymentUsage.refetch()
        void reports.refetch()
        void applicationMetrics.refetch()
        void databaseMetrics.refetch()
    }
    const isRefreshing =
        realTime.isFetching ||
        deploymentMetrics.isFetching ||
        serviceHealth.isFetching ||
        deploymentUsage.isFetching ||
        reports.isFetching ||
        applicationMetrics.isFetching ||
        databaseMetrics.isFetching

    const rt = realTime.data
    const buckets = useMemo(
        () =>
            (deploymentMetrics.data?.data ?? []).map((d) => ({
                label: bucketLabel(d.timestamp, granularity, timeRange),
                deployments: d.deploymentsCount,
                rollbacks: d.rollbackCount,
            })),
        [deploymentMetrics.data, granularity, timeRange]
    )
    const summary = deploymentUsage.data?.summary
    const usageState = selectAnalyticsCardState({
        loading: deploymentUsage.isPending,
        error: deploymentUsage.isError,
        dataSource: deploymentUsage.data?.dataSource,
        hasData: (summary?.totalDeployments ?? 0) > 0,
    })
    const usageLabel = usage.exact
        ? TIME_RANGE_LABELS[timeRange]
        : `${TIME_RANGE_LABELS[usage.range]} (shortest window available for this summary)`

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Platform"
                title="Analytics"
                badge={<ScopeLabel scope="node" />}
                description="Live resource use on the node serving this console, service health, and deployment activity over the range you pick. Range and bucket size apply to the deployment cards."
                actions={
                    <>
                        <Select
                            value={timeRange}
                            onValueChange={(v) => {
                                setTimeRange(v as TimeRange)
                            }}
                        >
                            <SelectTrigger
                                className="w-40"
                                aria-label="Time range for deployment data"
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {Object.entries(TIME_RANGE_LABELS).map(
                                    ([key, label]) => (
                                        <SelectItem key={key} value={key}>
                                            {label}
                                        </SelectItem>
                                    )
                                )}
                            </SelectContent>
                        </Select>
                        <Select
                            value={granularity}
                            onValueChange={(v) => {
                                setGranularity(v as Granularity)
                            }}
                        >
                            <SelectTrigger
                                className="w-32"
                                aria-label="Bucket size"
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {allowedGranularities(timeRange).map((g) => (
                                    <SelectItem key={g} value={g}>
                                        {GRANULARITY_LABELS[g]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={refreshAll}
                            aria-label="Refresh analytics"
                        >
                            <RefreshCw
                                className={`mr-1.5 size-4 ${isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
                            />
                            Refresh
                        </Button>
                    </>
                }
            />

            <ResourceSnapshotCard
                loading={realTime.isPending}
                error={realTime.isError}
                onRetry={() => {
                    void realTime.refetch()
                }}
                reading={
                    rt
                        ? {
                              cpu: rt.system.cpu,
                              memory: rt.system.memory,
                              disk: rt.system.disk,
                              inbound: rt.system.network.inbound,
                              outbound: rt.system.network.outbound,
                              dataSource: rt.dataSource,
                              timestamp: rt.timestamp,
                          }
                        : undefined
                }
            />

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <DeploymentActivityCard
                    buckets={buckets}
                    source={deploymentMetrics.data?.dataSource}
                    rangeLabel={TIME_RANGE_LABELS[timeRange]}
                    loading={deploymentMetrics.isPending}
                    error={deploymentMetrics.isError}
                    onRetry={() => {
                        void deploymentMetrics.refetch()
                    }}
                />
                <ServiceHealthCard
                    rows={(serviceHealth.data?.data ?? []).map((s) => ({
                        serviceName: s.serviceName,
                        status: s.status,
                        uptime: s.uptime,
                    }))}
                    source={serviceHealth.data?.dataSource}
                    loading={serviceHealth.isPending}
                    error={serviceHealth.isError}
                    onRetry={() => {
                        void serviceHealth.refetch()
                    }}
                />
            </div>

            <Card>
                <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                    <div>
                        <CardTitle className="text-base">
                            Deployment summary
                        </CardTitle>
                        <CardDescription>
                            Aggregated over {usageLabel}. Source and window come
                            from the deployments recorded by this platform.
                        </CardDescription>
                    </div>
                    <DataSourceBadge
                        source={
                            usageState === 'data' || usageState === 'empty'
                                ? 'deployments'
                                : undefined
                        }
                    />
                </CardHeader>
                <CardContent>
                    {usageState === 'error' ? (
                        <InlineError
                            title="The deployment summary could not be loaded"
                            error={
                                deploymentUsage.isError
                                    ? deploymentUsage.error
                                    : null
                            }
                            onRetry={() => {
                                void deploymentUsage.refetch()
                            }}
                        />
                    ) : usageState === 'loading' ? (
                        <TableSkeleton
                            rows={1}
                            columns={4}
                            label="Loading the deployment summary"
                        />
                    ) : usageState === 'not-recorded' ? (
                        <div className="text-muted-foreground text-sm">
                            <NotRecordedNotice willAppear="totals, success rate, average deploy time and the most active project appear for the selected window." />
                        </div>
                    ) : usageState === 'empty' || summary === undefined ? (
                        <p className="text-muted-foreground text-sm">
                            No deployments in this window, so there are no rates
                            or durations to report.
                        </p>
                    ) : (
                        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
                            <div>
                                <dt className="text-muted-foreground text-xs">
                                    Deployments
                                </dt>
                                <dd className="text-lg font-semibold tabular-nums">
                                    {summary.totalDeployments}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground text-xs">
                                    Success rate
                                </dt>
                                <dd className="text-lg font-semibold tabular-nums">
                                    {summary.successRate}%
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground text-xs">
                                    Average deploy time
                                </dt>
                                <dd className="text-lg font-semibold tabular-nums">
                                    {summary.averageDeployTime > 0
                                        ? `${String(Math.round(summary.averageDeployTime / 1000))} s`
                                        : '—'}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground text-xs">
                                    Most active project
                                </dt>
                                <dd className="truncate text-lg font-semibold">
                                    {summary.mostActiveProjects[0]
                                        ?.projectName ?? '—'}
                                </dd>
                            </div>
                        </dl>
                    )}
                </CardContent>
            </Card>

            <TelemetryCard
                application={
                    applicationMetrics.data === undefined
                        ? undefined
                        : {
                              dataSource: applicationMetrics.data.dataSource,
                              points: applicationMetrics.data.data.length,
                          }
                }
                database={
                    databaseMetrics.data === undefined
                        ? undefined
                        : {
                              dataSource: databaseMetrics.data.dataSource,
                              points: databaseMetrics.data.data.length,
                          }
                }
                loading={
                    applicationMetrics.isPending || databaseMetrics.isPending
                }
                error={applicationMetrics.isError || databaseMetrics.isError}
                onRetry={() => {
                    void applicationMetrics.refetch()
                    void databaseMetrics.refetch()
                }}
            />

            <DeploymentReportsCard
                rows={reports.data?.data ?? []}
                loading={reports.isPending}
                error={reports.isError}
                onRetry={() => {
                    void reports.refetch()
                }}
            />
        </div>
    )
}

export default DashboardAnalytics.Route(AnalyticsPage)
