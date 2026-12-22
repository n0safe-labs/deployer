'use client'

import { useMemo, useState } from 'react'

import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    Num,
    PageFrame,
    PageHeader,
    ReadError,
    SearchInput,
    Sheet,
    SheetContent,
    StatusMark,
    Time,
    type Tone,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import { RegistryIntegrationPanel } from '@/domains/integrations/components/integration-overview'
import { EmbeddedRegistryPanel } from '@/domains/registries/components/embedded-registry-panel'
import { RegistryBrowserSheet } from '@/domains/registries/components/registry-browser-sheet'
import { RegistryMutationsSheet } from '@/domains/registries/components/registry-mutations-sheet'
import {
    useDeleteRegistry,
    useRegistries,
    useRegistryDependants,
    useRegistryImageCounts,
    useTestRegistry,
} from '@/domains/registries/hooks'
import {
    hostOf,
    isAccessDenied,
    typeLabel,
    type Registry,
    type RegistryProbe,
} from '@/domains/registries/model'
import type { RegistryBrowserTarget } from '@/domains/registries/models/browse-model'
import { mutationsCopy } from '@/domains/registries/models/mutations-copy'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Services } from '@/routes'
import { usePush } from '@/routes/hooks'

import { RegistrySheet } from './_components/registry-sheet'

const STATUS: Record<
    'reachable' | 'unauthorized',
    { tone: Tone; word: string }
> = {
    reachable: { tone: 'live', word: 'Reachable' },
    // Not every failure is an auth failure: the detail cell carries the
    // registry's own status and sentence, this word only says "refused".
    unauthorized: { tone: 'fault', word: 'Refused' },
}

const LIST = {
    q: param.string(),
    sort: param.sort({ id: 'name', direction: 'asc' }),
}

