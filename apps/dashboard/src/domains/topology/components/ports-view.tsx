'use client'

import { useState } from 'react'

import type {
    ServiceDeclaredProcess,
    ServicePortRow,
    ServicePortsView as ServicePortsViewData,
    ServicePortProcessRow,
} from '@deployer/bff-contracts'
import {
    Badge,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    SkeletonCard,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useServicePortProcesses, useServicePorts } from '../create/ports-hooks'

import { PortChip } from './atoms'

/** The same port is identified by number and protocol on every row. */
const portKey = (
    port: Pick<ServicePortRow, 'containerPort' | 'protocol'>
): string => `${port.protocol}:${String(port.containerPort)}`

function Provenance({ row }: { row: ServicePortRow }) {
    return (
        <div className="flex flex-col gap-1">
            <Badge>
                {row.provenance === 'declared' ? 'Declared' : 'Detected'}
            </Badge>
            <span className="text-muted-foreground text-xs">{row.source}</span>
        </div>
    )
}

const portColumns: DataTableColumn<ServicePortRow>[] = [
    {
        id: 'port',
        header: 'Port',
        primary: true,
        cell: (row) => (
            <PortChip
                port={{
                    name: row.name ?? row.protocol,
                    number: row.containerPort,
                    protocol: row.protocol,
                }}
            />
        ),
    },
    {
        id: 'protocol',
        header: 'Protocol',
        hideBelow: 'md',
        cell: (row) => row.protocol,
    },
    {
        id: 'host',
        header: 'Node port',
        align: 'end',
        hideBelow: 'lg',
        cell: (row) => row.hostPort ?? '—',
    },
    {
        id: 'provenance',
        header: 'Where it came from',
        cell: (row) => <Provenance row={row} />,
    },
    {
        id: 'container',
        header: 'Container',
        hideBelow: 'md',
        cell: (row) =>
            row.containerName === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                <span className="font-mono text-sm">{row.containerName}</span>
            ),
    },
]

const processColumns: DataTableColumn<ServicePortProcessRow>[] = [
    {
        id: 'command',
        header: 'Process',
        primary: true,
        cell: (row) => <span className="font-mono">{row.command}</span>,
    },
    {
        id: 'pid',
        header: 'PID',
        align: 'end',
        hideBelow: 'md',
        cell: (row) => row.pid,
    },
    { id: 'user', header: 'User', hideBelow: 'lg', cell: (row) => row.user },
    { id: 'state', header: 'State', hideBelow: 'md', cell: (row) => row.state },
    {
        id: 'cpu',
        header: 'CPU',
        align: 'end',
        hideBelow: 'lg',
        cell: (row) => `${row.cpuPercent.toFixed(1)}%`,
    },
    {
        id: 'memory',
        header: 'Memory',
        align: 'end',
        hideBelow: 'lg',
        cell: (row) => `${row.memoryPercent.toFixed(1)}%`,
    },
    {
        id: 'container',
        header: 'Container',
        hideBelow: 'md',
        cell: (row) => (
            <span className="font-mono text-sm">{row.containerName}</span>
        ),
    },
]

const declaredProcessColumns: DataTableColumn<ServiceDeclaredProcess>[] = [
    {
        id: 'name',
        header: 'Process',
        primary: true,
        cell: (row) => <span className="font-mono">{row.name}</span>,
    },
    { id: 'role', header: 'Role', cell: (row) => row.role },
    {
        id: 'command',
        header: 'Command',
        hideBelow: 'md',
        cell: (row) =>
            row.command === null ? (
                <span className="text-muted-foreground">Image default</span>
            ) : (
                <span className="font-mono text-sm">{row.command}</span>
            ),
    },
    {
        id: 'replicas',
        header: 'Replicas',
        align: 'end',
        cell: (row) => row.replicas,
    },
]

/**
 * What the API knows about this service's ports and processes.
 *
 * No sample rows and no guessed port: a service with nothing reported shows the
 * honest empty state, and a source that did not answer is named above the table.
 */
export function ServicePortsView({ serviceId }: { serviceId: string }) {
    const query = useServicePorts(serviceId)
    const view: ServicePortsViewData | undefined = query.data
    const [chosen, setChosen] = useState<string | null>(null)

    if (query.isPending) return <SkeletonCard lines={4} />
    if (query.isError || view === undefined) {
        return (
            <ReadError
                what="the ports of this service"
                onRetry={() => void query.refetch()}
            />
        )
    }

    return (
        <ServicePortsPanels
            serviceId={serviceId}
            view={view}
            chosen={chosen}
            onChoose={setChosen}
        />
    )
}

