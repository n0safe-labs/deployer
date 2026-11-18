'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo } from 'react'
import { z } from 'zod'


import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { PageFrame } from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import {
    useDeploymentMetrics,
    useServiceHealth,
} from '@/domains/analytics/hooks'

import { DeploymentActivityCard } from './_components/deployment-activity-card'
import { ServiceHealthStrip } from './_components/service-health-strip'
import {
    GROUP_BY_LABELS,
    coerceGroupBy,
    foldBreakdown,
} from './_utils/breakdown'
import { ANALYTICS_HEADER } from './_utils/header'
import {
    COMPARE_LABELS,
    TIME_RANGES,
    TIME_RANGE_LABELS,
    bucketUnit,
    coerceCompare,
    coerceTimeRange,
    finestGranularity,
    widerRange,
} from './_utils/range'

/** The URL is the store: three params, each with one declared default. */
const QUERY = z.object({
    range: z.enum(TIME_RANGES).default('7d'),
    compare: z.enum(['none', 'previous']).default('none'),
    groupBy: z.enum(['none', 'service', 'project']).default('none'),
})

/**
 * Analytics — one reading over a range, one strip of what needs attention.
 *
 * `?range=` writes with `push` (back/forward restores the previous range);
 * `?compare=` and `?groupBy=` are filters and write in place. The bucket size is
 * derived from the range and printed, never offered as a fourth control.
 *
 * Compare and groupBy are passed to the producer, which returns `previous` and
 * `breakdown`; the page only states a delta the payload carried and only shows
 * a split the producer computed.
 */
export function AnalyticsViewClient() {
    const [params, setFilter] = useSafeQueryParamStatesFromZod(QUERY)
    // Same parsers, navigation history: a range change is a step back should undo.
    const [, setRange] = useSafeQueryParamStatesFromZod(QUERY, {
        history: 'push',
    })

    const range = params.range
    const compare = params.compare
    const groupBy = params.groupBy
    const granularity = finestGranularity(range)

    const deploymentMetrics = useDeploymentMetrics(
        range,
        granularity,
        undefined,
        compare,
        groupBy === 'none' ? undefined : groupBy
    )
    const serviceHealth = useServiceHealth()

    const buckets = deploymentMetrics.data?.data ?? []
    const runs = deploymentMetrics.data?.runs ?? []
    const breakdown = useMemo(
        () =>
            groupBy === 'none'
                ? []
                : foldBreakdown(deploymentMetrics.data?.breakdown ?? []),
        [deploymentMetrics.data, groupBy]
    )

    const refreshing = deploymentMetrics.isFetching || serviceHealth.isFetching
    const width = widerRange(range)

    return (
        <PageFrame
            {...ANALYTICS_HEADER}
            actions={
                <>
                    <span className="text-muted-foreground text-xs">
                        {deploymentMetrics.dataUpdatedAt > 0 ? (
                            <>
                                Updated{' '}
                                <Time iso={deploymentMetrics.dataUpdatedAt} />
                            </>
                        ) : (
                            'Not loaded yet'
                        )}
                    </span>
                    <Select
                        value={range}
                        onValueChange={(value) => {
                            setRange({ range: coerceTimeRange(value) })
                        }}
                    >
                        <SelectTrigger
                            className="w-40"
                            aria-label="Time range for deployment data"
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {TIME_RANGES.map((key) => (
                                <SelectItem key={key} value={key}>
                                    {TIME_RANGE_LABELS[key]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Select
                        value={compare}
                        onValueChange={(value) => {
                            setFilter({ compare: coerceCompare(value) })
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
                    <Select
                        value={groupBy}
                        onValueChange={(value) => {
                            setFilter({ groupBy: coerceGroupBy(value) })
                        }}
                    >
                        <SelectTrigger
                            className="w-40"
                            aria-label="Split deployments per service or project"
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
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            void deploymentMetrics.refetch()
                            void serviceHealth.refetch()
                        }}
                        disabled={refreshing}
                    >
                        <RefreshCw className="mr-1.5 size-4" aria-hidden />
                        {refreshing ? 'Refreshing…' : 'Refresh'}
                    </Button>
                </>
            }
        >
            <DeploymentActivityCard
                buckets={buckets}
                granularity={granularity}
                range={range}
                rangeLabel={TIME_RANGE_LABELS[range]}
                bucketWords={bucketUnit(granularity)}
                runs={runs}
                compare={compare}
                previousRuns={deploymentMetrics.data?.previous?.deploymentsCount}
                breakdown={breakdown}
                breakdownDimension={groupBy === 'none' ? undefined : groupBy}
                loading={deploymentMetrics.isPending}
                error={deploymentMetrics.isError}
                onRetry={() => {
                    void deploymentMetrics.refetch()
                }}
                onWiden={
                    width === undefined
                        ? undefined
                        : () => {
                              setRange({ range: width })
                          }
                }
            />
            <ServiceHealthStrip
                rows={(serviceHealth.data?.data ?? []).map((row) => ({
                    serviceName: row.serviceName,
                    status: row.status,
                    lastCheck: row.lastCheck,
                }))}
                loading={serviceHealth.isPending}
                error={serviceHealth.isError}
                onRetry={() => {
                    void serviceHealth.refetch()
                }}
            />
        </PageFrame>
    )
}
