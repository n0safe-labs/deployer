'use client'

import { RefreshCw } from 'lucide-react'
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
    useDeploymentMetrics,
    useServiceHealth,
} from '@/domains/analytics/hooks'
import type { Granularity, TimeRange } from '@/domains/analytics/types'

import { DeploymentActivityCard } from './_components/deployment-activity-card'
import { ServiceHealthCard } from './_components/service-health-card'
import { DeploymentReportsPanel } from './reports-panel'
import {
    allowedGranularities,
    bucketLabel,
    coerceGranularity,
    coerceTimeRange,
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
 * Analytics — deployment activity over a range, service health now, and the
 * generated usage reports. The range lives in `?range=` so a view can be linked
 * and restored; the bucket size is local and coerced to a readable value for
 * that range.
 */
export function AnalyticsViewClient() {
    const [timeRange, setTimeRange] = useState<TimeRange>('7d')
    const [requestedGranularity, setGranularity] = useState<Granularity>('hour')
    const granularity = coerceGranularity(timeRange, requestedGranularity)

    const deploymentMetrics = useDeploymentMetrics(timeRange, granularity)
    const serviceHealth = useServiceHealth()

    const refreshAll = () => {
        void deploymentMetrics.refetch()
        void serviceHealth.refetch()
    }
    const isRefreshing =
        deploymentMetrics.isFetching || serviceHealth.isFetching

    const buckets = useMemo(
        () =>
            (deploymentMetrics.data?.data ?? []).map((d) => ({
                label: bucketLabel(d.timestamp, granularity, timeRange),
                deployments: d.deploymentsCount,
                rollbacks: d.rollbackCount,
            })),
        [deploymentMetrics.data, granularity, timeRange]
    )

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Platform"
                title="Analytics"
                badge={<ScopeLabel scope="mesh" />}
                description="Deployment activity over the range you pick, the current health of every service, and the usage reports stored by the platform."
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
                                className={`mr-1.5 size-4 ${isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
                            />
                            Refresh
                        </Button>
                    </>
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
                        uptime: hasHealthProbe(s.checks) ? s.uptime : undefined,
                    }))}
                    source={serviceHealth.data?.dataSource}
                    loading={serviceHealth.isPending}
                    error={serviceHealth.isError}
                    onRetry={() => {
                        void serviceHealth.refetch()
                    }}
                />
            </div>


        </div>
    )
}
