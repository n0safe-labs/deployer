'use client'

import type {
    ServiceHealthAlerting,
    ServiceHealthContainer,
    ServiceHealthDeployment,
    ServiceHealthHistory,
    ServiceHealthHistoryPoint,
    ServiceHealthLastProbe,
    ServiceHealthUptime,
    ServiceHealthUptimeWindow,
    ServiceHealthView,
} from '@deployer/bff-contracts'
import {
    Badge,
    DataTable,
    DeploymentStatusMark,
    EmptyState,
    HealthStatusMark,
    InlineAlert,
    KeyValueList,
    NotChecked,
    Panel,
    ReadError,
    Section,
    SkeletonCard,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { MetricChart } from '@/components/charts/metric-chart'
import { useServiceHealth } from '@/domains/service-config/hooks/service-health-hooks'
import {
    alertingLabel,
    configuredLabel,
    httpStatusLabel,
    latencyLabel,
    latencySeries,
    nonHistorySources,
    probeCountLabel,
    recentProbes,
    uptimeTone,
    uptimeValueLabel,
} from '@/domains/service-config/models/service-health.model'

import { ServiceFrame } from '../_components/service-frame'

const NOT_SET = <span className="text-muted-foreground">Not set</span>

function seconds(value: number | null) {
    return value === null ? NOT_SET : `${String(value)} s`
}

const containerColumns: DataTableColumn<ServiceHealthContainer>[] = [
    {
        id: 'name',
        header: 'Container',
        primary: true,
        cell: (container) => (
            <span className="font-mono text-sm">{container.name}</span>
        ),
    },
    {
        id: 'status',
        header: 'Status',
        cell: (container) => <Badge>{container.status}</Badge>,
    },
    {
        id: 'health',
        header: 'Docker health',
        cell: (container) =>
            container.health === 'none' ? (
                <span className="text-muted-foreground">No check</span>
            ) : (
                <HealthStatusMark status={container.health} />
            ),
    },
    {
        id: 'restarts',
        header: 'Restarts',
        align: 'end',
        hideBelow: 'md',
        cell: (container) => container.restartCount,
    },
    {
        id: 'started',
        header: 'Started',
        hideBelow: 'lg',
        cell: (container) => <Time value={container.startedAt} />,
    },
]

const deploymentColumns: DataTableColumn<ServiceHealthDeployment>[] = [
    {
        id: 'at',
        header: 'When',
        primary: true,
        cell: (run) => <Time value={run.createdAt} />,
    },
    {
        id: 'status',
        header: 'Outcome',
        cell: (run) => <DeploymentStatusMark status={run.status} />,
    },
    {
        id: 'environment',
        header: 'Environment',
        hideBelow: 'md',
        cell: (run) => run.environment,
    },
    {
        id: 'completed',
        header: 'Completed',
        hideBelow: 'lg',
        cell: (run) => <Time value={run.completedAt} />,
    },
    {
        id: 'error',
        header: 'Failure',
        hideBelow: 'lg',
        cell: (run) =>
            run.errorMessage === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                <span className="text-sm">{run.errorMessage}</span>
            ),
    },
]

const probeColumns: DataTableColumn<ServiceHealthHistoryPoint>[] = [
    {
        id: 'at',
        header: 'When',
        primary: true,
        cell: (probe) => <Time value={probe.at} />,
    },
    {
        id: 'status',
        header: 'Status',
        cell: (probe) => <HealthStatusMark status={probe.status} />,
    },
    {
        id: 'latency',
        header: 'Latency',
        align: 'end',
        cell: (probe) => latencyLabel(probe.latencyMs),
    },
    {
        id: 'http',
        header: 'HTTP',
        align: 'end',
        cell: (probe) => httpStatusLabel(probe.httpStatus),
    },
]

function UptimeValue({ window }: { window: ServiceHealthUptimeWindow }) {
    return (
        <StatusMark tone={uptimeTone(window)} word={uptimeValueLabel(window)} />
    )
}

function Uptime({ uptime }: { uptime: ServiceHealthUptime | null }) {
    if (uptime === null) {
        return (
            <EmptyState
                title="Uptime is unavailable"
                hint="The probe history could not be read, so no window is measured."
            />
        )
    }
    return (
        <KeyValueList
            items={[
                {
                    label: '24 hours',
                    value: <UptimeValue window={uptime.day} />,
                },
                {
                    label: '7 days',
                    value: <UptimeValue window={uptime.week} />,
                },
                {
                    label: '30 days',
                    value: <UptimeValue window={uptime.month} />,
                },
            ]}
        />
    )
}

