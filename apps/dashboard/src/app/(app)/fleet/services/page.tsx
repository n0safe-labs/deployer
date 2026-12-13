'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    ProgressBar,
    ReadError,
    SearchInput,
    SegmentedControl,
    StatusMark,
    Time,
    Tooltip,
    type SortState,
} from '@deployer/ui/dashboard'

import {
    useFleetPlacementNodes,
    useFleetSwarmServices,
    type FleetSwarmService,
} from '@/domains/fleet/hooks/swarm-hooks'
import {
    ServiceActionHost,
    serviceMenu,
    type ServiceActionTarget,
} from '@/domains/swarm/components/service-actions'
import { replicaPercent, replicaTone, updateMark } from '@/domains/swarm/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { FleetServicesServiceName } from '@/routes'

import { FleetTabs } from '../_components/fleet-tabs'

const MODES = ['all', 'replicated', 'global'] as const
const LIST = {
    q: param.string(),
    mode: param.oneOf(MODES, 'all'),
    sort: param.sort({ id: 'name', direction: 'asc' }),
}

function sortServices(
    rows: FleetSwarmService[],
    sort: SortState | null
): FleetSwarmService[] {
    if (!sort) return rows
    const sign = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        switch (sort.id) {
            case 'replicas':
                return (
                    sign *
                    (a.runningTasks / Math.max(1, a.desiredTasks) -
                        b.runningTasks / Math.max(1, b.desiredTasks))
                )
            case 'updated':
                return sign * a.updatedAt.localeCompare(b.updatedAt)
            default:
                return sign * a.name.localeCompare(b.name)
        }
    })
}

export default function FleetServicesPage() {
    const { state, set, reset } = useUrlState(LIST)
    const query = useFleetSwarmServices()
    const { nodes } = useFleetPlacementNodes()
    const data = query.data?.items
    const retry = () => void query.refetch()
    const [target, setTarget] = useState<ServiceActionTarget | null>(null)

    const rows = useMemo(() => {
        const needle = state.q.trim().toLowerCase()
        const filtered = (data ?? []).filter(
            (service) =>
                (state.mode === 'all' || service.mode === state.mode) &&
                (needle === '' ||
                    service.name.toLowerCase().includes(needle) ||
                    service.image.toLowerCase().includes(needle))
        )
        return sortServices(filtered, state.sort)
    }, [data, state.q, state.mode, state.sort])

    const notChecked = query.data?.notChecked ?? []
    const tasksUnread = notChecked.includes('tasks')

    return (
        <PageFrame>
            <PageHeader
                title="Services"
                description="Swarm services across the fleet: what should run, what does, and where."
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={retry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />
            <FleetTabs />
            <DataTable
                caption="Swarm services"
                rows={rows}
                getRowId={(service) => service.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Service',
                        primary: true,
                        sortable: true,
                        cell: (service) => (
                            <AppLink
                                href={FleetServicesServiceName({
                                    serviceName: service.name,
                                })}
                                className="hover:underline"
                            >
                                {service.name}
                            </AppLink>
                        ),
                    },
                    {
                        id: 'image',
                        header: 'Image',
                        hideBelow: 'lg',
                        cell: (service) => (
                            <span className="font-mono text-xs">
                                {service.image}
                            </span>
                        ),
                    },
                    {
                        id: 'mode',
                        header: 'Mode',
                        hideBelow: 'md',
                        cell: (service) =>
                            service.mode === 'global' ? 'Global' : 'Replicated',
                    },
                    {
                        id: 'replicas',
                        header: 'Replicas',
                        sortable: true,
                        cell: (service) => (
                            <div className="flex min-w-40 items-center gap-3">
                                <span className="w-10 shrink-0 text-right tabular-nums">
                                    {service.runningTasks}/
                                    {service.desiredTasks}
                                </span>
                                <ProgressBar
                                    className="flex-1"
                                    label={`${service.name}: ${String(service.runningTasks)} of ${String(service.desiredTasks)} replicas running`}
                                    value={replicaPercent(
                                        service.runningTasks,
                                        service.desiredTasks
                                    )}
                                    tone={replicaTone(
                                        service.runningTasks,
                                        service.desiredTasks,
                                        service.updateState
                                    )}
                                />
                            </div>
                        ),
                    },
                    {
                        id: 'update',
                        header: 'Update',
                        cell: (service) => {
                            const mark = updateMark(service.updateState)
                            return (
                                <Tooltip
                                    content={service.updateMessage ?? mark.word}
                                >
                                    <span
                                        tabIndex={0}
                                        className="inline-block rounded-md"
                                    >
                                        <StatusMark {...mark} />
                                    </span>
                                </Tooltip>
                            )
                        },
                    },
                    {
                        id: 'nodes',
                        header: 'Nodes',
                        hideBelow: 'lg',
                        cell: (service) =>
                            service.nodes.length > 0 ? (
                                service.nodes.join(', ')
                            ) : (
                                <Badge>
                                    {tasksUnread ? 'Unknown' : 'None eligible'}
                                </Badge>
                            ),
                    },
                    {
                        id: 'updated',
                        header: 'Updated',
                        align: 'end',
                        sortable: true,
                        hideBelow: 'sm',
                        cell: (service) => <Time value={service.updatedAt} />,
                    },
                ]}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search services"
                            placeholder="Search by name or image"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Service mode"
                            value={state.mode}
                            onValueChange={(mode) => {
                                set({ mode: mode as (typeof MODES)[number] })
                            }}
                            options={[
                                { value: 'all', label: 'All' },
                                { value: 'replicated', label: 'Replicated' },
                                { value: 'global', label: 'Global' },
                            ]}
                        />
                    </div>
                }
                loading={query.isPending}
                notChecked={
                    notChecked.includes('services') ? (
                        <NotChecked sources={['the swarm services']} />
                    ) : undefined
                }
                error={
                    query.isError && !data ? (
                        <ReadError
                            what="the services"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No service matches"
                        hint="Services appear here once a release deploys one to the swarm. Clear the filters to see them all."
                        action={
                            <Button variant="secondary" onClick={reset}>
                                Clear filters
                            </Button>
                        }
                    />
                }
                footer={
                    tasksUnread ? (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                            The tasks could not be read, so failed counts and
                            the node lists are unknown.
                        </p>
                    ) : undefined
                }
                rowActions={(service) => serviceMenu(service, setTarget)}
                rowActionsLabel={(service) => `Actions for ${service.name}`}
                link={AppLink}
            />
            <ServiceActionHost
                target={target}
                nodes={nodes}
                onClose={() => {
                    setTarget(null)
                }}
            />
        </PageFrame>
    )
}
