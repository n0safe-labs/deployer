'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import type {
    ContainerProcess,
    ContainerProcessSignal,
} from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    errorMessage,
    InlineAlert,
    Panel,
    ReadError,
    type SortState,
} from '@deployer/ui/dashboard'

import {
    useContainerProcesses,
    useContainerProcessSignal,
} from '@/domains/containers/hooks'

const SIGNALS: readonly ContainerProcessSignal[] = [
    'SIGTERM',
    'SIGKILL',
    'SIGHUP',
    'SIGINT',
    'SIGUSR1',
    'SIGUSR2',
    'SIGSTOP',
    'SIGCONT',
]

function ProcessSignalControl({
    pid,
    pending,
    onSend,
}: {
    pid: number
    pending: boolean
    onSend: (signal: ContainerProcessSignal) => void
}) {
    const [signal, setSignal] = useState<ContainerProcessSignal>('SIGTERM')
    return (
        <span className="flex items-center gap-1.5">
            <select
                aria-label={`Signal to send to process ${String(pid)}`}
                className="border-border bg-background rounded border px-1.5 py-1 font-mono text-xs"
                value={signal}
                disabled={pending}
                onChange={(event) => {
                    setSignal(event.target.value as ContainerProcessSignal)
                }}
            >
                {SIGNALS.map((option) => (
                    <option key={option} value={option}>
                        {option}
                    </option>
                ))}
            </select>
            <Button
                size="sm"
                variant="secondary"
                loading={pending}
                onClick={() => {
                    onSend(signal)
                }}
            >
                Send
            </Button>
        </span>
    )
}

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
    const signalMutation = useContainerProcessSignal(containerId)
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
            {signalMutation.error !== null ? (
                <InlineAlert tone="warn" title="Signal could not be sent">
                    <p>{errorMessage(signalMutation.error)}</p>
                </InlineAlert>
            ) : null}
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
                                {
                                    id: 'signal',
                                    header: 'Signal',
                                    cell: (row) => (
                                        <ProcessSignalControl
                                            pid={row.pid}
                                            pending={signalMutation.pending}
                                            onSend={(signal) => {
                                                signalMutation.mutate({
                                                    pid: row.pid,
                                                    signal,
                                                })
                                            }}
                                        />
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
