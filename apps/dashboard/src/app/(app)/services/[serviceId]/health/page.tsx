'use client'

import { useServiceHealth } from '@/domains/service-config/service-health-hooks'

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
    SkeletonCard,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ServiceFrame } from '../_components/service-frame'

import type {
    ServiceHealthContainer,
    ServiceHealthDeployment,
    ServiceHealthView,
} from '@deployer/bff-contracts'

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

function HealthBody({
    view,
    retry,
}: {
    view: ServiceHealthView
    retry: () => void
}) {
    const { check } = view

    return (
        <div className="space-y-6">
            {view.denied.length > 0 ? (
                <InlineAlert
                    tone="warn"
                    title="Some of this service is not readable by you"
                >
                    The refused source is left out of the answer. Ask someone with
                    access to the service to see it.
                </InlineAlert>
            ) : null}
            <NotChecked sources={view.notChecked} onRetry={retry} />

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

            {view.historyStored ? null : (
                <InlineAlert
                    tone="info"
                    title="Check history is not stored"
                >
                    This platform records the configured check and each
                    container's current Docker health. It keeps no per-check
                    results, latency or uptime, so there is no trend to draw
                    here.
                </InlineAlert>
            )}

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
    if (query.isError || query.data === undefined) {
        return (
            <ReadError
                what="the health of this service"
                onRetry={() => void query.refetch()}
            />
        )
    }

    return (
        <HealthBody
            view={query.data}
            retry={() => void query.refetch()}
        />
    )
}

/** The service's health check as configured, what its containers report, and recent outcomes. */
export default function ServiceHealthPage() {
    return (
        <ServiceFrame>
            {({ id }) => <HealthView serviceId={id} />}
        </ServiceFrame>
    )
}
