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
import { useDeploymentList } from '@/domains/deployment/hooks'
import { useServiceList } from '@/domains/service/hooks'

import { DeploymentActivityCard } from './_components/deployment-activity-card'
import { ServiceHealthCard } from './_components/service-health-card'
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

/** The deployments list has no date filter, so markers cover its newest page. */
const RUN_MARKER_LIMIT = 100

/**
 * `checks[0]` is named `health-probe` only when a probe was recorded; otherwise
 * the API reuses the latest deployment and `uptime` is a placeholder. Declared
 * over an optional array so a payload that omits `checks` is not a crash.
 */
const hasHealthProbe = (
    checks: readonly { name: string }[] | undefined
): boolean => checks?.[0]?.name === 'health-probe'

/**
 * Analytics — deployment activity over a range, service health now.
 *
 * `?range=` and `?compare=` live in the URL so a view can be linked, bookmarked
 * and restored with back/forward. The bucket is derived from the range (it has
 * exactly one readable answer per range) and printed instead of being offered as
 * a second selector that would duplicate the first.
 */
export function AnalyticsViewClient() {
    const searchParams = useSearchParams()
    const router = useRouter()
    const pathname = usePathname()

    const timeRange = coerceTimeRange(searchParams.get('range'))
    const compare = coerceCompare(searchParams.get('compare'))
    // The bucket is derived, not chosen: each range has one readable answer.
    const granularity = finestGranularity(timeRange)

    const setQuery = useCallback(
        (patch: Partial<Record<'range' | 'compare', string>>) => {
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
        compare
    )
    const serviceHealth = useServiceHealth()
    // Markers: the run that caused a spike. The list is newest-first and capped,
    // so anything older than its page is simply not marked (the card says so).
    const deploymentRuns = useDeploymentList({
        query: { limit: RUN_MARKER_LIMIT, offset: 0 },
    })
    const services = useServiceList({ query: { limit: 100, offset: 0 } })
    const now = useNow(60_000)

    const serviceNames = useMemo(
        () =>
            new Map(
                (services.data?.data ?? []).map((s) => [s.id, s.name] as const)
            ),
        [services.data]
    )

    const markers = useMemo(() => {
        // `useNow` is 0 until mount, so the server and first client paint agree.
        if (now <= 0) return []
        return planRunMarkers(
            deploymentRuns.data?.data ?? [],
            (serviceId) => serviceNames.get(serviceId) ?? '',
            { start: windowStart(timeRange, now), end: now }
        )
    }, [now, deploymentRuns.data, serviceNames, timeRange])

    const refreshAll = () => {
        void deploymentMetrics.refetch()
        void serviceHealth.refetch()
        void deploymentRuns.refetch()
    }
    const isRefreshing =
        deploymentMetrics.isFetching ||
        serviceHealth.isFetching ||
        deploymentRuns.isFetching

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
                    markersTruncated={
                        (deploymentRuns.data?.data.length ?? 0) >=
                        RUN_MARKER_LIMIT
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
