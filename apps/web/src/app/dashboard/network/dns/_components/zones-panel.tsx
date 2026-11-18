'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { EmptyState } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { Status } from '@/components/dashboard/status/Status'
import { FormField } from '@/components/forms'
import {
    useCloudflareRecords,
    useCloudflareZones,
    useDNSProviders,
} from '@/domains/dns-providers/hooks'
import { useCan } from '@/lib/access/permissions'
import { cn } from '@/lib/utils'

import { isEditableType } from '../_utils/records'
import { DNS_RECORD_TYPES, Route as dnsRoute } from '../route.info'

import {
    isZoneBrowsable,
    providerWord,
    type ProviderSummary,
} from './provider-summary'
import { ZoneRecords } from './zone-records'

const PAGE_SIZE = 50

const TYPE_ITEMS = [
    { value: 'any', label: 'Any type' },
    ...DNS_RECORD_TYPES.map((type) => ({ value: type, label: type })),
]

/**
 * Zones — the account roster, the zones each account can see, and the records
 * of one zone.
 *
 * The account is chosen explicitly (`?provider=`) and the zone after it
 * (`?zone=`): nothing is resolved behind the operator's back, so the table's
 * writes land in the zone printed above it (`wave-4/05` D-05).
 *
 * ponytail: one route with `?provider=&zone=` instead of a per-provider detail
 * route. Add `/network/dns/[providerId]` when a zone needs its own linkable
 * page; until then the query params are the address and Back restores them.
 */
