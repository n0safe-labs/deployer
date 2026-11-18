'use client'

import { RefreshCw } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { useMemo, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { PageHeader, ScopeLabel } from '@/components/dashboard'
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

import { DeploymentActivityCard } from './_components/deployment-activity-card'
import { DeploymentReportsPanel } from './reports-panel'
import { DeploymentUsageCard } from './_components/deployment-usage-card'
import { HostResourcesCard } from './_components/host-resources-card'
import { MetricSourceCard } from './_components/metric-source-card'
import { ServiceHealthCard } from './_components/service-health-card'
import { isFirstLoad } from './_utils/history-state'
import {
    allowedGranularities,
    bucketLabel,
    coerceGranularity,
    coerceTimeRange,
    deploymentUsageRange,
    TIME_RANGE_LABELS,
} from './_utils/range'

const GRANULARITY_LABELS: Record<Granularity, string> = {
    minute: 'Per minute',
    hour: 'Per hour',
    day: 'Per day',
}

/**
 * `checks[0]` is named `health-probe` only when a probe was recorded; otherwise
 * the API reuses the latest deployment and `uptime` is a placeholder. Declared
 * over an optional array so a payload that omits `checks` is not a crash.
 */
const hasHealthProbe = (
    checks: readonly { name: string }[] | undefined
): boolean => checks?.[0]?.name === 'health-probe'

/**
 * Analytics — live host resources and service health, deployment activity and
 * usage over a range, the telemetry the platform cannot measure yet, and the
 * stored usage reports.
 *
 * Every live read is an SSE stream: loading ends at the first value, not when a
 * `queryFn` resolves (it never does), and a value that stops arriving is shown
 * as a disconnected stream rather than a still "live" card.
 */
export function AnalyticsViewClient() {
    const searchParams = useSearchParams()
    const [timeRange, setTimeRange] = useState<TimeRange>(() =>
        coerceTimeRange(searchParams.get('range') ?? '7d')
    )
    const [requestedGranularity, setGranularity] = useState<Granularity>('hour')
    const granularity = coerceGranularity(timeRange, requestedGranularity)
    const usageRange = deploymentUsageRange(timeRange)

    const deploymentMetrics = useDeploymentMetrics(timeRange, granularity)
    const deploymentUsage = useDeploymentUsage(usageRange)
    const serviceHealth = useServiceHealth()
    const realtime = useRealTimeMetrics()
    const applicationMetrics = useApplicationMetrics(timeRange, granularity)
    const databaseMetrics = useDatabaseMetrics(timeRange, granularity)
    const reports = useReportList()

    const refreshAll = () => {
        void deploymentMetrics.refetch()
        void deploymentUsage.refetch()
        void serviceHealth.refetch()
        void realtime.refetch()
        void applicationMetrics.refetch()
        void databaseMetrics.refetch()
        void reports.refetch()
    }
    // `isFetching` stays true for the life of an SSE query, so it would spin forever.
    const isConnecting = [
        deploymentMetrics,
        deploymentUsage,
        serviceHealth,
        realtime,
        applicationMetrics,
        databaseMetrics,
    ].some(isFirstLoad)

    const buckets = useMemo(
        () =>
            (deploymentMetrics.data?.data ?? []).map((d) => ({
                label: bucketLabel(d.timestamp, granularity, timeRange),
                deployments: d.deploymentsCount,
                rollbacks: d.rollbackCount,
            })),
        [deploymentMetrics.data, granularity, timeRange]
    )

    const realtimeSystem =
        realtime.data !== undefined &&
        realtime.data.dataSource !== 'unavailable'
            ? realtime.data.system
            : undefined

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Platform"
                title="Analytics"
                badge={<ScopeLabel scope="mesh" />}
                description="Live host resources and service health, deployment activity and usage over the range you pick, and the usage reports stored by the platform."
                actions={
                    <>
                        <Select
                            value={timeRange}
                            onValueChange={(v) => {
                                setTimeRange(coerceTimeRange(v))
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
                                className={`mr-1.5 size-4 ${isConnecting ? 'animate-spin motion-reduce:animate-none' : ''}`}
                            />
                            Refresh
                        </Button>
                    </>
                }
            />

            <section aria-labelledby="analytics-runtime" className="space-y-3">
                <h2
                    id="analytics-runtime"
                    className="text-sm font-medium tracking-tight"
                >
                    Runtime
                </h2>
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <HostResourcesCard
                        system={realtimeSystem}
                        dataSource={realtime.data?.dataSource}
                        query={realtime}
                        loading={isFirstLoad(realtime)}
                        error={realtime.isError}
                        onRetry={() => {
                            void realtime.refetch()
                        }}
                    />
                    <ServiceHealthCard
                        rows={(serviceHealth.data?.data ?? []).map((s) => ({
                            serviceName: s.serviceName,
                            status: s.status,
                            // `0` is what the API returns when the uptime window
                            // has no samples: unknown, not "always down".
                            uptime:
                                hasHealthProbe(s.checks) && s.uptime > 0
                                    ? s.uptime
                                    : undefined,
                        }))}
                        source={serviceHealth.data?.dataSource}
                        loading={isFirstLoad(serviceHealth)}
                        error={serviceHealth.isError}
                        stream={serviceHealth}
                        onRetry={() => {
                            void serviceHealth.refetch()
                        }}
                    />
                </div>
            </section>

            <section
                aria-labelledby="analytics-deployments"
                className="space-y-3"
            >
                <h2
                    id="analytics-deployments"
                    className="text-sm font-medium tracking-tight"
                >
                    Deployments
                </h2>
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <DeploymentActivityCard
                        buckets={buckets}
                        source={deploymentMetrics.data?.dataSource}
                        rangeLabel={TIME_RANGE_LABELS[timeRange]}
                        loading={isFirstLoad(deploymentMetrics)}
                        error={deploymentMetrics.isError}
                        stream={deploymentMetrics}
                        onRetry={() => {
                            void deploymentMetrics.refetch()
                        }}
                    />
                    <DeploymentUsageCard
                        data={deploymentUsage.data?.data ?? []}
                        summary={deploymentUsage.data?.summary}
                        dataSource={deploymentUsage.data?.dataSource}
                        rangeLabel={TIME_RANGE_LABELS[usageRange]}
                        query={deploymentUsage}
                        loading={isFirstLoad(deploymentUsage)}
                        error={deploymentUsage.isError}
                        onRetry={() => {
                            void deploymentUsage.refetch()
                        }}
                    />
                </div>
            </section>

            <section
                aria-labelledby="analytics-telemetry-gaps"
                className="space-y-3"
            >
                <h2
                    id="analytics-telemetry-gaps"
                    className="text-sm font-medium tracking-tight"
                >
                    Telemetry
                </h2>
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <MetricSourceCard
                        title="Application telemetry"
                        description="Request counts, latency percentiles, throughput and error rate."
                        willAppear="request counts, p50/p95/p99 latency, throughput and error rate appear for the range."
                        dataSource={applicationMetrics.data?.dataSource}
                        pointCount={
                            applicationMetrics.data?.data.length ?? 0
                        }
                        loading={isFirstLoad(applicationMetrics)}
                        error={applicationMetrics.isError}
                        onRetry={() => {
                            void applicationMetrics.refetch()
                        }}
                    />
                    <MetricSourceCard
                        title="Database telemetry"
                        description="Connection pool use, slow and failed queries, cache hit ratio and deadlocks."
                        willAppear="connection counts, slow and failed queries, cache hit ratio and deadlocks appear for the range."
                        dataSource={databaseMetrics.data?.dataSource}
                        pointCount={databaseMetrics.data?.data.length ?? 0}
                        loading={isFirstLoad(databaseMetrics)}
                        error={databaseMetrics.isError}
                        onRetry={() => {
                            void databaseMetrics.refetch()
                        }}
                    />
                </div>
            </section>

            <DeploymentReportsPanel
                rows={reports.data?.data ?? []}
                loading={isFirstLoad(reports)}
                error={reports.isError}
                onRetry={() => {
                    void reports.refetch()
                }}
            />
        </div>
    )
}
