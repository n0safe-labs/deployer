'use client'

import { useMemo, useState } from 'react'

import { ServiceActionHost, serviceMenu, type ServiceActionTarget } from '@/domains/swarm/components/service-actions'
import { useSwarmServices } from '@/domains/swarm/hooks'
import type { SwarmService } from '@/domains/swarm/mock-data'
import { replicaPercent, replicaTone, updateMark } from '@/domains/swarm/model'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'
import { PreviewBadge, PreviewNote } from '@/mocks/preview-note'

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

import { FleetTabs } from '../_components/fleet-tabs'

const MODES = ['all', 'replicated', 'global'] as const
const LIST = {
    q: param.string(),
    mode: param.oneOf(MODES, 'all'),
    sort: param.sort({ id: 'name', direction: 'asc' }),
}

function sortServices(rows: SwarmService[], sort: SortState | null): SwarmService[] {
    if (!sort) return rows
    const sign = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        switch (sort.id) {
            case 'replicas':
                return sign * (a.running / Math.max(1, a.desired) - b.running / Math.max(1, b.desired))
            case 'updated':
                return sign * a.updatedAt.localeCompare(b.updatedAt)
            default:
                return sign * a.name.localeCompare(b.name)
        }
    })
}

export default function FleetServicesPage() {
    const { state, set, reset } = useUrlState(LIST)
    const { query, nodes, containersUnread } = useSwarmServices()
    const data = query.data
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

    return (
        <PageFrame>
            <PageHeader
                title="Services"
                description="Swarm services across the fleet: what should run, what does, and where."
                meta={<PreviewBadge />}
            />
            <FleetTabs />
            <PreviewNote what="Services and their tasks">
                <p className="mt-2">
                    Names, images and ports come from the containers on this node; replica counts,
                    update state and placement are simulated until the BFF serves the cluster
                    services.
                </p>
            </PreviewNote>
            {containersUnread ? (
                <NotChecked sources={['the containers on this node']} />
            ) : null}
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
                                href={`/fleet/services/${encodeURIComponent(service.name)}`}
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
                        cell: (service) => <span className="font-mono text-xs">{service.image}</span>,
                    },
                    {
                        id: 'mode',
                        header: 'Mode',
                        hideBelow: 'md',
                        cell: (service) => (service.mode === 'global' ? 'Global' : 'Replicated'),
                    },
                    {
                        id: 'replicas',
                        header: 'Replicas',
                        sortable: true,
                        cell: (service) => (
                            <div className="flex min-w-40 items-center gap-3">
                                <span className="w-10 shrink-0 text-right tabular-nums">
                                    {service.running}/{service.desired}
                                </span>
                                <ProgressBar
                                    className="flex-1"
                                    label={`${service.name}: ${String(service.running)} of ${String(service.desired)} replicas running`}
                                    value={replicaPercent(service.running, service.desired)}
                                    tone={replicaTone(
                                        service.running,
                                        service.desired,
                                        service.moving ? 'updating' : service.update
                                    )}
                                />
                            </div>
                        ),
                    },
                    {
                        id: 'update',
                        header: 'Update',
                        cell: (service) => {
                            const mark = updateMark(service.update)
                            return (
                                <Tooltip content={service.updateMessage}>
                                    <span tabIndex={0} className="inline-block rounded-md">
                                        <StatusMark {...mark} />
                                    </span>
                                </Tooltip>
                            )
                        },
                    },
                    {
                        id: 'ports',
                        header: 'Ports',
                        hideBelow: 'md',
                        cell: (service) =>
                            service.ports.length === 0 ? (
                                '—'
                            ) : (
                                <span className="font-mono text-xs">{service.ports.join(', ')}</span>
                            ),
                    },
                    {
                        id: 'nodes',
                        header: 'Nodes',
                        hideBelow: 'lg',
                        cell: (service) =>
                            service.nodes.length === 0 ? (
                                <Badge>None eligible</Badge>
                            ) : (
                                service.nodes.join(', ')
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
                onSortChange={(sort) => set({ sort })}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search services"
                            placeholder="Search by name or image"
                            value={state.q}
                            onValueChange={(q) => set({ q })}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Service mode"
                            value={state.mode}
                            onValueChange={(mode) => set({ mode: mode as (typeof MODES)[number] })}
                            options={[
                                { value: 'all', label: 'All' },
                                { value: 'replicated', label: 'Replicated' },
                                { value: 'global', label: 'Global' },
                            ]}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the services" onRetry={() => void query.refetch()} />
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
                rowActions={(service) => serviceMenu(service, setTarget)}
                rowActionsLabel={(service) => `Actions for ${service.name}`}
                link={AppLink}
            />
            <ServiceActionHost
                target={target}
                nodes={nodes}
                onClose={() => setTarget(null)}
            />
        </PageFrame>
    )
}
