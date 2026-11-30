'use client'

import { useServiceComponents } from '@/domains/service-config/service-health-hooks'

import {
    Badge,
    DataTable,
    EmptyState,
    HealthStatusMark,
    InlineAlert,
    KeyValueList,
    NotChecked,
    Panel,
    ReadError,
    SkeletonCard,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ServiceFrame } from '../_components/service-frame'

import type {
    ServiceComponentContainer,
    ServiceComponentPortMapping,
    ServiceComponentProcess,
    ServiceComponentsView,
} from '@deployer/bff-contracts'

const NOT_SET = <span className="text-muted-foreground">Not set</span>

function limits(process: ServiceComponentProcess) {
    if (process.resourceLimits === null) {
        return (
            <span className="text-muted-foreground">Service limits</span>
        )
    }
    const { memory, cpu } = process.resourceLimits
    if (memory === null && cpu === null) {
        return (
            <span className="text-muted-foreground">Service limits</span>
        )
    }
    return [memory === null ? null : `${memory} memory`, cpu === null ? null : `${cpu} CPU`]
        .filter((part): part is string => part !== null)
        .join(' · ')
}

const processColumns: DataTableColumn<ServiceComponentProcess>[] = [
    {
        id: 'name',
        header: 'Process',
        primary: true,
        cell: (process) => (
            <span className="font-mono text-sm">{process.name}</span>
        ),
    },
    {
        id: 'role',
        header: 'Role',
        cell: (process) => <Badge>{process.role}</Badge>,
    },
    {
        id: 'command',
        header: 'Command',
        hideBelow: 'md',
        cell: (process) =>
            process.command === null ? (
                <span className="text-muted-foreground">Start command</span>
            ) : (
                <span className="font-mono text-sm">{process.command}</span>
            ),
    },
    {
        id: 'replicas',
        header: 'Copies',
        align: 'end',
        cell: (process) => process.replicas,
    },
    {
        id: 'limits',
        header: 'Limits',
        hideBelow: 'lg',
        cell: (process) => <span className="text-sm">{limits(process)}</span>,
    },
]

const portColumns: DataTableColumn<ServiceComponentPortMapping>[] = [
    {
        id: 'name',
        header: 'Mapping',
        primary: true,
        cell: (mapping) =>
            mapping.name === null ? (
                <span className="text-muted-foreground">Unnamed</span>
            ) : (
                <span className="font-mono text-sm">{mapping.name}</span>
            ),
    },
    {
        id: 'container',
        header: 'Container port',
        align: 'end',
        cell: (mapping) => mapping.containerPort,
    },
    {
        id: 'host',
        header: 'Node port',
        align: 'end',
        hideBelow: 'md',
        cell: (mapping) =>
            mapping.hostPort === null ? (
                <span className="text-muted-foreground">—</span>
            ) : (
                mapping.hostPort
            ),
    },
    {
        id: 'protocol',
        header: 'Protocol',
        hideBelow: 'lg',
        cell: (mapping) => mapping.protocol,
    },
]

function portList(container: ServiceComponentContainer) {
    if (container.ports.length === 0) {
        return <span className="text-muted-foreground">—</span>
    }
    return (
        <span className="font-mono text-xs">
            {container.ports
                .map((port) =>
                    port.hostPort === null
                        ? `${String(port.containerPort)}/${port.protocol}`
                        : `${String(port.hostPort)}→${String(port.containerPort)}/${port.protocol}`
                )
                .join(', ')}
        </span>
    )
}

const containerColumns: DataTableColumn<ServiceComponentContainer>[] = [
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
        id: 'ports',
        header: 'Ports',
        hideBelow: 'md',
        cell: (container) => portList(container),
    },
    {
        id: 'restarts',
        header: 'Restarts',
        align: 'end',
        hideBelow: 'lg',
        cell: (container) => container.restartCount,
    },
    {
        id: 'started',
        header: 'Started',
        hideBelow: 'lg',
        cell: (container) => <Time value={container.startedAt} />,
    },
]

function ComponentsBody({
    view,
    retry,
}: {
    view: ServiceComponentsView
    retry: () => void
}) {
    return (
        <div className="space-y-6">
            {view.denied.length > 0 ? (
                <InlineAlert
                    tone="warn"
                    title="The containers are not readable by you"
                >
                    Only what the service declares is shown. Ask someone with
                    access to the service to see its containers.
                </InlineAlert>
            ) : null}
            <NotChecked sources={view.notChecked} onRetry={retry} />

            <Panel
                title="Processes"
                meta={
                    view.processesDeclared
                        ? String(view.processes.length)
                        : 'Not declared'
                }
                description="The process list the service records. A container is attributed to the service; the runtime does not record which declared process it runs."
            >
                <DataTable
                    caption="Processes declared by this service"
                    rows={view.processes}
                    getRowId={(process) => process.name}
                    columns={processColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No process list declared"
                            hint="The service runs the image's own command as one implicit process, at the desired replica count."
                        />
                    }
                />
            </Panel>

            <Panel
                title="Ports"
                description="The ports the service declares. Detected bindings are on each container below."
            >
                <KeyValueList
                    items={[
                        {
                            label: 'Primary port',
                            value:
                                view.primaryPort === null
                                    ? NOT_SET
                                    : String(view.primaryPort),
                            mono: true,
                        },
                        {
                            label: 'Desired replicas',
                            value: String(view.desiredReplicas),
                        },
                    ]}
                />
                <div className="mt-4">
                    <DataTable
                        caption="Port mappings declared by this service"
                        rows={view.portMappings}
                        getRowId={(mapping) =>
                            `${mapping.protocol}:${String(mapping.containerPort)}`
                        }
                        columns={portColumns}
                        maxHeight="none"
                        empty={
                            <EmptyState
                                title="No extra port mapping"
                                hint="The service publishes only its primary port, or none."
                            />
                        }
                    />
                </div>
            </Panel>

            <Panel
                title="Containers"
                meta={String(view.containers.length)}
                description="What the runtime reports for this service's containers, including the port bindings each one publishes."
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
        </div>
    )
}

function ComponentsView({ serviceId }: { serviceId: string }) {
    const query = useServiceComponents(serviceId)

    if (query.isPending) return <SkeletonCard lines={5} />
    if (query.isError || query.data === undefined) {
        return (
            <ReadError
                what="the components of this service"
                onRetry={() => void query.refetch()}
            />
        )
    }

    return (
        <ComponentsBody
            view={query.data}
            retry={() => void query.refetch()}
        />
    )
}

/** The service as a composition: declared processes and ports, and the containers that run them. */
export default function ServiceComponentsPage() {
    return (
        <ServiceFrame>
            {({ id }) => <ComponentsView serviceId={id} />}
        </ServiceFrame>
    )
}