function LatestProbe({
    probe,
    historyStored,
}: {
    probe: ServiceHealthLastProbe | null
    historyStored: boolean
}) {
    if (!historyStored) {
        return (
            <EmptyState
                title="Latest probe is unavailable"
                hint="The probe store could not be read, so the last sample is unknown."
            />
        )
    }
    if (probe === null) {
        return (
            <EmptyState
                title="No probe recorded yet"
                hint="The probe runner records one sample per sweep; this tab never invents one."
            />
        )
    }
    return (
        <KeyValueList
            items={[
                {
                    label: 'Observed',
                    value: <Time value={probe.observedAt} />,
                },
                {
                    label: 'Status',
                    value: <HealthStatusMark status={probe.status} />,
                },
                {
                    label: 'Latency',
                    value: latencyLabel(probe.latencyMs),
                },
                {
                    label: 'HTTP status',
                    value: httpStatusLabel(probe.httpStatus),
                },
                {
                    label: 'Message',
                    value: probe.message,
                    hidden: probe.message === null,
                },
            ]}
        />
    )
}

function LatencyTrend({
    history,
    historyStored,
}: {
    history: ServiceHealthHistory | null
    historyStored: boolean
}) {
    if (!historyStored) {
        return (
            <EmptyState
                title="Latency history is unavailable"
                hint="The probe store could not be read, so there is no trend to draw."
            />
        )
    }

    const series = latencySeries(history)
    const samples = history?.points.length ?? 0
    const measured = series.values.length

    if (measured >= 2) {
        return (
            <MetricChart
                title="Probe latency, last 24 hours"
                series={[
                    {
                        id: 'latency',
                        label: 'Latency',
                        values: series.values,
                        tone: 'live',
                    },
                ]}
                times={series.times}
                format={(value) => `${String(Math.round(value))} ms`}
            />
        )
    }

    const hint =
        measured === 0
            ? samples === 0
                ? 'No probe was stored in the last 24 hours, so there is no trend to draw.'
                : `${probeCountLabel(samples)} recorded, but none carried a latency reading.`
            : `Only ${probeCountLabel(measured)} carried a latency reading; a trend needs at least 2.`

    return <EmptyState title="Not enough probes to draw a trend" hint={hint} />
}

function RecentProbes({
    history,
    historyStored,
}: {
    history: ServiceHealthHistory | null
    historyStored: boolean
}) {
    if (!historyStored) {
        return (
            <EmptyState
                title="Probe history is unavailable"
                hint="The probe store could not be read, so no samples are listed."
            />
        )
    }
    return (
        <DataTable
            caption="Recent probes of this service"
            rows={recentProbes(history)}
            getRowId={(probe) => probe.at}
            columns={probeColumns}
            maxHeight="none"
            empty={<EmptyState title="No probe recorded yet" />}
        />
    )
}

function ProbesPanel({
    historyStored,
    history,
    uptime,
    lastProbe,
}: {
    historyStored: boolean
    history: ServiceHealthHistory | null
    uptime: ServiceHealthUptime | null
    lastProbe: ServiceHealthLastProbe | null
}) {
    return (
        <Panel
            title="Probes"
            description="What the probe runner stored for this service: uptime windows, the latest probe and the recent samples."
            padded
        >
            <div className="space-y-6">
                <Section title="Uptime" as="h3">
                    <Uptime uptime={uptime} />
                </Section>
                <Section title="Latest probe" as="h3">
                    <LatestProbe
                        probe={lastProbe}
                        historyStored={historyStored}
                    />
                </Section>
                <Section title="Latency" as="h3">
                    <LatencyTrend
                        history={history}
                        historyStored={historyStored}
                    />
                </Section>
                <Section title="Recent probes" as="h3">
                    <RecentProbes
                        history={history}
                        historyStored={historyStored}
                    />
                </Section>
            </div>
        </Panel>
    )
}

function AlertsPanel({ alerting }: { alerting: ServiceHealthAlerting | null }) {
    return (
        <Panel
            title="Alerts"
            description="What the probe runner does when a check fails. The webhook URL and email address are never returned."
        >
            {alerting === null ? (
                <EmptyState
                    title="Alert configuration is not recorded for this service"
                    hint="The probe runner creates it on its first sweep; alerts off and no configuration are different states."
                />
            ) : (
                <div className="p-4">
                    <KeyValueList
                        items={[
                            {
                                label: 'Failure alerts',
                                value: alertingLabel(alerting),
                            },
                            {
                                label: 'Webhook',
                                value: configuredLabel(
                                    alerting.webhookConfigured
                                ),
                            },
                            {
                                label: 'Email',
                                value: configuredLabel(
                                    alerting.emailConfigured
                                ),
                            },
                            {
                                label: 'Last failure',
                                value:
                                    alerting.lastFailureAt === null ? (
                                        'None recorded'
                                    ) : (
                                        <Time value={alerting.lastFailureAt} />
                                    ),
                            },
                            {
                                label: 'Last recovery',
                                value:
                                    alerting.lastRecoveryAt === null ? (
                                        'None recorded'
                                    ) : (
                                        <Time value={alerting.lastRecoveryAt} />
                                    ),
                            },
                        ]}
                    />
                </div>
            )}
        </Panel>
    )
}

