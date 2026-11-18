'use client'

import { RefreshCw } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useMemo } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { Freshness, PageHeader, ScopeLabel } from '@/components/dashboard'
import { useNow } from '@/components/dashboard/use-now'
import {
    useDeploymentMetrics,
    useServiceHealth,
} from '@/domains/analytics/hooks'

import { DeploymentActivityCard } from './_components/deployment-activity-card'
import { ServiceHealthCard } from './_components/service-health-card'
import {
    coerceGroupBy,
    foldBreakdown,
    GROUP_BY_LABELS,
} from './_utils/breakdown'
import { planRunMarkers } from './_utils/markers'
import {
    bucketLabel,
    bucketUnit,
    COMPARE_LABELS,
    coerceCompare,
    coerceTimeRange,
    finestGranularity,
    TIME_RANGE_LABELS,
    windowStart,
} from './_utils/range'

/**
 * Analytics — deployment activity over a range, service health now.
 *
 * `?range=`, `?compare=` and `?groupBy=` live in the URL so a view can be linked,
 * bookmarked and restored with back/forward. The bucket is derived from the range
 * (it has exactly one readable answer per range) and printed instead of being
 * offered as a second selector that would duplicate the first.
 *
 * The marker lane is built from the SAME payload as the bars: the producer now
 * returns every run in the requested window with its outcome, so the lane can no
 * longer describe a different window (or be capped at the newest 100 runs).
 */
export function AnalyticsViewClient() {
    const searchParams = useSearchParams()
    const router = useRouter()
    const pathname = usePathname()

    const timeRange = coerceTimeRange(searchParams.get('range'))
    const compare = coerceCompare(searchParams.get('compare'))
    const groupBy = coerceGroupBy(searchParams.get('groupBy'))
    // The bucket is derived, not chosen: each range has one readable answer.
    const granularity = finestGranularity(timeRange)

    const setQuery = useCallback(
        (
            patch: Partial<
                Record<'range' | 'compare' | 'groupBy' | 'service', string>
            >
        ) => {
            const next = new URLSearchParams(searchParams.toString())
            for (const [key, value] of Object.entries(patch)) {
                if (value !== undefined) next.set(key, value)
            }
            const query = next.toString()
            router.replace(query === '' ? pathname : `${pathname}?${query}`, {
                scroll: false,
            })
        },
        [searchParams, router, pathname]
    )

    const deploymentMetrics = useDeploymentMetrics(
        timeRange,
        granularity,
        undefined,
        compare,
        groupBy === 'none' ? undefined : groupBy
    )
    const serviceHealth = useServiceHealth()
    const now = useNow(60_000)

    const markers = useMemo(() => {
        // `useNow` is 0 until mount, so the server and first client paint agree.
        if (now <= 0) return []
        return planRunMarkers(deploymentMetrics.data?.runs ?? [], {
            start: windowStart(timeRange, now),
            end: now,
        })
    }, [now, deploymentMetrics.data, timeRange])

    const breakdown = useMemo(
        () => foldBreakdown(deploymentMetrics.data?.breakdown ?? []),
        [deploymentMetrics.data]
    )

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
                description="Deployment activity over the range you pick — with the runs that caused each spike — and the current health of every service."
                actions={
                    <>
                        <Freshness
                            dataUpdatedAt={deploymentMetrics.dataUpdatedAt}
                        />
                        <Select
                            value={timeRange}
                            onValueChange={(v) => {
                                setQuery({ range: coerceTimeRange(v) })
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
                            value={groupBy}
                            onValueChange={(v) => {
                                setQuery({ groupBy: coerceGroupBy(v) })
                            }}
                        >
                            <SelectTrigger
                                className="w-40"
                                aria-label="Split the deployment activity"
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {Object.entries(GROUP_BY_LABELS).map(
                                    ([key, label]) => (
                                        <SelectItem key={key} value={key}>
                                            {label}
                                        </SelectItem>
                                    )
                                )}
                            </SelectContent>
                        </Select>
                        <Select
                            value={compare}
                            onValueChange={(v) => {
                                setQuery({ compare: coerceCompare(v) })
                            }}
                        >
                            <SelectTrigger
                                className="w-40"
                                aria-label="Compare with the previous period"
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {Object.entries(COMPARE_LABELS).map(
                                    ([key, label]) => (
                                        <SelectItem key={key} value={key}>
                                            {label}
                                        </SelectItem>
                                    )
                                )}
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
                    bucketWords={bucketUnit(granularity)}
                    compare={compare}
                    previousRuns={
                        deploymentMetrics.data?.previous?.deploymentsCount
                    }
                    markers={markers}
                    breakdown={groupBy === 'none' ? [] : breakdown}
                    breakdownLabel={
                        groupBy === 'none' ? undefined : GROUP_BY_LABELS[groupBy]
                    }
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
                        lastCheck: s.lastCheck,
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
