'use client'

import { useMemo, useState } from 'react'

import type { BuildArtifact } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    MonoId,
    ReadError,
    StatusMark,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useBuildArtifacts } from '@/domains/builds/hooks'
import {
    artifactDigestView,
    isAccessDenied,
    provenanceView,
    sbomView,
    signatureView,
} from '@/domains/builds/model'

import { ArtifactSheet } from './artifact-sheet'

function DigestCell({ artifact }: { artifact: BuildArtifact }) {
    const view = artifactDigestView(artifact)
    if (view.state === 'recorded' && view.full !== null) {
        return <MonoId value={view.full} short={19} label="image digest" />
    }
    if (view.state === 'missing') {
        return (
            <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-fault font-medium">Missing</span>
                <span
                    className="text-muted-foreground max-w-56 truncate text-xs"
                    title={view.note ?? undefined}
                >
                    {view.note ?? 'The digest was not recorded.'}
                </span>
            </span>
        )
    }
    return <span className="text-muted-foreground">—</span>
}

/** Artifacts: the image, its digest and the evidence the build stored. */
export function ArtifactsPanel({
    projectId,
}: {
    projectId: string | undefined
}) {
    const query = useBuildArtifacts({
        ...(projectId === undefined ? {} : { projectId }),
    })
    const [selected, setSelected] = useState<BuildArtifact | null>(null)
    const artifacts = useMemo(
        () => query.data?.pages.flatMap((page) => page.artifacts) ?? [],
        [query.data]
    )
    const denied =
        query.isError &&
        query.data === undefined &&
        projectId === undefined &&
        isAccessDenied(query.error)

    if (denied) {
        return (
            <EmptyState
                title="Choose a project"
                hint="A platform-wide artifact list is reserved for platform operators. Pick a project in the filter above to read the artifacts it produced."
            />
        )
    }

    const columns: DataTableColumn<BuildArtifact>[] = [
        {
            id: 'image',
            header: 'Image',
            primary: true,
            cell: (artifact) => (
                <span className="flex min-w-0 flex-col gap-0.5">
                    <span
                        className="truncate font-mono text-sm"
                        title={artifact.image}
                    >
                        {artifact.image}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        artifact {artifact.id.slice(0, 8)}
                    </span>
                </span>
            ),
        },
        {
            id: 'digest',
            header: 'Digest',
            cell: (artifact) => <DigestCell artifact={artifact} />,
        },
        {
            id: 'sbom',
            header: 'SBOM',
            hideBelow: 'md',
            cell: (artifact) => {
                const view = sbomView(artifact.sbom)
                return (
                    <span className="flex min-w-0 flex-col gap-0.5">
                        <StatusMark tone={view.tone} word={view.word} />
                        {view.note === null ? null : (
                            <span
                                className="text-muted-foreground max-w-44 truncate text-xs"
                                title={view.note}
                            >
                                {view.note}
                            </span>
                        )}
                    </span>
                )
            },
        },
        {
            id: 'provenance',
            header: 'Provenance',
            hideBelow: 'lg',
            cell: (artifact) => {
                const view = provenanceView(artifact.provenance)
                return (
                    <span className="flex min-w-0 flex-col gap-0.5">
                        <StatusMark tone={view.tone} word={view.word} />
                        {view.note === null ? null : (
                            <span
                                className="text-muted-foreground max-w-44 truncate text-xs"
                                title={view.note}
                            >
                                {view.note}
                            </span>
                        )}
                    </span>
                )
            },
        },
        {
            id: 'signature',
            header: 'Signature',
            hideBelow: 'sm',
            cell: (artifact) => {
                const view = signatureView(artifact.signature)
                return <StatusMark tone={view.tone} word={view.word} />
            },
        },
        {
            id: 'created',
            header: 'Created',
            hideBelow: 'sm',
            cell: (artifact) => <Time value={artifact.createdAt} />,
        },
    ]

    const rowActions = (artifact: BuildArtifact): ActionMenuItem[] => [
        {
            label: 'Open details',
            onSelect: () => {
                setSelected(artifact)
            },
        },
    ]

    return (
        <>
            {query.isError && query.data !== undefined ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful read"
                >
                    The refresh failed, so these rows may be out of date.
                </InlineAlert>
            ) : null}
            <DataTable
                caption="Build artifacts"
                rows={artifacts}
                getRowId={(artifact) => artifact.id}
                columns={columns}
                pending={query.isFetching && !query.isFetchingNextPage}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what="the build artifacts"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={
                            projectId === undefined
                                ? 'No artifacts yet'
                                : 'No artifacts for this project'
                        }
                        hint={
                            projectId === undefined
                                ? 'An artifact appears when a builder produces an image and the runtime records its digest and evidence.'
                                : 'This project has no recorded build artifact in the ledger. Clear the project filter to see every project.'
                        }
                    />
                }
                rowActions={rowActions}
                rowActionsLabel={(artifact) => `Actions for ${artifact.image}`}
                onRowClick={(artifact) => {
                    setSelected(artifact)
                }}
                footer={
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <p className="text-muted-foreground text-sm tabular-nums">
                            {artifacts.length} artifact
                            {artifacts.length === 1 ? '' : 's'} loaded
                        </p>
                        {query.hasNextPage ? (
                            <Button
                                size="sm"
                                variant="secondary"
                                loading={query.isFetchingNextPage}
                                onClick={() => void query.fetchNextPage()}
                            >
                                Load more
                            </Button>
                        ) : null}
                    </div>
                }
            />

            {selected === null ? null : (
                <ArtifactSheet
                    key={selected.id}
                    artifact={selected}
                    onClose={() => {
                        setSelected(null)
                    }}
                />
            )}
        </>
    )
}
