import type { DockerContainer } from '@deployer/contracts-entities'
import type { DockerContainerInspectDetail } from '@deployer/contracts-entities'

import { Time } from '@/components/dashboard/relative-time'
import { formatNumber, formatPercent } from '@/lib/format'

import { formatPorts } from '../../_utils/container-rows'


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
 * Overview — what the container is and whether it is well. Live CPU and memory
 * come from the metric writer, which does not exist for this engine yet; the
 * panel says so instead of printing zeros (AUDIT wave-4/11 §2.3, defect 6).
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
                            {formatPercent(detail.cpuPercent, {
                                scale: 'percent',
                            })}
                        </span>
                    </Fact>
                    <Fact label="Memory share">
                        <span className="tabular-nums">
                            {formatPercent(detail.memoryPercent, {
                                scale: 'percent',
                            })}
                        </span>
                    </Fact>
                </dl>
                <p className="text-muted-foreground text-sm">
                    Live CPU and memory are not collected on this engine yet.
                    The values above are the only reading the engine reports;
                    where it reports nothing this page shows — rather than 0.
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
