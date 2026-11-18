'use client'

import { Download, RefreshCw, Search } from 'lucide-react'
import { useMemo } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { PageFrame } from '@/components/dashboard'
import { PartialBanner } from '@/components/dashboard/PageStates'
import {
    useDockerNetworkList,
    useDockerRuntimeEventSubscriber,
    useDockerVolumeList,
} from '@/domains/docker/hooks'
import { downloadText, exportRows } from '@/lib/export'
import { formatBytes, formatNumber } from '@/lib/format'
import { formatSort } from '@/lib/query'
import { cn } from '@/lib/utils'

import { NetworksTable } from './_components/networks-table'
import { StorageDetailSheet } from './_components/storage-detail-sheet'
import { VolumesTable } from './_components/volumes-table'
import { NETWORK_READ_LIMIT, VOLUME_READ_LIMIT } from './_utils/limits'
import {
    filterNetworks,
    isBuiltInNetwork,
    sortNetworks,
    splitBuiltInNetworks,
} from './_utils/networks'
import { filterVolumes, isVolumeInUse, sortVolumes } from './_utils/volumes'
import { Route as storageRoute } from './route.info'

const KINDS = [
    { value: 'networks', label: 'Networks' },
    { value: 'volumes', label: 'Volumes' },
] as const

const VIEWS = [
    { value: 'all', label: 'All' },
    { value: 'in-use', label: 'In use' },
    { value: 'unused', label: 'Unused' },
] as const

const TAB_ACTIVE =
    'bg-primary/10 text-primary ring-primary/20 ring-1'
const TAB_IDLE =
    'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
const TAB_BASE =
    'focus-visible:ring-ring inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none'

export function DockerStorageSkeleton() {
    return (
        <PageFrame
            template="list"
            eyebrow="Docker"
            title="Storage"
            description="Volumes hold data; networks connect containers. Both are read from this node's engine."
        />
    )
}

/**
 * Storage — the two object lists the engine reports on this node, behind one
 * route and one toolbar. `?kind=` picks the list; `?volume=` / `?network=` open
 * the facts sheet, so a selection survives reload and Back closes it.
 *
 * The read is the whole inventory (the contract caps at 100 volumes / 500
 * networks) because the list's server-side `name` filter is a no-op and no usage
 * predicate exists. Search, usage and sort are therefore applied to the loaded
 * rows and the count line names the cap when `meta.total` exceeds them.
 */
