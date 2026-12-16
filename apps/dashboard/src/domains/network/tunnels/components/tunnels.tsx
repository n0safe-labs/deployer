'use client'

import { useState } from 'react'

import type { NetworkTunnel } from '@deployer/bff-contracts'
import {
    Button,
    EmptyState,
    InlineAlert,
    NotChecked,
    SkeletonCard,
} from '@deployer/ui/dashboard'

import { CreateTunnelSheet } from './create-tunnel-sheet'
import { RemoveTunnelDialog } from './remove-tunnel-dialog'
import { TunnelCard, type EdgeContext } from './tunnel-card'
import { TunnelDetailSheet } from './tunnel-detail-sheet'
import { orderTunnels } from '../models/tunnel-model'
import { useProviderTunnels } from '../hooks/use-tunnels'

/**
 * The tunnels of one provider, as cards: running ones first, and the one that carries the public
 * edge says what runs behind it. A failed read is an error with a retry, never an empty list.
 */
export function TunnelsView({ providerId }: { providerId: string }) {
    const data = useProviderTunnels(providerId)
    const [creating, setCreating] = useState(false)
    const [inspecting, setInspecting] = useState<NetworkTunnel | null>(null)
    const [removing, setRemoving] = useState<NetworkTunnel | null>(null)

    if (data.isPending) return <SkeletonCard lines={4} />
    if (data.failed) {
        return (
            <InlineAlert
                tone="danger"
                title="Could not list tunnels"
                action={
                    <Button size="sm" onClick={data.refetch}>
                        Try again
                    </Button>
                }
            >
                The API did not answer. This is not the same as the account
                having no tunnel.
            </InlineAlert>
        )
    }

    const { account, excluded } = data
    const edge: EdgeContext = {
        lane: data.lane,
        lanesNotChecked: data.lanesNotChecked,
        records: data.laneRecords,
        routes: data.routes,
    }
    const sources = data.notChecked.map((source) =>
        source === 'dnsProviders' ? 'the DNS accounts' : 'the lanes'
    )

    return (
        <div className="space-y-6">
            <p className="text-muted-foreground max-w-prose text-sm">
                Tunnels carry traffic from Cloudflare to the platform without
                opening a port.
            </p>

            {data.stale ? (
                <InlineAlert
                    tone="warn"
                    title="This page may be out of date"
                    action={
                        <Button size="sm" onClick={data.refetch}>
                            Try again
                        </Button>
                    }
                >
                    The last refresh failed, so you are seeing what was read
                    before.
                </InlineAlert>
            ) : null}

            <NotChecked sources={sources} onRetry={data.refetch}>
                {data.notChecked.includes('dnsProviders')
                    ? 'The DNS accounts could not be read, so this account’s tunnels may be missing.'
                    : 'The lanes could not be read, so the tunnel the public lane runs on is not marked.'}
            </NotChecked>

            {account === null ? (
                excluded === null ? (
                    data.notChecked.includes('dnsProviders') ? null : (
                        <EmptyState
                            title="This account does not run tunnels"
                            hint="Turn on tunnel management for this account, then its tunnels are listed here."
                        />
                    )
                ) : (
                    <EmptyState
                        title="This account cannot run tunnels"
                        hint={excluded.reason}
                    />
                )
            ) : (
                <AccountTunnels
                    providerName={account.providerName}
                    tunnels={account.tunnels}
                    readError={account.readError}
                    edge={edge}
                    onCreate={() => {
                        setCreating(true)
                    }}
                    onInspect={setInspecting}
                    onRemove={setRemoving}
                    onRetry={data.refetch}
                />
            )}

            {creating && account !== null ? (
                <CreateTunnelSheet
                    providerId={providerId}
                    providerName={account.providerName}
                    takenNames={account.tunnels.flatMap((tunnel) =>
                        tunnel.name === null ? [] : [tunnel.name]
                    )}
                    onClose={() => {
                        setCreating(false)
                    }}
                />
            ) : null}

            {inspecting === null ? null : (
                <TunnelDetailSheet
                    providerId={providerId}
                    tunnel={inspecting}
                    onClose={() => {
                        setInspecting(null)
                    }}
                />
            )}

            <RemoveTunnelDialog
                providerId={providerId}
                providerName={account?.providerName ?? 'the provider'}
                tunnel={removing}
                edge={edge}
                onClose={() => {
                    setRemoving(null)
                }}
            />
        </div>
    )
}

function AccountTunnels({
    providerName,
    tunnels,
    readError,
    edge,
    onCreate,
    onInspect,
    onRemove,
    onRetry,
}: {
    providerName: string
    tunnels: NetworkTunnel[]
    readError: string | null
    edge: EdgeContext
    onCreate: () => void
    onInspect: (tunnel: NetworkTunnel) => void
    onRemove: (tunnel: NetworkTunnel) => void
    onRetry: () => void
}) {
    if (readError !== null) {
        return (
            <InlineAlert
                tone="danger"
                title={`Could not list tunnels: ${readError}`}
                action={
                    <Button size="sm" onClick={onRetry}>
                        Try again
                    </Button>
                }
            >
                {providerName} did not return the list. This is not the same as
                having no tunnel.
            </InlineAlert>
        )
    }
    if (tunnels.length === 0) {
        return (
            <EmptyState
                title="No tunnel on this account"
                hint="Create one to route a hostname to this stack without opening a port."
                action={
                    <Button variant="primary" onClick={onCreate}>
                        Create a tunnel
                    </Button>
                }
            />
        )
    }
    return (
        <section
            aria-label={`Tunnels of ${providerName}`}
            className="space-y-4"
        >
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-xl heading-tight font-semibold">
                    {tunnels.length === 1
                        ? '1 tunnel'
                        : `${String(tunnels.length)} tunnels`}
                </h2>
                <Button variant="primary" size="sm" onClick={onCreate}>
                    Create a tunnel
                </Button>
            </div>
            <ul className="grid gap-4">
                {orderTunnels(tunnels).map((tunnel) => (
                    <li key={tunnel.id}>
                        <TunnelCard
                            tunnel={tunnel}
                            edge={edge}
                            onInspect={() => {
                                onInspect(tunnel)
                            }}
                            onRemove={() => {
                                onRemove(tunnel)
                            }}
                        />
                    </li>
                ))}
            </ul>
        </section>
    )
}
