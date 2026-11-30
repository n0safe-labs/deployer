'use client'

import { useMemo } from 'react'

import { MetricChart } from '@/components/charts/metric-chart'
import { configFor, type ContainerSubject } from '@/domains/containers/mock-data'
import { useContainerMetrics } from '@/domains/containers/hooks'
import { containerMark } from '@/domains/fleet/labels'
import { PreviewNote } from '@/mocks/preview-note'

import {
    EmptyState,
    KeyValueList,
    MonoId,
    Panel,
    SkeletonCard,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import type { FleetContainer } from '@deployer/bff-contracts'

function MonoList({ items, empty }: { items: string[]; empty: string }) {
    if (items.length === 0) return <span className="text-muted-foreground">{empty}</span>
    return (
        <ul className="space-y-1 font-mono text-xs break-all">
            {items.map((item) => (
                <li key={item}>{item}</li>
            ))}
        </ul>
    )
}

function Metrics({ container, subject }: { container: FleetContainer; subject: ContainerSubject }) {
    const running = container.status === 'running'
    const metrics = useContainerMetrics(subject, running)
    const data = metrics.data
    const memoryFormat = useMemo(() => (value: number) => `${String(Math.round(value))} MiB`, [])
    return (
        <Panel title="Resource use" meta="Last hour" padded>
            <div className="space-y-4">
                <PreviewNote what="The CPU and memory curves" />
                {!running ? (
                    <EmptyState
                        title="No samples while the container is stopped"
                        hint="Start the container to see its CPU and memory use."
                    />
                ) : data === undefined ? (
                    <SkeletonCard lines={4} />
                ) : (
                    <div className="grid gap-6 lg:grid-cols-2">
                        <MetricChart
                            title="CPU use"
                            series={[{ id: 'cpu', label: 'CPU', values: data.cpu, tone: 'live' }]}
                            times={data.times}
                            format={(value) => `${String(Math.round(value))}%`}
                            max={100}
                        />
                        <MetricChart
                            title="Memory use"
                            series={[{ id: 'mem', label: 'Memory', values: data.memory, tone: 'idle' }]}
                            times={data.times}
                            format={memoryFormat}
                            max={data.memoryLimit}
                        />
                    </div>
                )}
            </div>
        </Panel>
    )
}

export function OverviewTab({ container }: { container: FleetContainer }) {
    const subject: ContainerSubject = { id: container.id, name: container.name, image: container.image }
    const config = useMemo(() => configFor(subject), [container.id, container.name, container.image]) // eslint-disable-line react-hooks/exhaustive-deps

    const facts: KeyValueItem[] = [
        {
            label: 'State',
            value: <StatusMark {...containerMark(container.status, container.health)} />,
        },
        { label: 'Image', value: container.image, mono: true },
        { label: 'Container id', value: <MonoId value={container.id} /> },
        { label: 'Created', value: <Time value={container.createdAt} /> },
        {
            label: 'Started',
            value: container.startedAt === null ? null : <Time value={container.startedAt} />,
        },
        { label: 'Restarts', value: String(container.restartCount) },
        {
            label: 'Ports',
            value: <MonoList items={container.ports} empty="No published ports" />,
        },
        {
            label: 'Deployment',
            value: container.managed
                ? (container.environment ?? 'Deployed by the platform')
                : 'Not deployed here',
        },
    ]

    const settings: KeyValueItem[] = [
        { label: 'Command', value: config.command, mono: true },
        { label: 'Restart policy', value: config.restartPolicy },
        {
            label: 'Networks',
            value: (
                <MonoList
                    items={config.networks.map((network) => `${network.name}  ${network.ip}`)}
                    empty="No networks"
                />
            ),
        },
        {
            label: 'Mounts',
            value: (
                <MonoList
                    items={config.mounts.map((mount) => `${mount.source} -> ${mount.target} (${mount.mode})`)}
                    empty="No mounts"
                />
            ),
        },
        {
            label: 'Labels',
            value: (
                <MonoList
                    items={Object.entries(config.labels).map(([key, value]) => `${key}=${value}`)}
                    empty="No labels"
                />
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
                    <div className="space-y-4">
                        <PreviewNote what="The command, restart policy, networks, mounts and labels" />
                        <KeyValueList items={settings} />
                    </div>
                </Panel>
            </div>
            <Metrics container={container} subject={subject} />
        </div>
    )
}