function HealthBody({
    view,
    retry,
}: {
    view: ServiceHealthView
    retry: () => void
}) {
    const { check } = view
    const notChecked = nonHistorySources(view.notChecked)
    const denied = nonHistorySources(view.denied)

    return (
        <div className="space-y-6">
            {denied.length > 0 ? (
                <InlineAlert
                    tone="warn"
                    title="Some of this service is not readable by you"
                >
                    The refused source is left out of the answer. Ask someone
                    with access to the service to see it.
                </InlineAlert>
            ) : null}
            <NotChecked sources={notChecked} onRetry={retry} />

            <Panel
                title="Health check"
                description="What the service declares. Unset fields keep the runner's default."
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Path',
                            value: check.path ?? NOT_SET,
                            mono: true,
                        },
                        { label: 'Method', value: check.method ?? NOT_SET },
                        { label: 'Scheme', value: check.scheme ?? NOT_SET },
                        { label: 'Host', value: check.host ?? NOT_SET },
                        {
                            label: 'Port',
                            value:
                                check.port === null
                                    ? 'The service port'
                                    : String(check.port),
                        },
                        {
                            label: 'Interval',
                            value: seconds(check.intervalSeconds),
                        },
                        {
                            label: 'Timeout',
                            value: seconds(check.timeoutSeconds),
                        },
                        {
                            label: 'Retries',
                            value:
                                check.retries === null
                                    ? NOT_SET
                                    : String(check.retries),
                        },
                        {
                            label: 'Start period',
                            value: seconds(check.startPeriodSeconds),
                        },
                        {
                            label: 'Expected status',
                            value:
                                check.expectedStatus === null
                                    ? 'Any 2xx'
                                    : String(check.expectedStatus),
                        },
                        {
                            label: 'Expected text',
                            value: check.expectedText ?? NOT_SET,
                        },
                        {
                            label: 'Command',
                            value: check.command ?? NOT_SET,
                            mono: true,
                        },
                    ]}
                />
            </Panel>

            {!view.historyStored ? (
                <InlineAlert
                    tone="info"
                    title="Check history could not be read"
                >
                    The probe store was unavailable, so uptime, the latest probe
                    and alert configuration are left out. The container and
                    deployment reads below were unaffected.
                </InlineAlert>
            ) : null}

            <ProbesPanel
                historyStored={view.historyStored}
                history={view.history}
                uptime={view.uptime}
                lastProbe={view.lastProbe}
            />

            <AlertsPanel alerting={view.alerting} />

            <Panel
                title="Containers"
                meta={String(view.containers.length)}
                description="What the runtime reports for this service's containers right now: status, Docker health, restarts and start time."
            >
                <DataTable
                    caption="Containers of this service"
                    rows={view.containers}
                    getRowId={(container) => container.id}
                    columns={containerColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No container reported"
                            hint="The service has no running container right now, or none was deployed yet."
                        />
                    }
                />
            </Panel>

            <Panel
                title="Recent deployments"
                meta={String(view.deployments.length)}
                description="The outcomes the runtime records for this service, newest first."
            >
                <DataTable
                    caption="Recent deployments of this service"
                    rows={view.deployments}
                    getRowId={(run) => run.id}
                    columns={deploymentColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No deployment recorded"
                            hint="Nothing has been deployed from this service yet."
                        />
                    }
                />
            </Panel>
        </div>
    )
}

function HealthView({ serviceId }: { serviceId: string }) {
    const query = useServiceHealth(serviceId)

    if (query.isPending) return <SkeletonCard lines={5} />
    if (query.isError) {
        return (
            <ReadError
                what="the health of this service"
                onRetry={() => void query.refetch()}
            />
        )
    }

    return <HealthBody view={query.data} retry={() => void query.refetch()} />
}

/** The service's health check as configured, what its containers report, and recent outcomes. */
export default function ServiceHealthPage() {
    return (
        <ServiceFrame>{({ id }) => <HealthView serviceId={id} />}</ServiceFrame>
    )
}
