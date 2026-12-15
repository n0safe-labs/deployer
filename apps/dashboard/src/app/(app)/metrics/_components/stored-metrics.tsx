'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { MetricSeriesQuery } from '@deployer/bff-contracts'
import {
    Button,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    Skeleton,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { MetricSeriesChart } from '@/domains/platform-metrics/components/metric-series-chart'
import {
    useMetricCatalog,
    useMetricSeries,
    useMetricStoreStatus,
} from '@/domains/platform-metrics/hooks'
import { readErrorFacts } from '@/domains/platform-metrics/model'
import {
    RANGE_PRESETS,
    coverageWords,
    rangeOfPreset,
    rangePreset,
    retentionSourceWords,
    storeStatusWords,
    type RangePreset,
} from '@/domains/platform-metrics/models/observability.model'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

const RANGE_VALUES = RANGE_PRESETS.map((entry) => entry.value)

/** The panel's filters live in the URL so a stored view can be linked, not rebuilt. */
const STORED = {
    metric: param.string(),
    service: param.string(),
    range: param.oneOf<RangePreset>(RANGE_VALUES, '1h'),
}

const SOURCE_WORD = {
    raw: 'Raw samples',
    rollup: 'Rollups',
    none: 'No data',
} as const

/**
 * One metric from the stored sample/rollup tables.
 *
 * This panel asks two questions the live summary cannot answer: what did the
 * sampler actually store, and is the sampler alive at all? The coverage alert
 * and the heartbeat line below it are the honest answer — a quiet chart is not
 * a healthy collector, and a missing bucket is never drawn as a zero.
 */
export function StoredMetricsPanel() {
    const { state, set } = useUrlState(STORED)
    const catalog = useMetricCatalog()
    const store = useMetricStoreStatus()
    const [anchor, setAnchor] = useState(() => Date.now())

    const metrics = catalog.data?.metrics ?? []
    const services = catalog.data?.services ?? []
    const activeMetric =
        state.metric !== '' ? state.metric : (metrics[0]?.name ?? '')
    const preset = rangePreset(state.range)
    const window = rangeOfPreset(state.range, anchor)

    const input: MetricSeriesQuery | null =
        activeMetric === ''
            ? null
            : {
                  metric: activeMetric,
                  serviceId: state.service === '' ? null : state.service,
                  from: window.from,
                  to: window.to,
                  stepSeconds: preset.stepSeconds,
              }
    const series = useMetricSeries(input)
    const coverage =
        series.data === undefined
            ? null
            : coverageWords(
                  series.data.coverage,
                  series.data.returnedBuckets,
                  series.data.expectedBuckets
              )
    const retentionFrom = series.data?.retentionFrom

    function refresh() {
        setAnchor(Date.now())
        void catalog.refetch()
        void store.refetch()
    }

    return (
        <Panel
            title="Stored metrics"
            description="One metric from the sampler's store. The catalog spans platform and container metrics; a break in the line is a bucket with no sample, never a zero."
            meta={
                series.data === undefined ? undefined : (
                    <span className="flex flex-wrap items-center gap-x-2">
                        <span>{SOURCE_WORD[series.data.source]}</span>
                        <span aria-hidden>·</span>
                        <span>{String(series.data.stepSeconds)} s buckets</span>
                        <span aria-hidden>·</span>
                        <span>{coverage?.word}</span>
                    </span>
                )
            }
            actions={
                <Button
                    variant="quiet"
                    size="sm"
                    onClick={refresh}
                    loading={
                        catalog.isFetching ||
                        store.isFetching ||
                        series.isFetching
                    }
                >
                    <RefreshCw aria-hidden />
                    Refresh
                </Button>
            }
            padded
        >
            <div className="space-y-4">
                {store.data === undefined ? (
                    store.isError ? (
                        <InlineAlert tone="warn" title="Sampler status unknown">
                            The heartbeat could not be read, so “no data” cannot
                            be told apart from a stopped sampler.
                        </InlineAlert>
                    ) : null
                ) : (
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                        <StatusMark
                            tone={store.data.running ? 'live' : 'idle'}
                            word={
                                store.data.running
                                    ? 'Sampler running'
                                    : 'Sampler stopped'
                            }
                        />
                        <span className="text-muted-foreground">
                            {storeStatusWords(store.data)}
                        </span>
                    </p>
                )}
                {store.data?.configurationError ? (
                    <InlineAlert
                        tone="warn"
                        title="Metric retention policy needs attention"
                    >
                        {store.data.configurationError} The safe default window
                        is in use until the policy row is fixed.
                    </InlineAlert>
                ) : null}

                {catalog.isError && isForbiddenError(catalog.error) ? (
                    <EmptyState
                        title="You may not read the metric catalog"
                        hint="Reading stored metric history requires the analytics:read capability; retrying will not change it."
                    />
                ) : catalog.isError ? (
                    <ReadError
                        what="the metric catalog"
                        onRetry={() => {
                            void catalog.refetch()
                        }}
                        {...readErrorFacts(catalog.error)}
                    />
                ) : catalog.data === undefined ? (
                    <Skeleton className="h-52 w-full" />
                ) : metrics.length === 0 ? (
                    <EmptyState
                        title="No stored samples yet"
                        hint="No stored samples yet — the sampler starts writing on its first tick; there is no backfill."
                    />
                ) : (
                    <>
                        <div className="grid gap-3 sm:grid-cols-3">
                            <Field label="Service">
                                <Select
                                    value={
                                        state.service === ''
                                            ? 'all'
                                            : state.service
                                    }
                                    onValueChange={(value) => {
                                        set({
                                            service:
                                                value === 'all' ? '' : value,
                                        })
                                    }}
                                    options={[
                                        { value: 'all', label: 'All services' },
                                        ...services.map((service) => ({
                                            value: service.id,
                                            label: service.name,
                                        })),
                                    ]}
                                />
                            </Field>
                            <Field label="Metric">
                                <Select
                                    value={activeMetric}
                                    onValueChange={(value) => {
                                        set({ metric: value })
                                    }}
                                    options={metrics.map((entry) => ({
                                        value: entry.name,
                                        label: entry.name,
                                        description: `${entry.kind} · ${String(entry.seriesCount)} series`,
                                    }))}
                                />
                            </Field>
                            <Field label="Range">
                                <Select
                                    value={state.range}
                                    onValueChange={(value) => {
                                        set({
                                            range: value as RangePreset,
                                        })
                                    }}
                                    options={RANGE_PRESETS.map((entry) => ({
                                        value: entry.value,
                                        label: entry.label,
                                    }))}
                                />
                            </Field>
                        </div>

                        {coverage !== null && coverage.tone !== 'live' ? (
                            <InlineAlert
                                tone={
                                    coverage.tone === 'motion' ? 'info' : 'warn'
                                }
                                title={coverage.word}
                            >
                                {coverage.hint}
                            </InlineAlert>
                        ) : null}

                        {series.isError && isForbiddenError(series.error) ? (
                            <EmptyState
                                title="You may not read this series"
                                hint="Reading stored metric history requires the analytics:read capability; retrying will not change it."
                            />
                        ) : series.isError ? (
                            <ReadError
                                what="the stored series"
                                onRetry={() => {
                                    void series.refetch()
                                }}
                                {...readErrorFacts(series.error)}
                            />
                        ) : series.data === undefined ? (
                            <Skeleton className="h-52 w-full" />
                        ) : (
                            <MetricSeriesChart
                                title={`${activeMetric}${
                                    state.service === ''
                                        ? ''
                                        : `, ${services.find((service) => service.id === state.service)?.name ?? 'one service'}`
                                }, ${preset.label.toLowerCase()}`}
                                points={series.data.points}
                                aggregation={series.data.aggregation}
                                metric={activeMetric}
                            />
                        )}

                        <p className="text-muted-foreground text-xs">
                            {retentionFrom === null ||
                            retentionFrom === undefined ? (
                                'The store reports no retention start for this series.'
                            ) : (
                                <>
                                    Stored from <Time value={retentionFrom} />.
                                </>
                            )}{' '}
                            The sampler keeps{' '}
                            {store.data === undefined
                                ? 'a bounded raw window'
                                : `${String(store.data.rawRetentionHours)} h of raw samples (${retentionSourceWords(store.data.rawRetentionSource)}) and ${String(store.data.rollupRetentionDays)} d of rollups (${retentionSourceWords(store.data.rollupRetentionSource)})`}
                            .
                        </p>
                    </>
                )}
            </div>
        </Panel>
    )
}
