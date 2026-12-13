'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import type {
    ServiceObservabilityContainerMetrics,
    ServiceObservabilityMetricSample,
    ServiceObservabilitySample,
} from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    NotChecked,
    Panel,
    ReadError,
    Select,
    SkeletonCard,
    Sparkline,
    StatusMark,
    Time,
    listSources,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { MetricChart } from '@/components/charts/metric-chart'
import {
    aggregateMetricHistory,
    latestSamplesByContainer,
    useServiceMetrics,
} from '@/domains/service-config/hooks/observability-hooks'

const pct = (value: number) =>
    `${(Math.round(value * 10) / 10).toLocaleString('en-US')}%`
const kib = (value: number) =>
    `${Math.round(value).toLocaleString('en-US')} KiB`

type ReplicaRow = ServiceObservabilityContainerMetrics & {
    /** The newest live sample, else the read's fallback; null when neither has one. */
    live: ServiceObservabilitySample | null
}

function ReplicaState({
    status,
}: {
    status: ServiceObservabilityContainerMetrics['status']
}) {
    if (status === 'running') return <StatusMark tone="live" word="Running" />
    if (status === 'paused') return <StatusMark tone="idle" word="Paused" />
    if (status === 'restarting')
        return <StatusMark tone="motion" word="Restarting" />
    if (status === 'exited') return <StatusMark tone="fault" word="Exited" />
    if (status === 'dead') return <StatusMark tone="fault" word="Dead" />
    if (status === 'created') return <StatusMark tone="idle" word="Created" />
    return <StatusMark tone="idle" word="Unknown" />
}

function AggregateCard({
    label,
    value,
    hint,
    values,
    valuesLabel,
    tone = 'live',
}: {
    label: string
    value: string
    hint: string
    values: readonly number[]
    valuesLabel: string
    tone?: 'live' | 'idle'
}) {
    return (
        <div className="border-border min-w-0 rounded-lg border p-3">
            <p className="text-muted-foreground text-xs">{label}</p>
            <p className="font-display text-xl font-semibold tabular-nums">
                {value}
            </p>
            <p className="text-muted-foreground text-xs">{hint}</p>
            <Sparkline
                values={values}
                label={valuesLabel}
                tone={tone}
                area
                className="mt-2"
            />
        </div>
    )
}

function NetworkAggregate({
    aggregate,
    history,
}: {
    aggregate: ServiceObservabilitySample | null
    history: ReturnType<typeof aggregateMetricHistory>
}) {
    return (
        <div className="border-border min-w-0 rounded-lg border p-3">
            <p className="text-muted-foreground text-xs">Network</p>
            <p className="font-display text-xl font-semibold tabular-nums">
                {aggregate === null ? '—' : kib(aggregate.networkRxKb)}
            </p>
            <p className="text-muted-foreground text-xs">
                {aggregate === null
                    ? 'No sample yet'
                    : `Received · ${kib(aggregate.networkTxKb)} sent`}
            </p>
            <div className="mt-2 flex items-center gap-3">
                <Sparkline
                    values={history.networkIn}
                    label="Network received since this view opened"
                    tone="live"
                    area
                />
                <Sparkline
                    values={history.networkOut}
                    label="Network sent since this view opened"
                    tone="idle"
                />
            </div>
        </div>
    )
}

/** One replica's CPU over the live window, for the side-by-side comparison. */
function ReplicaComparison({
    replica,
    samples,
}: {
    replica: ServiceObservabilityContainerMetrics
    samples: readonly ServiceObservabilityMetricSample[]
}) {
    const history = useMemo(
        () =>
            aggregateMetricHistory(
                samples.filter((sample) => sample.containerId === replica.id)
            ),
        [samples, replica.id]
    )

    return (
        <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="truncate font-mono text-sm font-medium">
                    {replica.name}
                </p>
                <ReplicaState status={replica.status} />
            </div>
            <MetricChart
                title={`CPU and memory of ${replica.name} since this view opened`}
                times={history.times}
                series={[
                    {
                        id: 'cpu',
                        label: 'CPU',
                        values: history.cpu,
                        tone: 'live',
                    },
                    {
                        id: 'memory',
                        label: 'Memory',
                        values: history.memory,
                        tone: 'idle',
                    },
                ]}
                format={pct}
                filled={false}
            />
        </div>
    )
}

/**
 * This deployment's replicas: their state, the newest live sample each and the aggregate
 * across them. The runtime keeps no metric history, so every chart is explicitly the window
 * since this view opened — never a back-filled range.
 */
