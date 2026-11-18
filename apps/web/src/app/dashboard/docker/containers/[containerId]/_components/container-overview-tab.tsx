'use client'

import type { DockerContainer } from '@deployer/contracts-entities'
import type { DockerContainerInspectDetail } from '@deployer/contracts-entities'

import { Time } from '@/components/dashboard/relative-time'
import { formatNumber, formatPercent } from '@/lib/format'

import { useContainerLiveMetrics } from '../../../_hooks/use-container-live-metrics'
import { formatPorts, isLive } from '../../_utils/container-rows'


import type { ReactNode } from 'react'

function Facts({ children }: { children: ReactNode }) {
    return <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">{children}</dl>
}

function Fact({
    label,
    children,
    mono = false,
}: {
    label: string
    children: ReactNode
    mono?: boolean
}) {
    return (
        <div className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className={mono ? 'font-mono text-xs break-all' : undefined}>
                {children}
            </dd>
        </div>
    )
}

function Ports({ ports }: { ports: DockerContainer['ports'] }) {
    const values = formatPorts(ports)
    if (values.length === 0)
        return <span className="text-muted-foreground">No published ports</span>
    return (
        <ul className="font-mono text-xs">
            {values.map((port) => (
                <li key={port}>{port}</li>
            ))}
        </ul>
    )
}

/**
 * Overview — what the container is and whether it is well. CPU and memory are
 * the engine's live readings (`use-container-live-metrics`); a container the
 * metrics writer has not sampled shows `—`, never a snapshot presented as a
 * current figure or a zero (AUDIT wave-4/11 §2.3).
 */
export function ContainerOverviewTab({
    detail,
    inspectDetail,
    inspectLoading,
}: {
    detail: DockerContainer
    inspectDetail: DockerContainerInspectDetail | null
    inspectLoading: boolean
}) {
    const liveContainer = isLive(detail)
    const { byContainerId, lastAt } = useContainerLiveMetrics({
        containerId: detail.id,
        enabled: liveContainer,
    })
    const live = liveContainer
        ? (byContainerId.get(detail.id) ?? null)
        : null

    return (
        <div className="space-y-6">
            <section className="space-y-3">
                <h2 className="text-sm font-medium">Identity</h2>
                <Facts>
                    <Fact label="Created">
                        <Time iso={detail.createdAt} />
                    </Fact>
                    <Fact label="Started">
                        {detail.startedAt ? (
                            <Time iso={detail.startedAt} />
                        ) : (
                            <span
                                className="text-muted-foreground"
                                title="The engine did not report a start time for this container."
                            >
                                —
                            </span>
                        )}
                    </Fact>
                    <Fact label="Restarts">
                        {detail.restartCount > 0 ? (
                            <span className="tabular-nums">
                                {formatNumber(detail.restartCount)}
                            </span>
                        ) : (
                            <span
                                className="text-muted-foreground"
                                title="No restart has been reported; the engine does not distinguish zero from an uncollected count."
                            >
                                —
                            </span>
                        )}
                    </Fact>
                    <Fact label="Environment">
                        {detail.environment ?? (
                            <span className="text-muted-foreground">—</span>
                        )}
                    </Fact>
                    <Fact label="Managed by">
                        {detail.managedBy === 'deployment_service'
                            ? 'A deployment'
                            : 'Nothing — this container was not started by a deployment'}
                    </Fact>
                    <Fact label="Deployment" mono>
                        {detail.managedDeploymentId ?? '—'}
                    </Fact>
                </Facts>
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Resources</h2>
                <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                    <Fact label="CPU share">
                        <span className="tabular-nums">
                            {formatPercent(live?.cpu, { scale: 'percent' })}
                        </span>
                    </Fact>
                    <Fact label="Memory share">
                        <span className="tabular-nums">
                            {formatPercent(live?.memory, { scale: 'percent' })}
                        </span>
                    </Fact>
                    <Fact label="Last sample">
                        {live && lastAt ? (
                            <Time iso={lastAt} />
                        ) : (
                            <span className="text-muted-foreground">
                                No sample received
                            </span>
                        )}
                    </Fact>
                </dl>
                <p className="text-muted-foreground text-sm">
                    {live
                        ? 'Live CPU and memory come from the engine metrics stream, one sample per interval — not a stored history.'
                        : liveContainer
                          ? 'No current sample is available for this container, so the panel shows — rather than a snapshot that would read as current.'
                          : 'This container is not running, so the engine reports no current CPU or memory for it.'}
                </p>
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Ports</h2>
                <Ports ports={detail.ports} />
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Runtime</h2>
                {inspectLoading && !inspectDetail ? (
                    <p className="text-muted-foreground text-sm">
                        Reading the inspect record…
                    </p>
                ) : inspectDetail ? (
                    <Facts>
                        <Fact label="User" mono>
                            {inspectDetail.runtimeConfig.user ?? 'image default'}
                        </Fact>
                        <Fact label="Working directory" mono>
                            {inspectDetail.runtimeConfig.workingDir ??
                                'image default'}
                        </Fact>
                        <Fact label="Restart policy">
                            {inspectDetail.runtimeConfig.restartPolicy}
                        </Fact>
                        <Fact label="Entrypoint" mono>
                            {inspectDetail.runtimeConfig.entrypoint.length > 0
                                ? inspectDetail.runtimeConfig.entrypoint.join(
                                      ' '
                                  )
                                : 'image default'}
                        </Fact>
                        <Fact label="Command" mono>
                            {inspectDetail.runtimeConfig.command.length > 0
                                ? inspectDetail.runtimeConfig.command.join(' ')
                                : 'image default'}
                        </Fact>
                    </Facts>
                ) : (
                    <p className="text-muted-foreground text-sm">
                        The inspect record could not be read. The Runtime entry
                        in the Inspect tab retries it.
                    </p>
                )}
            </section>
        </div>
    )
}
