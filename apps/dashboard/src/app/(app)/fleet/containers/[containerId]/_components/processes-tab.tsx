'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import type { ContainerProcess } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    type SortState,
} from '@deployer/ui/dashboard'

import { useContainerProcesses } from '@/domains/containers/hooks'

function sortRows(
    rows: readonly ContainerProcess[],
    sort: SortState | null
): ContainerProcess[] {
    if (sort === null) return [...rows]
    const factor = sort.direction === 'asc' ? 1 : -1
    const key = sort.id
    return [...rows].sort((a, b) => {
        if (key === 'command' || key === 'user')
            return a[key].localeCompare(b[key]) * factor
        if (key === 'pid' || key === 'cpu' || key === 'mem') {
            const left =
                key === 'cpu'
                    ? a.cpuPercent
                    : key === 'mem'
                      ? a.memoryPercent
                      : a.pid
            const right =
                key === 'cpu'
                    ? b.cpuPercent
                    : key === 'mem'
                      ? b.memoryPercent
                      : b.pid
            return (left - right) * factor
        }
        return 0
    })
}

export function ProcessesTab({
    containerId,
    name,
    running,
}: {
    containerId: string
    name: string
    running: boolean
}) {
    const query = useContainerProcesses(containerId, running)
    const [sort, setSort] = useState<SortState | null>({
        id: 'cpu',
        direction: 'desc',
    })
    const rows = useMemo(
        () => sortRows(query.data?.items ?? [], sort),
        [query.data, sort]
    )
    const denied = (query.data?.denied ?? []).includes('processes')
    const unread =
        (query.isError && !query.data) ||
        query.data?.notChecked.includes('processes')

    return (
        <div className="space-y-4">
            <InlineAlert tone="info" title="Sending signals is not available">
                <p>
                    The runtime exposes the process list but no procedure to
                    send a signal. Restart or stop the container instead.
                </p>
            </InlineAlert>
            {!running ? (
                <EmptyState
                    title="No processes while the container is stopped"
                    hint="Start the container to see what is running inside it."
                />
            ) : (
                <Panel
                    title="Processes"
                    meta={`${String(rows.length)} running`}
                    actions={
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => void query.refetch()}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                    }
                >
                    {denied ? (
                        <EmptyState
                            title="You may not read the processes"
                            hint="This caller was refused the container's process list. Ask an administrator for access."
                        />
                    ) : unread ? (
                        <ReadError
                            what="the processes in this container"
                            onRetry={() => void query.refetch()}
                        />
                    ) : (
                        <DataTable
                            caption={`Processes in ${name}`}
                            rows={rows}
                            getRowId={(row) => String(row.pid)}
                            columns={[
                                {
                                    id: 'pid',
                                    header: 'PID',
                                    sortable: true,
                                    align: 'end',
                                    width: '5rem',
                                    cell: (row) => (
                                        <span className="font-mono text-xs">
                                            {row.pid}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'user',
                                    header: 'User',
                                    sortable: true,
                                    hideBelow: 'sm',
                                    cell: (row) => row.user,
                                },
                                {
                                    id: 'cpu',
                                    header: 'CPU',
                                    sortable: true,
                                    align: 'end',
                                    cell: (row) =>
                                        `${row.cpuPercent.toFixed(1)}%`,
                                },
                                {
                                    id: 'mem',
                                    header: 'Memory',
                                    sortable: true,
                                    align: 'end',
                                    hideBelow: 'sm',
                                    cell: (row) =>
                                        `${row.memoryPercent.toFixed(1)}%`,
                                },
                                {
                                    id: 'command',
                                    header: 'Command',
                                    sortable: true,
                                    primary: true,
                                    cell: (row) => (
                                        <span className="font-mono text-xs break-all">
                                            {row.command}
                                        </span>
                                    ),
                                },
                            ]}
                            sort={sort}
                            onSortChange={setSort}
                            loading={query.isPending}
                            empty={
                                <EmptyState
                                    title="No process is running"
                                    hint="Every process in this container has exited."
                                />
                            }
                        />
                    )}
                </Panel>
            )}
        </div>
    )
}
