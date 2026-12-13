'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    EmptyState,
    InlineAlert,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SegmentedControl,
    SkeletonCard,
    Stack,
} from '@deployer/ui/dashboard'

import { useAccessCapabilities } from '@/domains/access/hooks'
import { AddProviderSheet } from '@/domains/network/components/dns-providers'
import {
    useNetworkDnsProviders,
    useNetworkTunnels,
} from '@/domains/network/hooks'
import { ProviderCard } from '@/domains/network/provider/components/provider-card'
import {
    attentionOf,
    attentionRank,
    providersSummary,
} from '@/domains/network/provider/models/provider-findings'
import { carriesPublicEdge } from '@/domains/network/provider/models/provider-usage'
import { toSource } from '@/domains/network/provider/hooks/use-provider-health'
import { useProviderUsages } from '@/domains/network/provider/hooks/use-provider-usage'
import { addableKinds } from '@/domains/network/provider/models/provider-model'

type Filter = 'all' | 'attention'

/**
 * Providers: the accounts the platform holds a token for. Each card says how the account is doing
 * and whether the platform leans on it; problems come first, and the account's page holds what it
 * does (zones, domains, tunnels).
 */
export default function ProvidersPage() {
    const caps = useAccessCapabilities()
    const denied = caps.known && !caps.can('dns.provider:read')
    const canWrite = !caps.known || caps.can('dns.provider:write')
    const providers = useNetworkDnsProviders(!denied)
    const tunnels = useNetworkTunnels(!denied)
    const [adding, setAdding] = useState(false)
    const [filter, setFilter] = useState<Filter>('all')
    const data = providers.data
    const usages = useProviderUsages(
        data?.providers.map((provider) => provider.id) ?? []
    )

    const tunnelsState =
        tunnels.data !== undefined
            ? 'read'
            : tunnels.isError
              ? 'unread'
              : 'loading'
    const tunnelsSource = toSource(tunnels)
    const intro =
        addableKinds()[0]?.blurb ??
        'An account gives the platform DNS and tunnels.'
    const empty = data?.providers.length === 0 && data.notChecked.length === 0

    const rows = (data?.providers ?? [])
        .map((provider) => ({
            provider,
            attention: attentionOf(provider, tunnelsSource),
        }))
        .sort(
            (a, b) =>
                attentionRank(a.attention.level) -
                    attentionRank(b.attention.level) ||
                a.provider.name.localeCompare(b.provider.name)
        )
    const needing = rows.filter((row) => row.attention.needsAttention).length
    const visible =
        filter === 'attention'
            ? rows.filter((row) => row.attention.needsAttention)
            : rows

    const addButton = canWrite ? (
        <Button
            variant="primary"
            onClick={() => {
                setAdding(true)
            }}
        >
            Add provider
        </Button>
    ) : null

    return (
        <PageFrame>
            <PageHeader
                title="Providers"
                description="The accounts the platform holds a token for. What an account can do decides which pages it has: DNS zones and records, domains, tunnels."
                actions={
                    denied ? undefined : (
                        <>
                            <Button
                                variant="secondary"
                                loading={
                                    providers.isFetching || tunnels.isFetching
                                }
                                onClick={() => {
                                    void providers.refetch()
                                    void tunnels.refetch()
                                }}
                            >
                                <RefreshCw aria-hidden />
                                Refresh
                            </Button>
                            {addButton}
                        </>
                    )
                }
            />

            {denied ? (
                <InlineAlert title="Not available to your role">
                    Your role cannot read the provider accounts. Ask someone who
                    administers the platform if you need them.
                </InlineAlert>
            ) : data === undefined ? (
                providers.isError ? (
                    <ReadError
                        what="the provider accounts"
                        onRetry={() => void providers.refetch()}
                    />
                ) : (
                    <Stack gap={4}>
                        <SkeletonCard lines={3} />
                        <SkeletonCard lines={3} />
                    </Stack>
                )
            ) : (
                <>
                    {data.notChecked.includes('dnsProviders') ? (
                        <NotChecked
                            sources={['the provider accounts']}
                            onRetry={() => void providers.refetch()}
                        >
                            The provider accounts could not be read, so none is
                            listed. This is not a statement that none is
                            connected.
                        </NotChecked>
                    ) : null}
                    {providers.isError ? (
                        <NotChecked
                            sources={['the latest accounts']}
                            onRetry={() => void providers.refetch()}
                        >
                            The last refresh failed. What is shown may be out of
                            date.
                        </NotChecked>
                    ) : null}

                    {empty ? (
                        <Panel>
                            <EmptyState
                                title="No provider connected"
                                hint={`${intro} The token is checked with the provider, stored encrypted and never shown again.`}
                                action={addButton}
                            />
                        </Panel>
                    ) : rows.length === 0 ? null : (
                        <>
                            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                                <p className="text-muted-foreground text-sm">
                                    {providersSummary(rows.length, needing)}
                                </p>
                                <SegmentedControl
                                    aria-label="Show accounts"
                                    value={filter}
                                    onValueChange={(next) => {
                                        setFilter(
                                            next === 'attention'
                                                ? 'attention'
                                                : 'all'
                                        )
                                    }}
                                    options={[
                                        { value: 'all', label: 'All' },
                                        {
                                            value: 'attention',
                                            label: 'Needs attention',
                                        },
                                    ]}
                                />
                            </div>
                            {visible.length === 0 ? (
                                <Panel>
                                    <EmptyState
                                        title="Nothing needs attention"
                                        hint="Every account is working, or could not be checked. An account that could not be checked is marked on its card."
                                        action={
                                            <Button
                                                onClick={() => {
                                                    setFilter('all')
                                                }}
                                            >
                                                Show all accounts
                                            </Button>
                                        }
                                    />
                                </Panel>
                            ) : (
                                <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                                    {visible.map(({ provider, attention }) => (
                                        <li
                                            key={provider.id}
                                            className="min-w-0"
                                        >
                                            <ProviderCard
                                                provider={provider}
                                                tunnels={tunnels.data?.accounts.find(
                                                    (account) =>
                                                        account.providerId ===
                                                        provider.id
                                                )}
                                                tunnelsState={tunnelsState}
                                                carriesEdge={
                                                    tunnels.data === undefined
                                                        ? null
                                                        : carriesPublicEdge(
                                                              tunnels.data,
                                                              provider.id
                                                          )
                                                }
                                                usage={
                                                    usages?.get(provider.id) ??
                                                    null
                                                }
                                                attention={attention.reasons}
                                            />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </>
                    )}
                </>
            )}

            {canWrite && !denied ? (
                <AddProviderSheet open={adding} onOpenChange={setAdding} />
            ) : null}
        </PageFrame>
    )
}
