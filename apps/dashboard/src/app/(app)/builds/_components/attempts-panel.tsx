'use client'

import { useMemo, useState } from 'react'

import type { BuildAttempt, BuildAttemptState } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    MonoId,
    ReadError,
    StatusMark,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useBuildAttempts } from '@/domains/builds/hooks'
import {
    attemptDigestView,
    attemptDuration,
    attemptStateView,
    builderView,
    executionView,
    failureText,
    isAccessDenied,
    shortSourceRef,
} from '@/domains/builds/model'
import { ReleasesReleaseId } from '@/routes'

import { AttemptDetailSheet } from './attempt-detail-sheet'

function DigestCell({ attempt }: { attempt: BuildAttempt }) {
    const view = attemptDigestView(attempt)
    if (view.state === 'recorded' && view.full !== null) {
        return <MonoId value={view.full} short={19} label="image digest" />
    }
    if (view.state === 'missing') {
        return (
            <span className="text-fault" title={view.note ?? undefined}>
                Missing
            </span>
        )
    }
    return <span className="text-muted-foreground">—</span>
}

/** The attempt ledger: every builder run, its state, source, digest and failure. */
export function AttemptsPanel({
    projectId,
    stateFilter,
}: {
    projectId: string | undefined
    stateFilter: 'all' | BuildAttemptState
}) {
    const query = useBuildAttempts({
        ...(projectId === undefined ? {} : { projectId }),
        ...(stateFilter === 'all' ? {} : { state: stateFilter }),
    })
    const [selected, setSelected] = useState<BuildAttempt | null>(null)
    const attempts = useMemo(
        () => query.data?.pages.flatMap((page) => page.attempts) ?? [],
        [query.data]
    )
    const filtered = projectId !== undefined || stateFilter !== 'all'
    const denied =
        query.isError &&
        query.data === undefined &&
        projectId === undefined &&
        isAccessDenied(query.error)

    if (denied) {
        return (
            <EmptyState
                title="Choose a project"
                hint="A platform-wide build list is reserved for platform operators. Pick a project in the filter above to read its builds."
            />
        )
    }

    const columns: DataTableColumn<BuildAttempt>[] = [
        {
            id: 'build',
            header: 'Build',
            primary: true,
            cell: (attempt) => {
                const builder = builderView(attempt)
                return (
                    <span className="flex min-w-0 flex-col gap-0.5">
                        <button
                            type="button"
                            className="text-left font-medium hover:underline"
                            onClick={() => {
                                setSelected(attempt)
                            }}
                        >
                            Build {attempt.id.slice(0, 8)}
                        </button>
                        <span
                            className="text-muted-foreground max-w-64 truncate text-xs"
                            title={builder.reason ?? builder.note ?? undefined}
                        >
                            {builder.label}
                            {builder.detected && builder.reason !== null
                                ? ` · ${builder.reason}`
                                : builder.note === null
                                  ? ''
                                  : ` · ${builder.note}`}
                        </span>
                    </span>
                )
            },
        },
        {
            id: 'state',
            header: 'State',
            cell: (attempt) => {
                const state = attemptStateView(attempt.state)
                const failure = failureText(attempt)
                return (
                    <span className="flex min-w-0 flex-col gap-0.5">
                        <StatusMark tone={state.tone} word={state.word} />
                        {state.refusal && failure === null ? (
                            <span className="text-muted-foreground max-w-48 text-xs">
                                The builder could not run here.
                            </span>
                        ) : null}
                    </span>
                )
            },
        },
        {
            id: 'execution',
            header: 'Execution',
            hideBelow: 'md',
            cell: (attempt) => {
                const execution = executionView(attempt)
                return (
                    <span className="flex min-w-0 flex-col gap-0.5">
                        <span>{execution.label}</span>
                        {execution.detail === null ? null : (
                            <span className="text-muted-foreground max-w-40 text-xs">
                                {execution.detail}
                            </span>
                        )}
                    </span>
                )
            },
        },
        {
            id: 'source',
            header: 'Source',
            hideBelow: 'sm',
            cell: (attempt) => {
                const ref = shortSourceRef(attempt.sourceRef)
                return ref === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <code
                        className="font-mono text-sm"
                        title={attempt.sourceRef ?? ref}
                    >
                        {ref}
                    </code>
                )
            },
        },
        {
            id: 'digest',
            header: 'Image digest',
            hideBelow: 'lg',
            cell: (attempt) => <DigestCell attempt={attempt} />,
        },
        {
            id: 'duration',
            header: 'Duration',
            align: 'end',
            hideBelow: 'sm',
            cell: (attempt) => (
                <span className="tabular-nums">{attemptDuration(attempt)}</span>
            ),
        },
        {
            id: 'failure',
            header: 'Failure',
            hideBelow: 'lg',
            cell: (attempt) => {
                const failure = failureText(attempt)
                return failure === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span className="block max-w-56 truncate" title={failure}>
                        {failure}
                    </span>
                )
            },
        },
    ]

    const rowActions = (attempt: BuildAttempt): ActionMenuItem[] => [
        {
            label: 'Open details',
            onSelect: () => {
                setSelected(attempt)
            },
        },
        {
            label: 'Open deployment',
            href:
                attempt.deploymentId === null
                    ? undefined
                    : ReleasesReleaseId({
                          releaseId: attempt.deploymentId,
                      }),
            disabled: attempt.deploymentId === null,
        },
    ]

    return (
        <>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground text-sm">
                    Every builder run this node recorded, newest first.
                    {filtered
                        ? ' The list is narrowed by the filters above.'
                        : ''}
                </p>
                <p className="text-muted-foreground text-sm tabular-nums">
                    {attempts.length} loaded
                </p>
            </div>

            {query.isError && query.data !== undefined ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful read"
                >
                    The refresh failed, so these rows may be out of date.
                </InlineAlert>
            ) : null}

            <DataTable
                caption="Build attempts"
                rows={attempts}
                getRowId={(attempt) => attempt.id}
                columns={columns}
                pending={query.isFetching && !query.isFetchingNextPage}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what="the build attempts"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={
                            filtered ? 'No builds match' : 'No builds recorded'
                        }
                        hint={
                            filtered
                                ? 'Change the project or state filter to see the rest of the ledger.'
                                : 'A row appears when the runtime starts a builder, with the source it checked out and the image it produced.'
                        }
                    />
                }
                rowActions={rowActions}
                rowActionsLabel={(attempt) =>
                    `Actions for build ${attempt.id.slice(0, 8)}`
                }
                onRowClick={(attempt) => {
                    setSelected(attempt)
                }}
                footer={
                    query.hasNextPage ? (
                        <div className="flex justify-end px-4 py-3">
                            <Button
                                size="sm"
                                variant="secondary"
                                loading={query.isFetchingNextPage}
                                onClick={() => void query.fetchNextPage()}
                            >
                                Load more
                            </Button>
                        </div>
                    ) : undefined
                }
            />

            {selected === null ? null : (
                <AttemptDetailSheet
                    key={selected.id}
                    attempt={selected}
                    onClose={() => {
                        setSelected(null)
                    }}
                />
            )}
        </>
    )
}
