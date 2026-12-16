'use client'

import { useMemo } from 'react'

import type { ContainerConfig, FleetContainer } from '@deployer/bff-contracts'
import {
    EmptyState,
    InlineAlert,
    KeyValueList,
    MonoId,
    Panel,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import { MetricChart } from '@/components/charts/metric-chart'
import {
    useContainerMetricHistory,
    useContainerMetrics,
} from '@/domains/containers/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { ServicesServiceId } from '@/routes'

function MonoList({ items, empty }: { items: string[]; empty: string }) {
    if (items.length === 0)
        return <span className="text-muted-foreground">{empty}</span>
    return (
        <ul className="space-y-1 font-mono text-xs break-all">
            {items.map((item) => (
                <li key={item}>{item}</li>
            ))}
        </ul>
    )
}

function Metrics({ container }: { container: FleetContainer }) {
    const running = container.status === 'running'
    const { samples, error } = useContainerMetrics(container.id, running)
    const historyQuery = useContainerMetricHistory(container.id)
    const historySamples = historyQuery.data?.samples ?? []
    const series = useMemo(
        () => ({
            times: samples.map((sample) => sample.at),
            cpu: samples.map((sample) => sample.cpu),
            memory: samples.map((sample) => sample.memory),
        }),
        [samples]
    )
    const historySeries = useMemo(
        () => ({
            times: historySamples.map((sample) => sample.at),
            cpu: historySamples.map((sample) => sample.cpu),
            memory: historySamples.map((sample) => sample.memory),
        }),
        [historySamples]
    )
    return (
        <div className="space-y-6">
            <Panel
                title="Resource use"
                meta="Live, since this tab opened"
                padded
            >
                <div className="space-y-4">
                    {error !== null ? (
                        <InlineAlert
                            tone="warn"
                            title="Live metrics are unavailable"
                        >
                            <p>{error}</p>
                        </InlineAlert>
                    ) : !running ? (
                        <EmptyState
                            title="No samples while the container is stopped"
                            hint="Start the container to see its CPU and memory use."
                        />
                    ) : samples.length < 2 ? (
                        <EmptyState
                            title="Waiting for a sample"
                            hint="The engine samples running containers about twice a second."
                        />
                    ) : (
                        <div className="grid gap-6 lg:grid-cols-2">
                            <MetricChart
                                title="CPU use"
                                series={[
                                    {
                                        id: 'cpu',
                                        label: 'CPU',
                                        values: series.cpu,
                                        tone: 'live',
                                    },
                                ]}
                                times={series.times}
                                format={(value) =>
                                    `${String(Math.round(value))}%`
                                }
                                max={100}
                            />
                            <MetricChart
                                title="Memory use"
                                series={[
                                    {
                                        id: 'mem',
                                        label: 'Memory',
                                        values: series.memory,
                                        tone: 'idle',
                                    },
                                ]}
                                times={series.times}
                                format={(value) =>
                                    `${String(Math.round(value))}%`
                                }
                                max={100}
                            />
                        </div>
                    )}
                </div>
            </Panel>
            <Panel
                title="Metric history"
                meta={
                    historySamples.length > 0
                        ? `${String(historySamples.length)} persisted samples`
                        : 'Persisted on the runtime'
                }
                padded
            >
                {historyQuery.isError ? (
                    <InlineAlert
                        tone="warn"
                        title="Persisted metric history is unavailable"
                    >
                        <p>
                            {historyQuery.error instanceof Error
                                ? historyQuery.error.message
                                : String(historyQuery.error)}
                        </p>
                    </InlineAlert>
                ) : historyQuery.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Reading persisted samples…
                    </p>
                ) : historySamples.length < 2 ? (
                    <EmptyState
                        title="No persisted history yet"
                        hint="Samples are recorded while the runtime's metrics stream is collecting this container."
                    />
                ) : (
                    <div className="grid gap-6 lg:grid-cols-2">
                        <MetricChart
                            title="CPU history"
                            series={[
                                {
                                    id: 'cpu',
                                    label: 'CPU',
                                    values: historySeries.cpu,
                                    tone: 'live',
                                },
                            ]}
                            times={historySeries.times}
                            format={(value) => `${String(Math.round(value))}%`}
                            max={100}
                        />
                        <MetricChart
                            title="Memory history"
                            series={[
                                {
                                    id: 'mem',
                                    label: 'Memory',
                                    values: historySeries.memory,
                                    tone: 'idle',
                                },
                            ]}
                            times={historySeries.times}
                            format={(value) => `${String(Math.round(value))}%`}
                            max={100}
                        />
                    </div>
                )}
            </Panel>
        </div>
    )
}