export function DockerStorageView() {
    const [query, setFilters] = useSafeQueryParamStatesFromZod(
        storageRoute.search,
        { history: 'replace' }
    )
    // Tabs and the sheet are navigations: Back walks them out.
    const [, setNav] = useSafeQueryParamStatesFromZod(storageRoute.search, {
        history: 'push',
    })

    const kind = query.kind
    const volumeQuery = useDockerVolumeList({
        query: {
            limit: kind === 'volumes' ? VOLUME_READ_LIMIT : 1,
            offset: 0,
        },
    })
    const networkQuery = useDockerNetworkList({
        query: {
            limit: kind === 'networks' ? NETWORK_READ_LIMIT : 1,
            offset: 0,
        },
    })

    // The docker layout owns the one runtime stream; these subscribe to it.
    const { refetch: refetchVolumes } = volumeQuery
    const { refetch: refetchNetworks } = networkQuery
    useDockerRuntimeEventSubscriber({
        cooldownMs: 1000,
        filter: (event) => event.source === 'volume',
        onEvent: () => {
            void refetchVolumes()
        },
    })
    useDockerRuntimeEventSubscriber({
        cooldownMs: 1000,
        filter: (event) => event.source === 'network',
        onEvent: () => {
            void refetchNetworks()
        },
    })

    const volumes = volumeQuery.data?.data ?? []
    const networks = networkQuery.data?.data ?? []
    const volumeTotal = volumeQuery.data?.meta.total ?? null
    const networkTotal = networkQuery.data?.meta.total ?? null

    const volumesInUse = useMemo(
        () => volumes.filter(isVolumeInUse).length,
        [volumes]
    )
    const networksInUse = useMemo(
        () =>
            networks.filter((network) => network.containerIds.length > 0)
                .length,
        [networks]
    )
    const builtInCount = useMemo(
        () =>
            networks.filter((network) => isBuiltInNetwork(network.name))
                .length,
        [networks]
    )

    const volumeSort = useMemo(
        () =>
            sortVolumes(
                filterVolumes(volumes, {
                    query: query.q,
                    view: query.view,
                }),
                query.sort
            ),
        [volumes, query.q, query.view, query.sort]
    )
    const networkSort = useMemo(() => {
        const filtered = sortNetworks(
            filterNetworks(networks, {
                query: query.q,
                view: query.view,
            }),
            query.sort
        )
        return {
            ...splitBuiltInNetworks(filtered.rows),
            sort: filtered.sort,
        }
    }, [networks, query.q, query.view, query.sort])

    const activeRows = kind === 'volumes' ? volumes : networks
    const activeTotal = kind === 'volumes' ? volumeTotal : networkTotal
    const isFetching =
        kind === 'volumes' ? volumeQuery.isFetching : networkQuery.isFetching
    const hasError =
        kind === 'volumes' ? volumeQuery.isError : networkQuery.isError
    const refetchActive = () => {
        void (kind === 'volumes'
            ? volumeQuery.refetch()
            : networkQuery.refetch())
    }
    const hasFilters = query.q.trim() !== '' || query.view !== 'all'
    const noun = kind === 'volumes' ? 'volumes' : 'networks'

    const countLine =
        kind === 'volumes'
            ? `${formatNumber(volumes.length)} volume${volumes.length === 1 ? '' : 's'} · ${formatNumber(volumesInUse)} in use · ${formatNumber(volumes.length - volumesInUse)} unused`
            : `${formatNumber(networks.length)} network${networks.length === 1 ? '' : 's'} · ${formatNumber(networksInUse)} in use · ${formatNumber(builtInCount)} built-in`

    const truncated = activeTotal !== null && activeTotal > activeRows.length

    function exportActive() {
        const filters = { kind, q: query.q, view: query.view }
        const generated = new Date()
        const file =
            kind === 'volumes'
                ? exportRows(
                      volumeSort.rows.map((volume) => ({
                          Volume: volume.name,
                          Mountpoint: volume.mountpoint ?? '—',
                          Size: formatBytes(volume.sizeBytes),
                          'Used by': isVolumeInUse(volume)
                              ? `${formatNumber(volume.usedByContainerIds.length)} container${volume.usedByContainerIds.length === 1 ? '' : 's'}`
                              : 'unused',
                          Updated: volume.updatedAt,
                      })),
                      {
                          route: 'docker/storage',
                          filename: 'docker-volumes',
                          filters,
                          columns: [
                              'Volume',
                              'Mountpoint',
                              'Size',
                              'Used by',
                              'Updated',
                          ],
                          generated,
                      }
                  )
                : exportRows(
                      [...networkSort.regular, ...networkSort.builtIn].map(
                          (network) => ({
                              Network: network.name,
                              Driver: network.driver,
                              Subnet: network.subnet ?? '—',
                              Attached:
                                  network.containerIds.length === 0
                                      ? 'unused'
                                      : `${formatNumber(network.containerIds.length)} container${network.containerIds.length === 1 ? '' : 's'}`,
                              Created: network.createdAt,
                          })
                      ),
                      {
                          route: 'docker/storage',
                          filename: 'docker-networks',
                          filters,
                          columns: [
                              'Network',
                              'Driver',
                              'Subnet',
                              'Attached',
                              'Created',
                          ],
                          generated,
                      }
                  )
        downloadText(file.csv, file.filename, 'text/csv;charset=utf-8')
    }

    return (
        <PageFrame
            template="list"
            eyebrow="Docker"
            title="Storage"
            description="Volumes hold data; networks connect containers. Both are read from this node's engine."
            actions={
                <>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 gap-1.5"
                        disabled={isFetching}
                        onClick={refetchActive}
                    >
                        <RefreshCw
                            className={cn(
                                'size-3.5',
                                isFetching &&
                                    'animate-spin motion-reduce:animate-none'
                            )}
                            aria-hidden
                        />
                        {isFetching ? 'Refreshing…' : 'Refresh'}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 gap-1.5"
                        disabled={activeRows.length === 0}
                        onClick={exportActive}
                    >
                        <Download className="size-3.5" aria-hidden />
                        Export
                    </Button>
                </>
            }
        >
            <nav aria-label="Storage kind" className="flex items-center gap-1">
                {KINDS.map((entry) => {
                    const pressed = kind === entry.value
                    const count =
                        entry.value === 'volumes' ? volumeTotal : networkTotal
                    return (
                        <button
                            key={entry.value}
                            type="button"
                            aria-pressed={pressed}
                            onClick={() => {
                                setNav({
                                    kind: entry.value,
                                    volume: '',
                                    network: '',
                                })
                            }}
                            className={cn(
                                TAB_BASE,
                                pressed ? TAB_ACTIVE : TAB_IDLE
                            )}
                        >
                            {entry.label}
                            <span className="tabular-nums">
                                {formatNumber(count)}
                            </span>
                        </button>
                    )
                })}
            </nav>

            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 basis-56">
                    <Search
                        className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4"
                        aria-hidden
                    />
                    <Input
                        type="search"
                        value={query.q}
                        onChange={(event) => {
                            setFilters({ q: event.target.value })
                        }}
                        placeholder={
                            kind === 'volumes'
                                ? 'Search name, mountpoint, driver…'
                                : 'Search name, ID, subnet…'
                        }
                        aria-label={`Search ${noun}`}
                        className="h-9 pl-9"
                    />
                </div>
                <div
                    role="group"
                    aria-label="Usage"
                    className="flex items-center gap-1"
                >
                    {VIEWS.map((view) => {
                        const pressed = query.view === view.value
                        return (
                            <button
                                key={view.value}
                                type="button"
                                aria-pressed={pressed}
                                onClick={() => {
                                    setFilters({ view: view.value })
                                }}
                                className={cn(
                                    'focus-visible:ring-ring inline-flex h-9 items-center rounded-md border px-3 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none',
                                    pressed
                                        ? 'border-border/70 bg-muted text-foreground font-medium'
                                        : 'text-muted-foreground hover:text-foreground border-transparent'
                                )}
                            >
                                {view.label}
                            </button>
                        )
                    })}
                </div>
            </div>

            <p className="text-muted-foreground text-sm tabular-nums">
                {countLine}
            </p>

            {truncated ? (
                <p className="text-status-pending text-sm tabular-nums">
                    The engine reports {formatNumber(activeTotal)} {noun}; this
                    table lists the first{' '}
                    {formatNumber(activeRows.length)}.
                </p>
            ) : null}

            {hasError && activeRows.length > 0 ? (
                <PartialBanner
                    message="The last refresh failed; these rows may be out of date."
                    onRetry={refetchActive}
                />
            ) : null}

            {kind === 'volumes' ? (
                <VolumesTable
                    rows={volumeSort.rows}
                    sort={volumeSort.sort}
                    onSortChange={(next) => {
                        setFilters({ sort: formatSort(next.key, next.dir) })
                    }}
                    onOpen={(id) => {
                        setNav({ volume: id })
                    }}
                    isLoading={volumeQuery.isLoading}
                    isFetching={volumeQuery.isFetching}
                    error={volumeQuery.error}
                    onRetry={() => {
                        void volumeQuery.refetch()
                    }}
                    hasFilters={hasFilters}
                    onClearFilters={() => {
                        setFilters({ q: '', view: 'all' })
                    }}
                />
            ) : (
                <NetworksTable
                    rows={networkSort.regular}
                    builtIn={networkSort.builtIn}
                    sort={networkSort.sort}
                    onSortChange={(next) => {
                        setFilters({ sort: formatSort(next.key, next.dir) })
                    }}
                    onOpen={(id) => {
                        setNav({ network: id })
                    }}
                    isLoading={networkQuery.isLoading}
                    isFetching={networkQuery.isFetching}
                    error={networkQuery.error}
                    onRetry={() => {
                        void networkQuery.refetch()
                    }}
                    hasFilters={hasFilters}
                    onClearFilters={() => {
                        setFilters({ q: '', view: 'all' })
                    }}
                />
            )}

            <StorageDetailSheet
                kind={kind === 'volumes' ? 'volume' : 'network'}
                volume={
                    kind === 'volumes'
                        ? (volumes.find(
                              (volume) => volume.id === query.volume
                          ) ?? null)
                        : null
                }
                network={
                    kind === 'networks'
                        ? (networks.find(
                              (network) => network.id === query.network
                          ) ?? null)
                        : null
                }
                open={
                    kind === 'volumes'
                        ? query.volume !== ''
                        : query.network !== ''
                }
                onOpenChange={(next) => {
                    if (next) return
                    setNav(
                        kind === 'volumes' ? { volume: '' } : { network: '' }
                    )
                }}
            />
        </PageFrame>
    )
}
