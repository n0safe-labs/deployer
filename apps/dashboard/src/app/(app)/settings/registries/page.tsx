'use client'

import { useState } from 'react'

import {
    useDeleteRegistry,
    useRegistries,
    useRegistryImageCounts,
    useTestRegistry,
} from '@/domains/registries/hooks'
import { RegistryIntegrationPanel } from '@/domains/integrations/components/integration-overview'
import { hostOf, typeLabel, type Registry, type RegistryStatus } from '@/domains/registries/mock-data'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Num,
    PageFrame,
    PageHeader,
    ReadError,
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
    unchecked: { tone: 'idle', word: 'Not checked' },
}

export default function RegistriesPage() {
    const query = useRegistries()
    const registries = query.data ?? []
    const counts = useRegistryImageCounts(registries)
    const test = useTestRegistry()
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
            <PreviewNote what="The registries and their connection tests">
                <p className="mt-1">
                    Accounts start from sample data and are saved in this browser; there is no
                    registry backend yet. The image counts are real: they come from the images on
                    this node.
                </p>
            </PreviewNote>
            <DataTable
                caption="Container registries"
                rows={registries}
                getRowId={(registry) => registry.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Registry',
                        primary: true,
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
                                    {hostOf(registry.url)}
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        cell: (registry) => (
                            <span className="flex flex-col gap-0.5">
                                <StatusMark {...STATUS[registry.status]} />
                                {registry.lastCheckedAt ? (
                                    <span className="text-muted-foreground text-xs">
                                        Checked <Time value={registry.lastCheckedAt} />
                                    </span>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'type',
                        header: 'Type',
                        hideBelow: 'lg',
                        cell: (registry) => typeLabel(registry.type),
                    },
                    {
                        id: 'username',
                        header: 'Username',
                        hideBelow: 'md',
                        cell: (registry) =>
                            registry.username === '' ? (
                                <span className="text-muted-foreground">Anonymous</span>
                            ) : (
                                <span className="font-mono text-xs">{registry.username}</span>
                            ),
                    },
                    {
                        id: 'lastUsed',
                        header: 'Last used',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (registry) =>
                            registry.lastUsedAt ? <Time value={registry.lastUsedAt} /> : 'Never',
                    },
                    {
                        id: 'images',
                        header: 'Images',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (registry) => {
                            const count = counts[registry.id]
                            return count === null || count === undefined ? '—' : <Num value={count} />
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
                                loading={test.isPending && test.variables === registry.id}
                                disabled={test.isPending}
                                onClick={() => test.mutate(registry.id)}
                            >
                                Test connection
                            </Button>
                        ),
                    },
                ]}
                loading={query.isPending}
                error={
                    query.isError && !query.data ? (
                        <ReadError what="the registries" onRetry={() => void query.refetch()} />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No registry yet"
                        hint="Add one to pull private images, or to avoid Docker Hub rate limits."
                        action={
                            <Button variant="primary" onClick={() => setSheet(null)}>
                                Add registry
                            </Button>
                        }
                    />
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
                        <RegistryIntegrationPanel registry={details} />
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
                onConfirm={() => (doomed ? remove.mutateAsync(doomed) : undefined)}
            />
        </PageFrame>
    )
}
