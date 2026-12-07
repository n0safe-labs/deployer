'use client'

import type {
    DockerCleanupRun,
    DockerCleanupScopeCount,
} from '@deployer/bff-contracts'
import {
    Badge,
    Bytes,
    DataTable,
    EmptyState,
    Num,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    CLEANUP_RUN_STATUS,
    CLEANUP_TRIGGER_WORD,
} from '@/domains/docker-cleanup/model'

function scopeCell(count: DockerCleanupScopeCount) {
    return (
        <span
            className="font-mono text-xs whitespace-nowrap"
            title={`${String(count.removed)} removed of ${String(count.planned)} planned`}
        >
            <Num value={count.removed} />
            {' / '}
            <Num value={count.planned} />
        </span>
    )
}

function diskCell(run: DockerCleanupRun, which: 'before' | 'after') {
    const disk = which === 'before' ? run.diskBefore : run.diskAfter
    if (disk === null) {
        return (
            <span className="text-muted-foreground">
                {which === 'after' &&
                run.status === 'running' &&
                run.finishedAt === null
                    ? 'In progress'
                    : 'Not measured'}
            </span>
        )
    }
    return (
        <span className="flex flex-col items-end leading-tight">
            <span>{disk.usedPercent.toFixed(2)}%</span>
            <span className="text-muted-foreground text-xs">
                <Bytes value={disk.freeBytes} /> free
            </span>
        </span>
    )
}

/**
 * The runtime's bounded run ledger. Every scope shows `removed / planned`: a dry run removes
 * nothing while still recording what it planned, and a live run can be refused per scope.
 */
export function CleanupRunsTable({
    runs,
    loading,
    failed,
    onRetry,
    onOpen,
}: {
    runs: readonly DockerCleanupRun[]
    loading: boolean
    failed: boolean
    onRetry: () => void
    onOpen: (run: DockerCleanupRun) => void
}) {
    return (
        <DataTable
            caption="Cleanup runs on this node"
            rows={runs}
            getRowId={(run) => run.id}
            minWidth={1180}
            columns={[
                {
                    id: 'trigger',
                    header: 'Trigger',
                    primary: true,
                    cell: (run) => (
                        <span className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                className="text-left font-medium hover:underline"
                                onClick={() => {
                                    onOpen(run)
                                }}
                            >
                                {CLEANUP_TRIGGER_WORD[run.trigger]}
                            </button>
                            {run.dryRun ? <Badge>Dry run</Badge> : null}
                        </span>
                    ),
                },
                {
                    id: 'status',
                    header: 'Status',
                    cell: (run) => (
                        <StatusMark {...CLEANUP_RUN_STATUS[run.status]} />
                    ),
                },
                {
                    id: 'started',
                    header: 'Started',
                    hideBelow: 'sm',
                    cell: (run) => <Time value={run.startedAt} />,
                },
                {
                    id: 'finished',
                    header: 'Finished',
                    hideBelow: 'lg',
                    cell: (run) =>
                        run.finishedAt === null ? (
                            <span className="text-muted-foreground">
                                {run.status === 'running'
                                    ? 'In progress'
                                    : 'Not finished'}
                            </span>
                        ) : (
                            <Time value={run.finishedAt} />
                        ),
                },
                {
                    id: 'diskBefore',
                    header: 'Disk before',
                    align: 'end',
                    hideBelow: 'md',
                    cell: (run) => diskCell(run, 'before'),
                },
                {
                    id: 'diskAfter',
                    header: 'Disk after',
                    align: 'end',
                    hideBelow: 'md',
                    cell: (run) => diskCell(run, 'after'),
                },
                {
                    id: 'reclaimed',
                    header: 'Reclaimed',
                    align: 'end',
                    cell: (run) =>
                        run.dryRun ? (
                            <span className="text-muted-foreground">
                                Nothing removed
                            </span>
                        ) : (
                            <Bytes value={run.reclaimedBytes} />
                        ),
                },
                {
                    id: 'images',
                    header: 'Images',
                    align: 'end',
                    hideBelow: 'md',
                    cell: (run) => scopeCell(run.counts.images),
                },
                {
                    id: 'containers',
                    header: 'Containers',
                    align: 'end',
                    hideBelow: 'md',
                    cell: (run) => scopeCell(run.counts.containers),
                },
                {
                    id: 'volumes',
                    header: 'Volumes',
                    align: 'end',
                    hideBelow: 'lg',
                    cell: (run) => scopeCell(run.counts.volumes),
                },
                {
                    id: 'networks',
                    header: 'Networks',
                    align: 'end',
                    hideBelow: 'lg',
                    cell: (run) => scopeCell(run.counts.networks),
                },
                {
                    id: 'builderCache',
                    header: 'Builder cache',
                    align: 'end',
                    hideBelow: 'lg',
                    cell: (run) => scopeCell(run.counts.builderCache),
                },
                {
                    id: 'error',
                    header: 'Error',
                    hideBelow: 'lg',
                    cell: (run) =>
                        run.error === null ? (
                            <span className="text-muted-foreground">—</span>
                        ) : (
                            <span
                                className="block max-w-64 truncate text-xs"
                                title={run.error}
                            >
                                {run.error}
                            </span>
                        ),
                },
            ]}
            loading={loading}
            error={
                failed ? (
                    <ReadError what="the cleanup runs" onRetry={onRetry} />
                ) : undefined
            }
            empty={
                <EmptyState
                    title="No cleanup run yet"
                    hint="A run appears here after the scheduler or a manual trigger starts one."
                />
            }
            onRowClick={onOpen}
            footer={
                <p className="text-muted-foreground text-sm">
                    The newest 50 runs. Each scope shows removed / planned.
                </p>
            }
        />
    )
}