function ServicePortsPanels({
    serviceId,
    view,
    chosen,
    onChoose,
}: {
    serviceId: string
    view: ServicePortsViewData
    chosen: string | null
    onChoose: (key: string) => void
}) {
    const selected =
        view.ports.find((row) => portKey(row) === chosen) ??
        view.ports[0] ??
        null
    const protocols = useServicePortProcesses(
        serviceId,
        selected?.containerPort ?? null,
        selected?.protocol ?? 'tcp'
    )

    return (
        <div className="space-y-6">
            {view.denied.includes('containers') ? (
                <InlineAlert
                    tone="warn"
                    title="You cannot read this service's containers"
                >
                    Only the ports the service declares are shown. Ask someone
                    who can read the service's containers to see what the engine
                    reports.
                </InlineAlert>
            ) : null}
            {view.notChecked.includes('containers') ? (
                <InlineAlert
                    tone="warn"
                    title="The running containers were not checked"
                >
                    The runtime did not answer, so only the ports the service
                    declares are shown. Retry to see what its containers report.
                </InlineAlert>
            ) : null}

            <Panel
                title="Ports"
                meta={String(view.ports.length)}
                description="Declared ports come from the service's own configuration; detected ports are what the engine reports for its running containers."
            >
                <DataTable
                    caption="Ports of this service"
                    rows={view.ports}
                    getRowId={(row) => row.id}
                    columns={portColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No port reported"
                            hint="The service declares no port and none of its containers reports one. Set the service's port to make it reachable."
                        />
                    }
                />
            </Panel>

            <Panel
                title="Processes"
                meta={
                    view.processesDeclared
                        ? String(view.declaredProcesses.length)
                        : 'Not declared'
                }
                description="The process list the service records. With none recorded, the runner starts the image's own command as a single implicit process."
            >
                <DataTable
                    caption="Processes declared by the service"
                    rows={view.declaredProcesses}
                    getRowId={(row) => row.name}
                    columns={declaredProcessColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No process list declared"
                            hint="The service runs the image's own command. Declare processes on the service to name them here."
                        />
                    }
                />
            </Panel>

            {view.ports.length === 0 ? null : (
                <Panel
                    title="Processes in the containers"
                    meta={String(protocols.data?.processes.length ?? 0)}
                    description="The engine reports the processes of a container, not which one listens on a port. These are the processes of the containers that report the chosen port."
                    actions={
                        <Select
                            aria-label="Port to inspect"
                            value={selected === null ? '' : portKey(selected)}
                            onValueChange={onChoose}
                            options={view.ports.map((row) => ({
                                value: portKey(row),
                                label: `${row.protocol} ${String(row.containerPort)}`,
                                description: row.name ?? row.source,
                            }))}
                            placeholder="Choose a port"
                        />
                    }
                >
                    {protocols.isError ? (
                        <ReadError
                            what="the processes of these containers"
                            onRetry={() => void protocols.refetch()}
                        />
                    ) : protocols.isPending ? (
                        <SkeletonCard lines={3} />
                    ) : (
                        <div className="space-y-4">
                            {protocols.data.denied.includes('processes') ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Some process lists were not readable"
                                >
                                    You can see these containers but not their
                                    processes. The list below is incomplete.
                                </InlineAlert>
                            ) : null}
                            {protocols.data.notChecked.includes('processes') ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Some containers did not report their processes"
                                >
                                    The runtime did not answer for every
                                    container, so the list below may be
                                    incomplete.
                                </InlineAlert>
                            ) : null}
                            <DataTable
                                caption="Processes in the containers that report this port"
                                rows={protocols.data.processes}
                                getRowId={(row) =>
                                    `${row.containerId}:${String(row.pid)}`
                                }
                                columns={processColumns}
                                maxHeight="none"
                                empty={
                                    <EmptyState
                                        title="No process reported for this port"
                                        hint={
                                            protocols.data.containers.length ===
                                            0
                                                ? 'No running container of this service reports this port, so there is no process list to read.'
                                                : 'The containers report the port but returned no processes.'
                                        }
                                    />
                                }
                            />
                        </div>
                    )}
                </Panel>
            )}
        </div>
    )
}
