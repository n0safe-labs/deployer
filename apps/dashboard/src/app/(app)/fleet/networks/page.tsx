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
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
} from '@deployer/ui/dashboard'

import {
    useFleetSwarmNetworks,
    type FleetNetwork,
} from '@/domains/fleet/hooks/swarm-hooks'
import {
    networkRowActions,
    type NetworkRowAction,
} from '@/domains/fleet/models/network-ops-model'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { FleetTabs } from '../_components/fleet-tabs'

import { CreateNetworkSheet } from './_components/create-network-sheet'
import {
    ConnectContainerSheet,
    DisconnectContainerSheet,
    RemoveNetworkDialog,
} from './_components/network-actions'
import { NetworkSheet } from './_components/network-sheet'
import { NetworkTopology } from './_components/topology'

const DRIVERS = ['all', 'overlay', 'bridge', 'host'] as const
const LIST = {
    q: param.string(),
    driver: param.oneOf(DRIVERS, 'all'),
    sort: param.sort({ id: 'name', direction: 'asc' }),
    network: param.string(),
}

export default function FleetNetworksPage() {
    const { state, set, reset } = useUrlState(LIST)
    const query = useFleetSwarmNetworks()
    const data = query.data
    const selectedName = state.network === '' ? null : state.network
    const [creating, setCreating] = useState(false)
    const [action, setAction] = useState<{
        kind: Exclude<NetworkRowAction, 'inspect'>
        network: FleetNetwork
    } | null>(null)

    const rows = useMemo(() => {
        const needle = state.q.trim().toLowerCase()
        const filtered = (data?.items ?? []).filter(
            (network) =>
                (state.driver === 'all' || network.driver === state.driver) &&
                (needle === '' ||
                    network.name.toLowerCase().includes(needle) ||
                    (network.subnet ?? '').includes(needle))
        )
        const sign = state.sort?.direction === 'desc' ? -1 : 1
        return [...filtered].sort((a, b) => {
            switch (state.sort?.id) {
                case 'attached':
                    return sign * (a.attachmentCount - b.attachmentCount)
                case 'driver':
                    return sign * a.driver.localeCompare(b.driver)
                default:
                    return sign * a.name.localeCompare(b.name)
            }
        })
    }, [data, state.q, state.driver, state.sort])

    const selected =
        data?.items.find((network) => network.name === selectedName) ?? null
    const notChecked = data?.notChecked ?? []

    return (
        <PageFrame>
            <PageHeader
                title="Networks"
                description="Docker networks on this node, and the containers attached to each."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => void query.refetch()}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setCreating(true)
                            }}
                        >
                            Create network
                        </Button>
                    </>
                }
            />
            <FleetTabs />

            <DataTable
                caption="Docker networks"
                rows={rows}
                getRowId={(network) => network.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Network',
                        primary: true,
                        sortable: true,
                        cell: (network) => (
                            <span className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    className="rounded-md text-left hover:underline"
                                    onClick={() => {
                                        set({ network: network.name })
                                    }}
                                >
                                    {network.name}
                                </button>
                                {network.builtin ? (
                                    <Badge>Built in</Badge>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'driver',
                        header: 'Driver',
                        sortable: true,
                        cell: (network) => network.driver,
                    },
                    {
                        id: 'scope',
                        header: 'Scope',
                        hideBelow: 'sm',
                        cell: (network) => network.scope,
                    },
                    {
                        id: 'attachable',
                        header: 'Attachable',
                        hideBelow: 'lg',
                        cell: (network) => (network.attachable ? 'Yes' : 'No'),
                    },
                    {
                        id: 'subnet',
                        header: 'Subnet and gateway',
                        hideBelow: 'md',
                        cell: (network) =>
                            network.subnet === null ? (
                                '—'
                            ) : (
                                <span className="font-mono text-xs">
                                    {network.subnet}
                                    {network.gateway === null
                                        ? ''
                                        : ` via ${network.gateway}`}
                                </span>
                            ),
                    },
                    {
                        id: 'attached',
                        header: 'Attached',
                        align: 'end',
                        sortable: true,
                        cell: (network) => network.attachmentCount,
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
                            aria-label="Search networks"
                            placeholder="Search by name or subnet"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Driver"
                            value={state.driver}
                            onValueChange={(driver) => {
                                set({
                                    driver: driver as (typeof DRIVERS)[number],
                                })
                            }}
                            options={DRIVERS.map((driver) => ({
                                value: driver,
                                label:
                                    driver === 'all'
                                        ? 'All'
                                        : driver.charAt(0).toUpperCase() +
                                          driver.slice(1),
                            }))}
                        />
                    </div>
                }
                loading={query.isPending}
                notChecked={
                    notChecked.includes('networks') ? (
                        <NotChecked sources={["this node's networks"]} />
                    ) : undefined
                }
                error={
                    query.isError && !data ? (
                        <ReadError
                            what="the networks"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No network matches"
                        hint="Networks appear here once the engine on this node reports one. Clear the filters to see them all."
                        action={
                            <Button variant="secondary" onClick={reset}>
                                Clear filters
                            </Button>
                        }
                    />
                }
                footer={
                    notChecked.includes('containers') ? (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                            The containers could not be read, so attachments
                            show their ids.
                        </p>
                    ) : undefined
                }
                rowActions={(network: FleetNetwork) => {
                    const labels: Record<NetworkRowAction, string> = {
                        inspect: 'Inspect network',
                        connect: 'Connect container',
                        disconnect: 'Disconnect container',
                        remove: 'Remove network',
                    }
                    return networkRowActions(network).map((kind) => ({
                        label: labels[kind],
                        onSelect: () => {
                            if (kind === 'inspect') {
                                set({ network: network.name })
                            } else {
                                setAction({ kind, network })
                            }
                        },
                    }))
                }}
                rowActionsLabel={(network) => `Actions for ${network.name}`}
            />

            <Panel
                title="Topology"
                description="How the networks and their container attachments connect on this node."
                {...(data
                    ? { meta: `${String(data.items.length)} networks` }
                    : {})}
            >
                {data ? (
                    <NetworkTopology
                        networks={data.items}
                        selected={selectedName}
                        onSelect={(name) => {
                            set({ network: name })
                        }}
                    />
                ) : (
                    <p className="text-muted-foreground px-4 py-6 text-sm">
                        {query.isError
                            ? 'The topology could not be read.'
                            : 'Reading the networks'}
                    </p>
                )}
            </Panel>

            {selected ? (
                <NetworkSheet
                    network={selected}
                    onClose={() => {
                        set({ network: '' })
                    }}
                />
            ) : null}

            {creating ? (
                <CreateNetworkSheet
                    existingNames={(data?.items ?? []).map(
                        (network) => network.name
                    )}
                    onClose={() => {
                        setCreating(false)
                    }}
                />
            ) : null}
            {action?.kind === 'connect' ? (
                <ConnectContainerSheet
                    network={action.network}
                    onClose={() => {
                        setAction(null)
                    }}
                />
            ) : null}
            {action?.kind === 'disconnect' ? (
                <DisconnectContainerSheet
                    network={action.network}
                    onClose={() => {
                        setAction(null)
                    }}
                />
            ) : null}
            {action?.kind === 'remove' ? (
                <RemoveNetworkDialog
                    network={action.network}
                    onClose={() => {
                        setAction(null)
                    }}
                />
            ) : null}
        </PageFrame>
    )
}
