'use client'

import { useMemo } from 'react'

import type { NetworkDnsZone } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    ReadError,
    SearchInput,
    Section,
    StatusMark,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { useNetworkDnsZones } from '../../hooks'
import { providerHref } from '../../provider/models/provider-model'

import { CouldNotRead, NameServers, UsedBy } from './small-parts'
import { usePlatformNetwork, useZoneUsage } from '../hooks/use-zones'
import {
    filterZones,
    platformDomainRole,
    sortZones,
    zoneStatus,
} from '../models/zone-model'

/** The zones page's address: the search text and the sort. */
const ZONES_URL = {
    q: param.string(),
    sort: param.sort(),
}

const ROLE_WORD = {
    exact: 'Platform’s public domain',
    contains: 'Holds the platform’s public domain',
} as const

/**
 * Every zone of one account: its status in words, its name servers, and the groups that use it.
 * A zone opens its records. A read that failed is said, never drawn as an empty list.
 */
export function ZonesTable({ providerId }: { providerId: string }) {
    const { state, set } = useUrlState(ZONES_URL)
    const zones = useNetworkDnsZones(providerId)
    const usage = useZoneUsage()
    const platform = usePlatformNetwork()
    const data = zones.data
    const all = data?.zones
    const rows = useMemo(
        () => sortZones(filterZones(all ?? [], state.q), state.sort),
        [all, state.q, state.sort]
    )
    const unread = data?.notChecked.includes('zones')
    const retry = () => {
        void zones.refetch()
    }

    const columns: DataTableColumn<NetworkDnsZone>[] = [
        {
            id: 'name',
            header: 'Zone',
            primary: true,
            sortable: true,
            cell: (zone) => {
                const role = platformDomainRole(
                    zone.name,
                    platform.publicDomain
                )
                const status = zoneStatus(zone.status)
                return (
                    <div className="space-y-1">
                        <AppLink
                            href={providerHref(providerId, 'zones', zone.id)}
                            className="text-primary font-mono text-sm font-medium break-all hover:underline"
                        >
                            {zone.name}
                        </AppLink>
                        {role === null ? null : (
                            <div>
                                <Badge>{ROLE_WORD[role]}</Badge>
                            </div>
                        )}
                        <div className="space-y-1 text-sm font-normal md:hidden">
                            <StatusMark tone={status.tone} word={status.word} />
                            <div>
                                <UsedBy
                                    uses={usage.usesOf(zone.name)}
                                    status={usage.status}
                                />
                            </div>
                        </div>
                    </div>
                )
            },
        },
        {
            id: 'status',
            header: 'Status',
            sortable: true,
            hideBelow: 'md',
            cell: (zone) => {
                const status = zoneStatus(zone.status)
                return <StatusMark tone={status.tone} word={status.word} />
            },
        },
        {
            id: 'nameServers',
            header: 'Name servers',
            hideBelow: 'lg',
            cell: (zone) => <NameServers servers={zone.nameServers} inline />,
        },
        {
            id: 'usedBy',
            header: 'Used by',
            hideBelow: 'md',
            cell: (zone) => (
                <UsedBy uses={usage.usesOf(zone.name)} status={usage.status} />
            ),
        },
    ]

    return (
        <Section
            title="Zones"
            description="The domains this account serves. Open one to read and change its DNS records."
        >
            <DataTable<NetworkDnsZone>
                caption="Zones of this account"
                rows={rows}
                getRowId={(zone) => zone.id}
                columns={columns}
                maxHeight="none"
                minWidth={480}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                loading={zones.isPending}
                toolbar={
                    <SearchInput
                        className="max-w-xs"
                        aria-label="Search zones"
                        placeholder="Search zones"
                        value={state.q}
                        onValueChange={(q) => {
                            set({ q })
                        }}
                        debounceMs={200}
                    />
                }
                error={
                    zones.isError && data === undefined ? (
                        <ReadError what="the zones" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    unread ? (
                        <div className="p-4">
                            <CouldNotRead
                                what="zones"
                                detail={data?.detail}
                                onRetry={retry}
                            />
                        </div>
                    ) : undefined
                }
                empty={
                    state.q !== '' && (all?.length ?? 0) > 0 ? (
                        <EmptyState
                            title={`No zone matches “${state.q}”`}
                            hint="Search by zone name, status or name server."
                            action={
                                <Button
                                    onClick={() => {
                                        set({ q: '' })
                                    }}
                                >
                                    Clear the search
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No zones in this account"
                            hint="A zone is a domain whose DNS this account serves. An empty list means the account has no domains yet, or its token cannot see them. In Cloudflare, check that the token includes Zone: Read and that it was made for the account that owns the domains."
                        />
                    )
                }
                footer={
                    data === undefined || unread ? undefined : (
                        <p
                            aria-live="polite"
                            className="text-muted-foreground px-4 py-3 text-sm"
                        >
                            {rows.length === data.total
                                ? `${String(data.total)} ${data.total === 1 ? 'zone' : 'zones'}`
                                : `${String(rows.length)} of ${String(data.total)} ${data.total === 1 ? 'zone' : 'zones'}`}
                        </p>
                    )
                }
            />
        </Section>
    )
}
