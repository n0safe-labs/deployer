'use client'

import { useMemo, useState } from 'react'

import {
    Button,
    DataTable,
    EmptyState,
    SearchInput,
    Select,
    StatusMark,
} from '@deployer/ui/dashboard'

import { INTERNAL_ROLE_LABEL } from '@/domains/topology/detect-match/internal'
import type {
    InternalLink,
    InternalService,
} from '@/domains/topology/detect-match/internal'

import {
    connectionCount,
    filterServices,
    HEALTH_TONE,
    HEALTH_WORD,
    healthOf,
    healthWord,
    LANE_ORDER,
    mainPortLabel,
    percentLabel,
    replicasLabel,
    usageOf,
    type Health,
    type ListFilter,
} from './platform-model'

const ROLE_OPTIONS = [
    { value: 'all', label: 'All roles' },
    ...LANE_ORDER.map((role) => ({
        value: role,
        label: INTERNAL_ROLE_LABEL[role],
    })),
]

const HEALTH_OPTIONS = [
    { value: 'all', label: 'Any health' },
    ...(['healthy', 'degraded', 'down', 'unknown'] as const).map((health) => ({
        value: health,
        label: HEALTH_WORD[health],
    })),
]

const NO_FILTER: ListFilter = { query: '', role: 'all', health: 'all' }

/** Every platform service in one table: search, filter by role and health, click a row for details. */
export function PlatformList({
    services,
    links,
    onOpen,
}: {
    services: readonly InternalService[]
    links: readonly InternalLink[]
    onOpen: (name: string) => void
}) {
    const [filter, setFilter] = useState<ListFilter>(NO_FILTER)
    const rows = useMemo(
        () => filterServices(services, filter),
        [services, filter]
    )
    const filtered =
        filter.query !== '' || filter.role !== 'all' || filter.health !== 'all'

    return (
        <DataTable
            caption="Platform services"
            rows={rows}
            getRowId={(service) => service.name}
            minWidth={720}
            maxHeight="none"
            onRowClick={(service) => {
                onOpen(service.name)
            }}
            columns={[
                {
                    id: 'name',
                    header: 'Service',
                    primary: true,
                    cell: (service) => (
                        <button
                            type="button"
                            className="text-left font-medium hover:underline"
                            onClick={(event) => {
                                event.stopPropagation()
                                onOpen(service.name)
                            }}
                        >
                            {service.name}
                        </button>
                    ),
                },
                {
                    id: 'health',
                    header: 'Health',
                    cell: (service) => (
                        <StatusMark
                            tone={HEALTH_TONE[healthOf(service)]}
                            word={healthWord(service)}
                        />
                    ),
                },
                {
                    id: 'role',
                    header: 'Role',
                    hideBelow: 'sm',
                    cell: (service) => INTERNAL_ROLE_LABEL[service.role],
                },
                {
                    id: 'replicas',
                    header: 'Running',
                    align: 'end',
                    cell: (service) => replicasLabel(service),
                },
                {
                    id: 'cpu',
                    header: 'CPU',
                    align: 'end',
                    hideBelow: 'md',
                    cell: (service) => percentLabel(usageOf(service).cpu),
                },
                {
                    id: 'memory',
                    header: 'Memory',
                    align: 'end',
                    hideBelow: 'md',
                    cell: (service) => percentLabel(usageOf(service).memory),
                },
                {
                    id: 'port',
                    header: 'Port',
                    align: 'end',
                    hideBelow: 'md',
                    cell: (service) => mainPortLabel(service) ?? '—',
                },
                {
                    id: 'connections',
                    header: 'Connections',
                    align: 'end',
                    hideBelow: 'lg',
                    cell: (service) => String(connectionCount(service, links)),
                },
            ]}
            toolbar={
                <div className="flex flex-wrap items-center gap-3">
                    <SearchInput
                        className="max-w-xs"
                        aria-label="Search platform services"
                        placeholder="Search services"
                        value={filter.query}
                        onValueChange={(query) => {
                            setFilter((previous) => ({ ...previous, query }))
                        }}
                    />
                    <Select
                        aria-label="Filter by role"
                        className="w-40"
                        value={filter.role}
                        onValueChange={(role) => {
                            setFilter((previous) => ({
                                ...previous,
                                role: role as ListFilter['role'],
                            }))
                        }}
                        options={ROLE_OPTIONS}
                    />
                    <Select
                        aria-label="Filter by health"
                        className="w-40"
                        value={filter.health}
                        onValueChange={(health) => {
                            setFilter((previous) => ({
                                ...previous,
                                health: health as Health | 'all',
                            }))
                        }}
                        options={HEALTH_OPTIONS}
                    />
                </div>
            }
            empty={
                <EmptyState
                    title={
                        filtered
                            ? 'No platform service matches'
                            : 'No platform services'
                    }
                    hint={
                        filtered
                            ? 'Change the search or the filters to see more of them.'
                            : 'The engine reported none. They appear here as soon as it does.'
                    }
                    action={
                        filtered ? (
                            <Button
                                onClick={() => {
                                    setFilter(NO_FILTER)
                                }}
                            >
                                Clear filters
                            </Button>
                        ) : undefined
                    }
                />
            }
        />
    )
}