function Configuration({
    config,
    configRead,
    configDenied,
}: {
    config: ContainerConfig | null
    configRead: boolean
    configDenied: boolean
}) {
    if (configDenied) {
        return (
            <InlineAlert
                tone="warn"
                title="Configuration is not available to you"
            >
                <p>The runtime refused the inspect read for this caller.</p>
            </InlineAlert>
        )
    }
    if (!configRead) {
        return (
            <InlineAlert tone="warn" title="Configuration not checked">
                <p>
                    The engine did not answer the inspect read. Nothing is shown
                    in its place.
                </p>
            </InlineAlert>
        )
    }
    if (config === null) {
        return (
            <EmptyState
                title="No configuration to show"
                hint="The engine returned no inspect detail for this container."
            />
        )
    }
    const command =
        config.command.join(' ') || config.entrypoint.join(' ') || '—'
    const settings: KeyValueItem[] = [
        { label: 'Command', value: command, mono: true },
        { label: 'Working directory', value: config.workingDir, mono: true },
        { label: 'User', value: config.user, mono: true },
        { label: 'Restart policy', value: config.restartPolicy },
        {
            label: 'Networks',
            value: (
                <MonoList
                    items={config.networks.map(
                        (network) =>
                            `${network.name}  ${network.ipv4 ?? network.ipv6 ?? 'no address'}`
                    )}
                    empty="No networks"
                />
            ),
        },
        {
            label: 'Mounts',
            value: (
                <MonoList
                    items={config.mounts.map(
                        (mount) =>
                            `${mount.source} -> ${mount.target} (${mount.mode ?? (mount.readOnly ? 'ro' : 'rw')})`
                    )}
                    empty="No mounts"
                />
            ),
        },
        {
            label: 'Labels',
            value: (
                <MonoList
                    items={Object.entries(config.labels).map(
                        ([key, value]) => `${key}=${value}`
                    )}
                    empty="No labels"
                />
            ),
        },
    ]
    return <KeyValueList items={settings} />
}

export function OverviewTab({
    container,
    config,
    configRead,
    configDenied,
}: {
    container: FleetContainer
    config: ContainerConfig | null
    configRead: boolean
    configDenied: boolean
}) {
    const facts: KeyValueItem[] = [
        { label: 'Container id', value: <MonoId value={container.id} /> },
        { label: 'Created', value: <Time value={container.createdAt} /> },
        {
            label: 'Started',
            value:
                container.startedAt === null ? null : (
                    <Time value={container.startedAt} />
                ),
        },
        { label: 'Restarts', value: String(container.restartCount) },
        {
            label: 'Ports',
            value: (
                <MonoList items={container.ports} empty="No published ports" />
            ),
        },
        {
            label: 'Deployment',
            value:
                container.managed && container.managedServiceId ? (
                    <AppLink
                        href={ServicesServiceId({
                            serviceId: container.managedServiceId,
                        })}
                        className="font-mono text-xs hover:underline"
                    >
                        {container.managedServiceId}
                    </AppLink>
                ) : (
                    'Not managed by a service'
                ),
        },
    ]

    return (
        <div className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="Container" padded>
                    <KeyValueList items={facts} />
                </Panel>
                <Panel title="Configuration" padded>
                    <Configuration
                        config={config}
                        configRead={configRead}
                        configDenied={configDenied}
                    />
                </Panel>
            </div>
            <Metrics container={container} />
        </div>
    )
}