export function ReplicasPanel({
    serviceId,
    deploymentId,
    inFlight,
    revision,
}: {
    serviceId: string
    deploymentId: string
    inFlight: boolean
    /** Changes when the deployment settles; the read and stream are re-taken then. */
    revision: string
}) {
    const metrics = useServiceMetrics(serviceId, { deploymentId, revision })
    const snapshot = metrics.snapshot
    const [leftId, setLeftId] = useState('')
    const [rightId, setRightId] = useState('')

    const latestByContainer = useMemo(
        () => latestSamplesByContainer(metrics.samples),
        [metrics.samples]
    )

    const rows = useMemo<ReplicaRow[]>(
        () =>
            (snapshot?.containers ?? []).map((container) => ({
                ...container,
                live: latestByContainer.get(container.id) ?? container.sample,
            })),
        [snapshot, latestByContainer]
    )

    const running = rows.filter((row) => row.status === 'running').length
    const history = metrics.history
    const last = history.times.length - 1
    const liveAggregate: ServiceObservabilitySample | null =
        last >= 0
            ? {
                  at: history.times[last] ?? '',
                  cpu: history.cpu[last] ?? 0,
                  memory: history.memory[last] ?? 0,
                  networkRxKb: history.networkIn[last] ?? 0,
                  networkTxKb: history.networkOut[last] ?? 0,
                  ioReadKb: history.ioRead[last] ?? 0,
                  ioWriteKb: history.ioWrite[last] ?? 0,
              }
            : null
    const aggregate = liveAggregate ?? snapshot?.aggregate ?? null

    const left = rows.find((row) => row.id === leftId) ?? rows[0]
    const right =
        rows.find((row) => row.id === rightId && row.id !== left?.id) ??
        rows.find((row) => row.id !== left?.id)

    const columns: DataTableColumn<ReplicaRow>[] = [
        {
            id: 'name',
            header: 'Replica',
            primary: true,
            cell: (row) => (
                <span className="font-mono text-sm">{row.name}</span>
            ),
        },
        {
            id: 'state',
            header: 'State',
            cell: (row) => <ReplicaState status={row.status} />,
        },
        {
            id: 'cpu',
            header: 'CPU',
            align: 'end',
            cell: (row) => (
                <span className="tabular-nums">
                    {row.live === null ? '—' : pct(row.live.cpu)}
                </span>
            ),
        },
        {
            id: 'memory',
            header: 'Memory',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) => (
                <span className="tabular-nums">
                    {row.live === null ? '—' : pct(row.live.memory)}
                </span>
            ),
        },
        {
            id: 'network',
            header: 'Network rx / tx',
            align: 'end',
            hideBelow: 'md',
            cell: (row) => (
                <span className="tabular-nums">
                    {row.live === null
                        ? '—'
                        : `${kib(row.live.networkRxKb)} / ${kib(row.live.networkTxKb)}`}
                </span>
            ),
        },
        {
            id: 'restarts',
            header: 'Restarts',
            align: 'end',
            hideBelow: 'md',
            cell: (row) => (
                <span className="tabular-nums">{row.restartCount}</span>
            ),
        },
        {
            id: 'started',
            header: 'Started',
            align: 'end',
            hideBelow: 'lg',
            cell: (row) =>
                row.startedAt === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <Time value={row.startedAt} />
                ),
        },
    ]

    return (
        <Panel
            title="Replicas"
            meta={
                rows.length === 0
                    ? undefined
                    : `${String(running)}/${String(rows.length)} running`
            }
            description="One row per replica of this deployment, with its newest live sample."
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    {metrics.streaming ? (
                        <StatusMark tone="live" word="Streaming" />
                    ) : (
                        <StatusMark tone="idle" word="Not streaming" />
                    )}
                    <Button
                        variant="secondary"
                        size="sm"
                        loading={metrics.loading}
                        iconStart={<RefreshCw aria-hidden />}
                        onClick={() => {
                            metrics.refetch()
                        }}
                    >
                        Refresh
                    </Button>
                </div>
            }
        >
            <div className="border-border space-y-3 border-b p-4">
                <p className="text-muted-foreground text-xs">
                    Live window since this view opened; the runtime keeps no
                    history.
                </p>
                {metrics.error !== null ? (
                    <InlineAlert
                        tone="warn"
                        title={
                            metrics.retrying
                                ? 'Reconnecting to the metric stream'
                                : 'The metric stream stopped'
                        }
                        action={
                            <Button
                                size="sm"
                                onClick={() => {
                                    metrics.reconnect()
                                }}
                            >
                                Reconnect
                            </Button>
                        }
                    >
                        {metrics.error}
                        {metrics.retrying
                            ? ' Retrying with backoff…'
                            : ' Automatic retries stopped.'}
                    </InlineAlert>
                ) : null}
                {snapshot !== undefined && snapshot.notChecked.length > 0 ? (
                    <NotChecked
                        sources={snapshot.notChecked}
                        onRetry={metrics.refetch}
                    />
                ) : null}
                {snapshot !== undefined && snapshot.denied.length > 0 ? (
                    <InlineAlert
                        tone="warn"
                        title={`Not allowed to read: ${listSources(snapshot.denied)}`}
                    >
                        Values from these sources are missing, which is not the
                        same as zero.
                    </InlineAlert>
                ) : null}
            </div>

            {snapshot === undefined ? (
                metrics.loading ? (
                    <div className="p-4">
                        <SkeletonCard lines={6} />
                    </div>
                ) : (
                    <ReadError
                        what="this deployment’s replicas"
                        onRetry={metrics.refetch}
                    />
                )
            ) : (
                <>
                    {rows.length > 0 ? (
                        <div className="grid gap-3 p-4 sm:grid-cols-3">
                            <AggregateCard
                                label="CPU"
                                value={
                                    aggregate === null
                                        ? '—'
                                        : pct(aggregate.cpu)
                                }
                                hint={`Summed across ${String(rows.length)} replica${rows.length === 1 ? '' : 's'}`}
                                values={history.cpu}
                                valuesLabel="CPU use across the replicas since this view opened"
                            />
                            <AggregateCard
                                label="Memory"
                                value={
                                    aggregate === null
                                        ? '—'
                                        : pct(aggregate.memory)
                                }
                                hint="Mean share of each replica’s limit"
                                values={history.memory}
                                valuesLabel="Memory share across the replicas since this view opened"
                                tone="idle"
                            />
                            <NetworkAggregate
                                aggregate={aggregate}
                                history={history}
                            />
                        </div>
                    ) : null}

                    <DataTable
                        caption="Replicas of this deployment"
                        rows={rows}
                        getRowId={(row) => row.id}
                        columns={columns}
                        maxHeight="none"
                        empty={
                            <EmptyState
                                title={
                                    inFlight
                                        ? 'No replicas yet'
                                        : 'No replicas are linked to this deployment'
                                }
                                hint={
                                    snapshot.notChecked.includes('containers')
                                        ? 'The container inventory did not answer, so this is not the same as no replicas. Try Refresh.'
                                        : inFlight
                                          ? 'Replicas appear here as the deployment starts them.'
                                          : 'The runtime lists no container for this deployment. Its log may still explain why.'
                                }
                            />
                        }
                    />

                    {rows.length > 1 ? (
                        <div className="border-border space-y-3 border-t p-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h3 className="font-display text-lg font-semibold">
                                    Compare replicas
                                </h3>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Select
                                        aria-label="First replica to compare"
                                        className="w-52"
                                        value={left?.id ?? ''}
                                        onValueChange={setLeftId}
                                        options={rows.map((row) => ({
                                            value: row.id,
                                            label: row.name,
                                        }))}
                                    />
                                    <Select
                                        aria-label="Second replica to compare"
                                        className="w-52"
                                        value={right?.id ?? ''}
                                        onValueChange={setRightId}
                                        options={rows
                                            .filter(
                                                (row) => row.id !== left?.id
                                            )
                                            .map((row) => ({
                                                value: row.id,
                                                label: row.name,
                                            }))}
                                    />
                                </div>
                            </div>
                            {left !== undefined && right !== undefined ? (
                                <div className="grid gap-6 lg:grid-cols-2">
                                    <ReplicaComparison
                                        replica={left}
                                        samples={metrics.samples}
                                    />
                                    <ReplicaComparison
                                        replica={right}
                                        samples={metrics.samples}
                                    />
                                </div>
                            ) : null}
                        </div>
                    ) : rows.length === 1 ? (
                        <p className="text-muted-foreground border-border border-t px-4 py-3 text-sm">
                            Comparison needs two replicas; this deployment has
                            one.
                        </p>
                    ) : null}
                </>
            )}
        </Panel>
    )
}