export function ZonesPanel() {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(dnsRoute.search, {
        history: 'replace',
    })
    const providers = useDNSProviders()
    const canWrite = useCan('dns.provider:write')

    function openProviders() {
        setQuery({ tab: 'providers' })
    }

    if (providers.isPending) {
        return <DeferredLoading busy shape="table" rows={5} />
    }
    if (providers.error !== null) {
        return (
            <PageError
                title="Could not read the DNS accounts"
                message={providers.error.message}
                onRetry={() => {
                    void providers.refetch()
                }}
            />
        )
    }

    const accounts: readonly ProviderSummary[] = providers.data.providers
    const selected = accounts.find((entry) => entry.id === query.provider)
    const browsable = selected !== undefined && isZoneBrowsable(selected)

    return (
        <div className="grid gap-4 md:grid-cols-[240px_1fr]">
            <aside className="space-y-4" aria-label="DNS providers and zones">
                <section className="space-y-2">
                    <h2 className="text-sm font-medium">Providers</h2>
                    {accounts.length === 0 ? (
                        <EmptyState
                            title="No DNS provider"
                            reason="A provider with a token is what lets the console read or write a zone."
                            action={{
                                label: 'Add a provider',
                                onClick: openProviders,
                            }}
                            compact
                        />
                    ) : (
                        <ul className="space-y-1">
                            {accounts.map((account) => {
                                const active = account.id === selected?.id
                                return (
                                    <li key={account.id}>
                                        <button
                                            type="button"
                                            aria-current={
                                                active ? 'true' : undefined
                                            }
                                            onClick={() => {
                                                setQuery({
                                                    provider: account.id,
                                                    zone: '',
                                                    page: 1,
                                                    sel: [],
                                                })
                                            }}
                                            className={cn(
                                                'focus-visible:ring-ring flex w-full flex-col items-start gap-1 rounded-md px-2 py-1.5 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none',
                                                active
                                                    ? 'bg-primary/10 text-primary'
                                                    : 'hover:bg-muted/50'
                                            )}
                                        >
                                            <span className="flex w-full items-center justify-between gap-2">
                                                <span className="truncate font-medium">
                                                    {account.name}
                                                </span>
                                                <Status
                                                    model="provider"
                                                    value={providerWord(
                                                        account
                                                    )}
                                                    size="sm"
                                                />
                                            </span>
                                            <span className="text-muted-foreground font-mono text-[11px]">
                                                {account.providerType}
                                            </span>
                                        </button>
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                    {selected === undefined || browsable ? null : (
                        <p className="text-muted-foreground text-xs">
                            {selected.providerType} exposes no zone browser on
                            this API; only Cloudflare accounts are browsable
                            here.
                        </p>
                    )}
                </section>

                {browsable ? (
                    <ZoneRoster
                        providerId={selected.id}
                        zoneId={query.zone}
                        onSelect={(zoneId) => {
                            setQuery({ zone: zoneId, page: 1, sel: [] })
                        }}
                        onManageAccounts={openProviders}
                    />
                ) : null}
            </aside>

            <section aria-label="Zone records">
                {selected === undefined ? (
                    <EmptyState
                        title="Choose an account"
                        reason="The zones of the selected account are listed beside it; pick one to see its records."
                        action={{
                            label: 'Manage accounts',
                            onClick: openProviders,
                        }}
                    />
                ) : browsable ? (
                    <ZoneContent
                        providerId={selected.id}
                        zoneId={query.zone}
                        onSelectZone={(zoneId) => {
                            setQuery({ zone: zoneId, page: 1, sel: [] })
                        }}
                        onManageAccounts={openProviders}
                        canWrite={canWrite}
                    />
                ) : (
                    <EmptyState
                        title="No zone list for this account"
                        reason="Provider variants other than Cloudflare do not expose zones or records through this API, so nothing can be read back or edited here."
                        action={{
                            label: 'Manage accounts',
                            onClick: openProviders,
                        }}
                    />
                )}
            </section>
        </div>
    )
}

/** The 240 px zone roster for the selected account. Mounted only for a browsable account. */
function ZoneRoster({
    providerId,
    zoneId,
    onSelect,
    onManageAccounts,
}: {
    providerId: string
    zoneId: string
    onSelect: (zoneId: string) => void
    onManageAccounts: () => void
}) {
    const zones = useCloudflareZones(providerId)

    return (
        <section className="space-y-2">
            <h2 className="text-sm font-medium">Zones</h2>
            {zones.isPending ? (
                <p className="text-muted-foreground text-xs">Reading zones…</p>
            ) : zones.error !== null ? (
                <PageError
                    register="blocked"
                    title="Could not read the zones"
                    message={zones.error.message}
                    onRetry={() => {
                        void zones.refetch()
                    }}
                />
            ) : zones.data.zones.length === 0 ? (
                <EmptyState
                    title="No zone visible"
                    reason="The token may not be scoped to this account's zones, or the account owns none."
                    action={{
                        label: 'Manage accounts',
                        onClick: onManageAccounts,
                    }}
                    compact
                />
            ) : (
                <ul className="space-y-1">
                    {zones.data.zones.map((zone) => {
                        const active = zone.id === zoneId
                        return (
                            <li key={zone.id}>
                                <button
                                    type="button"
                                    aria-current={active ? 'true' : undefined}
                                    onClick={() => {
                                        onSelect(zone.id)
                                    }}
                                    className={cn(
                                        'focus-visible:ring-ring flex w-full flex-col items-start gap-1 rounded-md px-2 py-1.5 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none',
                                        active
                                            ? 'bg-primary/10 text-primary'
                                            : 'hover:bg-muted/50'
                                    )}
                                >
                                    <span className="w-full truncate font-mono text-xs">
                                        {zone.name}
                                    </span>
                                    <Badge
                                        variant="outline"
                                        className="font-normal"
                                    >
                                        {zone.status}
                                    </Badge>
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
        </section>
    )
}

/** The record table for the selected zone, or the empty state that explains why there is none. */
function ZoneContent({
    providerId,
    zoneId,
    onSelectZone,
    onManageAccounts,
    canWrite,
}: {
    providerId: string
    zoneId: string
    onSelectZone: (zoneId: string) => void
    onManageAccounts: () => void
    canWrite: boolean
}) {
    const zones = useCloudflareZones(providerId)

    if (zones.isPending) return <DeferredLoading busy shape="table" rows={5} />
    if (zones.error !== null) {
        return (
            <PageError
                title="Could not read the zones"
                message={zones.error.message}
                onRetry={() => {
                    void zones.refetch()
                }}
            />
        )
    }

    const zone = zones.data.zones.find((entry) => entry.id === zoneId)
    if (zoneId !== '' && zone === undefined) {
        return (
            <EmptyState
                title="That zone is not visible"
                reason="The zone named in the address is not in this account's list — it may have been deleted, or the token's scope changed."
                action={{
                    label: 'Choose a zone',
                    onClick: () => {
                        onSelectZone('')
                    },
                }}
            />
        )
    }
    if (zone === undefined) {
        return (
            <EmptyState
                title="Choose a zone"
                reason="Its records are listed and edited here, one zone at a time, so every write names the zone it lands in."
                action={{
                    label: 'Manage accounts',
                    onClick: onManageAccounts,
                }}
            />
        )
    }

    return (
        <ZoneRecordBrowser
            providerId={providerId}
            zoneId={zone.id}
            zoneName={zone.name}
            canWrite={canWrite}
        />
    )
}

function ZoneRecordBrowser({
    providerId,
    zoneId,
    zoneName,
    canWrite,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    canWrite: boolean
}) {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(dnsRoute.search, {
        history: 'replace',
        delay: 300,
    })
    const records = useCloudflareRecords(providerId, zoneId, {
        type: query.type === 'any' ? undefined : query.type,
        name: query.q === '' ? undefined : query.q,
        page: query.page,
        pageSize: PAGE_SIZE,
    })

    const filterActive = query.type !== 'any' || query.q !== ''

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1.5">
                    <Label htmlFor="record-filter-type">Type</Label>
                    <Select
                        value={query.type}
                        onValueChange={(next) => {
                            if (next === 'any' || isEditableType(next)) {
                                setQuery({ type: next, page: 1, sel: [] })
                            }
                        }}
                    >
                        <SelectTrigger id="record-filter-type" className="w-36">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {TYPE_ITEMS.map((item) => (
                                <SelectItem key={item.value} value={item.value}>
                                    {item.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                <div className="w-64">
                    <FormField
                        label="Name"
                        hint="Exact record name, e.g. apps.example.com."
                    >
                        <Input
                            value={query.q}
                            autoComplete="off"
                            spellCheck={false}
                            onChange={(event) => {
                                setQuery({ q: event.target.value, page: 1 })
                            }}
                        />
                    </FormField>
                </div>

                {filterActive ? (
                    <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                            setQuery({ type: 'any', q: '', page: 1, sel: [] })
                        }}
                    >
                        Clear filters
                    </Button>
                ) : null}
            </div>

            <ZoneRecords
                providerId={providerId}
                zoneId={zoneId}
                zoneName={zoneName}
                records={records.data?.records ?? []}
                total={records.data?.total ?? 0}
                page={records.data?.page ?? query.page}
                pageSize={records.data?.pageSize ?? PAGE_SIZE}
                isLoading={records.isPending}
                isFetching={records.isFetching}
                error={records.error}
                onRetry={() => {
                    void records.refetch()
                }}
                onPageChange={(page) => {
                    setQuery({ page, sel: [] })
                }}
                canWrite={canWrite}
                filterActive={filterActive}
                onClearFilters={() => {
                    setQuery({ type: 'any', q: '', page: 1, sel: [] })
                }}
                selectedIds={query.sel}
                onSelectionChange={(sel) => {
                    setQuery({ sel })
                }}
            />
        </div>
    )
}