export default function RegistriesPage() {
    const pushServices = usePush(Services)
    const { state, set } = useUrlState(LIST)
    const canWrite = useCan('registry:write')
    const query = useRegistries()
    const registries = useMemo(() => query.data?.registries ?? [], [query.data])
    const counts = useRegistryImageCounts(registries)
    const rows = useMemo(() => {
        const needle = state.q.trim().toLowerCase()
        const filtered = registries.filter(
            (registry) =>
                needle === '' ||
                registry.name.toLowerCase().includes(needle) ||
                registry.host.toLowerCase().includes(needle) ||
                typeLabel(registry.kind).toLowerCase().includes(needle) ||
                registry.username.toLowerCase().includes(needle)
        )
        const sort = state.sort
        if (sort === null) return filtered
        const sign = sort.direction === 'asc' ? 1 : -1
        return [...filtered].sort((a, b) =>
            sort.id === 'type'
                ? sign * typeLabel(a.kind).localeCompare(typeLabel(b.kind))
                : sign * a.name.localeCompare(b.name)
        )
    }, [registries, state.q, state.sort])
    // A probe is an answer from the registry, not a column fleet stores: it lives for this visit.
    const [probes, setProbes] = useState<Record<string, RegistryProbe>>({})
    const test = useTestRegistry((id, probe) => {
        setProbes((all) => ({ ...all, [id]: probe }))
    })
    const [details, setDetails] = useState<Registry | null>(null)
    const [browsing, setBrowsing] = useState<Registry | null>(null)
    const [mutating, setMutating] = useState<RegistryBrowserTarget | null>(null)
    const remove = useDeleteRegistry()
    // `undefined` is closed, `null` adds a registry, a registry edits it.
    const [sheet, setSheet] = useState<Registry | null | undefined>(undefined)
    const [doomed, setDoomed] = useState<Registry | null>(null)
    const dependants = useRegistryDependants(doomed?.id ?? null)
    const denied = query.isError && isAccessDenied(query.error)
    const stale = query.isError && query.data !== undefined && !denied

    if (denied) {
        return (
            <PageFrame>
                <PageHeader title="Registries" />
                <InlineAlert title="Not available to your role">
                    Your role cannot read the registry credentials. This is a
                    refusal, not an empty list. Ask someone who operates the
                    platform if you need it.
                </InlineAlert>
            </PageFrame>
        )
    }

    return (
        <PageFrame>
            <PageHeader
                title="Registries"
                description="Where the platform pulls container images from, and the credentials it uses to do it."
                actions={
                    <Button
                        variant="primary"
                        onClick={() => {
                            setSheet(null)
                        }}
                    >
                        Add registry
                    </Button>
                }
            />
            {stale ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful read"
                    action={
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => void query.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    The refresh failed, so these rows may be out of date.
                </InlineAlert>
            ) : null}
            <DataTable
                caption="Container registries"
                rows={rows}
                getRowId={(registry) => registry.id}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                toolbar={
                    <SearchInput
                        className="max-w-xs"
                        aria-label="Search registries"
                        placeholder="Search by name, host or type"
                        value={state.q}
                        onValueChange={(q) => {
                            set({ q })
                        }}
                        debounceMs={250}
                    />
                }
                columns={[
                    {
                        id: 'name',
                        header: 'Registry',
                        primary: true,
                        sortable: true,
                        cell: (registry) => (
                            <span className="flex flex-col">
                                <button
                                    type="button"
                                    className="text-left font-medium hover:underline"
                                    onClick={() => {
                                        setDetails(registry)
                                    }}
                                >
                                    {registry.name}
                                </button>
                                <span className="text-muted-foreground font-mono text-xs break-all">
                                    {hostOf(registry.host)}
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'enabled',
                        header: 'Enabled',
                        cell: (registry) => (
                            <StatusMark
                                tone={registry.isActive ? 'live' : 'idle'}
                                word={
                                    registry.isActive ? 'Enabled' : 'Disabled'
                                }
                            />
                        ),
                    },
                    {
                        id: 'connection',
                        header: 'Connection',
                        cell: (registry) => {
                            const probe = probes[registry.id]
                            if (probe === undefined) {
                                return (
                                    <span className="text-muted-foreground text-sm">
                                        Not checked
                                    </span>
                                )
                            }
                            return (
                                <span className="flex flex-col gap-0.5">
                                    <StatusMark
                                        {...STATUS[
                                            probe.reachable
                                                ? 'reachable'
                                                : 'unauthorized'
                                        ]}
                                    />
                                    <span className="text-muted-foreground text-xs">
                                        {probe.status === null
                                            ? 'No HTTP answer'
                                            : `HTTP ${String(probe.status)}`}
                                        {' · '}
                                        <Time value={probe.checkedAt} />
                                    </span>
                                    {probe.detail === null ? null : (
                                        <span
                                            className="text-muted-foreground max-w-72 text-xs"
                                            title={probe.detail}
                                        >
                                            {probe.detail}
                                        </span>
                                    )}
                                </span>
                            )
                        },
                    },
                    {
                        id: 'type',
                        header: 'Type',
                        hideBelow: 'lg',
                        sortable: true,
                        cell: (registry) => typeLabel(registry.kind),
                    },
                    {
                        id: 'username',
                        header: 'Username',
                        hideBelow: 'md',
                        cell: (registry) =>
                            registry.username === '' ? (
                                <span className="text-muted-foreground">—</span>
                            ) : (
                                <span className="font-mono text-xs">
                                    {registry.username}
                                </span>
                            ),
                    },
                    {
                        id: 'images',
                        header: 'Images',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (registry) => {
                            const count = counts[registry.id]
                            return count === null || count === undefined ? (
                                '—'
                            ) : (
                                <Num value={count} />
                            )
                        },
                    },
                    {
                        id: 'test',
                        header: 'Connection',
                        align: 'end',
                        cell: (registry) => (
                            <Button
                                size="sm"
                                variant="secondary"
                                loading={
                                    test.isPending &&
                                    test.variables.params.id === registry.id
                                }
                                disabled={test.isPending}
                                onClick={() => {
                                    test.mutate({ params: { id: registry.id } })
                                }}
                            >
                                Test connection
                            </Button>
                        ),
                    },
                ]}
                loading={query.isPending}
                error={
                    query.isError && !query.data ? (
                        <ReadError
                            what="the registries"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    registries.length > 0 ? (
                        <EmptyState
                            title="No registry matches"
                            hint="Clear the search to see every saved registry."
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        set({ q: '' })
                                    }}
                                >
                                    Clear search
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No registry yet"
                            hint="Add one to pull private images, or to avoid Docker Hub rate limits."
                            action={
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setSheet(null)
                                    }}
                                >
                                    Add registry
                                </Button>
                            }
                        />
                    )
                }
                onRowClick={(registry) => {
                    setDetails(registry)
                }}
                rowActions={(registry) => [
                    {
                        label: 'Browse images',
                        onSelect: () => {
                            setBrowsing(registry)
                        },
                    },
                    ...(canWrite
                        ? [
                              {
                                  label: mutationsCopy.manageActionLabel,
                                  onSelect: () => {
                                      setMutating(registry)
                                  },
                              },
                          ]
                        : []),
                    {
                        label: 'Edit',
                        onSelect: () => {
                            setSheet(registry)
                        },
                    },
                    {
                        label: 'Delete',
                        onSelect: () => {
                            setDoomed(registry)
                        },
                        tone: 'danger',
                        separatorBefore: true,
                    },
                ]}
                rowActionsLabel={(registry) => `Actions for ${registry.name}`}
            />

            <EmbeddedRegistryPanel />

            {details === null ? null : (
                <Sheet
                    open
                    onOpenChange={(next) => {
                        if (!next) setDetails(null)
                    }}
                >
                    <SheetContent
                        title={details.name}
                        description="What this registry does for the platform, and which parts are stored where."
                        size="lg"
                        footer={
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setBrowsing(details)
                                    setDetails(null)
                                }}
                            >
                                Browse images
                            </Button>
                        }
                    >
                        <RegistryIntegrationPanel
                            registry={details}
                            probe={probes[details.id] ?? null}
                        />
                    </SheetContent>
                </Sheet>
            )}

            {browsing === null ? null : (
                <RegistryBrowserSheet
                    registry={browsing}
                    open
                    onOpenChange={(next) => {
                        if (!next) setBrowsing(null)
                    }}
                    onUseImage={(image) => {
                        pushServices({}, { new: '1', image })
                    }}
                    onManageMutations={
                        canWrite
                            ? (registry) => {
                                  setBrowsing(null)
                                  setMutating(registry)
                              }
                            : undefined
                    }
                />
            )}

            {mutating === null ? null : (
                <RegistryMutationsSheet
                    key={mutating.id}
                    registry={mutating}
                    registries={registries}
                    open
                    onOpenChange={(next) => {
                        if (!next) setMutating(null)
                    }}
                />
            )}

            {sheet !== undefined ? (
                <RegistrySheet
                    key={sheet?.id ?? 'new'}
                    registry={sheet}
                    onClose={() => {
                        setSheet(undefined)
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Delete ${doomed?.name ?? 'registry'}?`}
                consequence="The saved credentials are removed. Services that pull private images from it will fail to start until you add it again. Images already on the node are kept."
                confirmLabel="Delete registry"
                destructive
                pending={remove.pending}
                onConfirm={() =>
                    doomed
                        ? remove.mutateAsync({ params: { id: doomed.id } })
                        : undefined
                }
            >
                {dependants.isPending ? (
                    <p>Checking which services pull from this host…</p>
                ) : dependants.data !== undefined &&
                  dependants.data.services.length > 0 ? (
                    <InlineAlert tone="danger" title="Still in use">
                        The platform refuses this delete while these services
                        pull images from {dependants.data.host}:{' '}
                        {dependants.data.services
                            .map((service) => service.name)
                            .join(', ')}
                        {dependants.data.truncated
                            ? ' (the scan stopped at its bound; there may be more)'
                            : ''}
                        . Point them at another registry first.
                    </InlineAlert>
                ) : dependants.isError ? (
                    <InlineAlert tone="warn" title="Couldn’t scan services">
                        The delete is still guarded on the server; every service
                        that pulls from this host will refuse it.
                    </InlineAlert>
                ) : dependants.data.truncated ? (
                    <InlineAlert tone="warn" title="Reference scan incomplete">
                        The scan stopped at its bound before the end of the
                        service list. The server refuses this delete rather than
                        remove a credential a service may still pull with.
                    </InlineAlert>
                ) : (
                    <p>No service currently pulls an image from this host.</p>
                )}
            </ConfirmDialog>
        </PageFrame>
    )
}
