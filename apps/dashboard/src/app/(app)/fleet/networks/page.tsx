'use client'

import { useMemo, useState } from 'react'

import { useRemoveNetwork, useSwarmNetworks, type NetworkRow } from '@/domains/swarm/hooks'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'
import { PreviewBadge, PreviewNote } from '@/mocks/preview-note'

import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
} from '@deployer/ui/dashboard'

import { FleetTabs } from '../_components/fleet-tabs'

import { CreateNetworkSheet } from './_components/create-network-sheet'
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
    const { query } = useSwarmNetworks()
    const data = query.data
    const remove = useRemoveNetwork()
    const [creating, setCreating] = useState(false)
    const [removing, setRemoving] = useState<NetworkRow | null>(null)

    const rows = useMemo(() => {
        const needle = state.q.trim().toLowerCase()
        const filtered = (data?.networks ?? []).filter(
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
                    return sign * (a.attached - b.attached)
                case 'driver':
                    return sign * a.driver.localeCompare(b.driver)
                default:
                    return sign * a.name.localeCompare(b.name)
            }
        })
    }, [data, state.q, state.driver, state.sort])

    const selected = data?.networks.find((network) => network.name === state.network) ?? null
    const selectedAttachments = (data?.attachments ?? []).filter(
        (attachment) => attachment.network === selected?.name
    )
    const existing = (data?.networks ?? []).map((network) => ({
        name: network.name,
        subnet: network.subnet,
    }))

    const askRemove = (network: NetworkRow) => {
        if (network.builtin || network.attached > 0) {
            // The sheet says why it cannot go and what to disconnect first.
            set({ network: network.name })
            return
        }
        setRemoving(network)
    }

    return (
        <PageFrame>
            <PageHeader
                title="Networks"
                description="Docker networks on the swarm and on this node, and what is attached to each."
                meta={<PreviewBadge />}
                actions={
                    <Button variant="primary" onClick={() => setCreating(true)}>
                        Create network
                    </Button>
                }
            />
            <FleetTabs />
            <PreviewNote what="Networks and their attachments">
                <p className="mt-2">
                    Attachments are derived from the services listed in Services; the engine&rsquo;s
                    network inspect is not served by the BFF yet.
                </p>
            </PreviewNote>

            <Panel
                title="Topology"
                {...(data ? { meta: `${String(data.networks.length)} networks` } : {})}
            >
                {data ? (
                    <NetworkTopology
                        networks={data.networks}
                        attachments={data.attachments}
                        selected={state.network === '' ? null : state.network}
                        onSelect={(name) => set({ network: name })}
                    />
                ) : (
                    <p className="text-muted-foreground px-4 py-6 text-sm" role="status">
                        {query.isError ? 'The topology could not be read.' : 'Reading the networks'}
                    </p>
                )}
            </Panel>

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
                                    onClick={() => set({ network: network.name })}
                                >
                                    {network.name}
                                </button>
                                {network.builtin ? <Badge>Built in</Badge> : null}
                            </span>
                        ),
                    },
                    { id: 'driver', header: 'Driver', sortable: true, cell: (network) => network.driver },
                    { id: 'scope', header: 'Scope', hideBelow: 'sm', cell: (network) => network.scope },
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
                                    {network.gateway === null ? '' : ` via ${network.gateway}`}
                                </span>
                            ),
                    },
                    {
                        id: 'attached',
                        header: 'Attached',
                        align: 'end',
                        sortable: true,
                        cell: (network) => network.attached,
                    },
                ]}
                sort={state.sort}
                onSortChange={(sort) => set({ sort })}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search networks"
                            placeholder="Search by name or subnet"
                            value={state.q}
                            onValueChange={(q) => set({ q })}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Driver"
                            value={state.driver}
                            onValueChange={(driver) => set({ driver: driver as (typeof DRIVERS)[number] })}
                            options={DRIVERS.map((driver) => ({
                                value: driver,
                                label: driver === 'all' ? 'All' : driver.charAt(0).toUpperCase() + driver.slice(1),
                            }))}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the networks" onRetry={() => void query.refetch()} />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No network matches"
                        hint="Clear the filters, or create a network for services to share."
                        action={
                            <Button variant="secondary" onClick={reset}>
                                Clear filters
                            </Button>
                        }
                    />
                }
                rowActions={(network) => [
                    { label: 'Inspect network', onSelect: () => set({ network: network.name }) },
                    {
                        label: 'Remove network',
                        onSelect: () => askRemove(network),
                        tone: 'danger',
                        separatorBefore: true,
                    },
                ]}
                rowActionsLabel={(network) => `Actions for ${network.name}`}
            />

            {selected ? (
                <NetworkSheet
                    network={selected}
                    attachments={selectedAttachments}
                    onClose={() => set({ network: '' })}
                    onRemove={setRemoving}
                />
            ) : null}

            <CreateNetworkSheet open={creating} onOpenChange={setCreating} existing={existing} />

            {removing ? (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setRemoving(null)
                    }}
                    title={`Remove network ${removing.name}?`}
                    consequence="The network and its address range are deleted from the swarm. Nothing is attached to it. This cannot be undone."
                    confirmLabel="Remove network"
                    confirmPhrase={removing.name}
                    pending={remove.pending}
                    onConfirm={() =>
                        remove.mutateAsync(removing).then(() => {
                            if (state.network === removing.name) set({ network: '' })
                        })
                    }
                />
            ) : null}
        </PageFrame>
    )
}
