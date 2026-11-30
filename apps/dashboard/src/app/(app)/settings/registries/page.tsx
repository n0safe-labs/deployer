'use client'

import { useMemo, useState } from 'react'

import {
    useDeleteRegistry,
    useRegistries,
    useRegistryImageCounts,
    useTestRegistry,
} from '@/domains/registries/hooks'
import { RegistryIntegrationPanel } from '@/domains/integrations/components/integration-overview'
import {
    hostOf,
    typeLabel,
    type Registry,
    type RegistryProbe,
    type RegistryStatus,
} from '@/domains/registries/model'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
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

import { RegistrySheet } from './_components/registry-sheet'

const STATUS: Record<RegistryStatus, { tone: Tone; word: string }> = {
    reachable: { tone: 'live', word: 'Reachable' },
    unauthorized: { tone: 'fault', word: 'Unauthorized' },
}

/**
 * Enabled/disabled is what fleet stores; reachable/unauthorized is a live probe. Both are answers
 * to different questions, so the row shows the enabled flag until a probe replaces it this visit.
 */
function statusOf(
    registry: Registry,
    probe: RegistryProbe | undefined
): { tone: Tone; word: string } {
    if (probe !== undefined) {
        return STATUS[probe.reachable ? 'reachable' : 'unauthorized']
    }
    return registry.isActive
        ? { tone: 'idle', word: 'Enabled' }
        : { tone: 'fault', word: 'Disabled' }
}

const LIST = {
    q: param.string(),
    sort: param.sort({ id: 'name', direction: 'asc' }),
}

export default function RegistriesPage() {
    const { state, set } = useUrlState(LIST)
    const query = useRegistries()
    const registries = query.data?.registries ?? []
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
    const remove = useDeleteRegistry()
    // `undefined` is closed, `null` adds a registry, a registry edits it.
    const [sheet, setSheet] = useState<Registry | null | undefined>(undefined)
    const [doomed, setDoomed] = useState<Registry | null>(null)

    return (
        <PageFrame>
            <PageHeader
                title="Registries"
                description="Where this platform pulls container images from, and the credentials it uses to do it."
                actions={
                    <Button variant="primary" onClick={() => setSheet(null)}>
                        Add registry
                    </Button>
                }
            />
            <DataTable
                caption="Container registries"
                rows={rows}
                getRowId={(registry) => registry.id}
                sort={state.sort}
                onSortChange={(sort) => set({ sort })}
                toolbar={
                    <SearchInput
                        className="max-w-xs"
                        aria-label="Search registries"
                        placeholder="Search by name, host or type"
                        value={state.q}
                        onValueChange={(q) => set({ q })}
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
                                    onClick={() => setDetails(registry)}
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
                        id: 'status',
                        header: 'Status',
                        cell: (registry) => {
                            const probe = probes[registry.id]
                            return (
                                <span className="flex flex-col gap-0.5">
                                    <StatusMark
                                        {...statusOf(registry, probe)}
                                    />
                                    {probe === undefined ? null : (
                                        <span className="text-muted-foreground text-xs">
                                            Checked{' '}
                                            <Time value={probe.checkedAt} />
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
                                    test.variables?.params.id === registry.id
                                }
                                disabled={test.isPending}
                                onClick={() =>
                                    test.mutate({ params: { id: registry.id } })
                                }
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
                                <Button variant="secondary" onClick={() => set({ q: '' })}>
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
                                    onClick={() => setSheet(null)}
                                >
                                    Add registry
                                </Button>
                            }
                        />
                    )
                }
                onRowClick={(registry) => setDetails(registry)}
                rowActions={(registry) => [
                    { label: 'Edit', onSelect: () => setSheet(registry) },
                    {
                        label: 'Delete',
                        onSelect: () => setDoomed(registry),
                        tone: 'danger',
                        separatorBefore: true,
                    },
                ]}
                rowActionsLabel={(registry) => `Actions for ${registry.name}`}
            />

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
                    >
                        <RegistryIntegrationPanel
                            registry={details}
                            probe={probes[details.id] ?? null}
                        />
                    </SheetContent>
                </Sheet>
            )}

            {sheet !== undefined ? (
                <RegistrySheet
                    key={sheet?.id ?? 'new'}
                    registry={sheet}
                    onClose={() => setSheet(undefined)}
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
            />
        </PageFrame>
    )
}
