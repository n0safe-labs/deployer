'use client'

import { useMemo, useState } from 'react'

import { useContainerProcesses, useSignalProcess } from '@/domains/containers/hooks'
import { SIGNALS, type ContainerSubject, type Signal } from '@/domains/containers/mock-data'
import type { ProcessRow } from '@/domains/containers/mock-fs'
import { PreviewNote } from '@/mocks/preview-note'

import {
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    Panel,
    Select,
    type SortState,
} from '@deployer/ui/dashboard'

const SIGNAL_OPTIONS = SIGNALS.map((signal) => ({
    value: signal,
    label: `SIG${signal}`,
    description:
        signal === 'TERM'
            ? 'Ask the process to shut down cleanly'
            : signal === 'KILL'
              ? 'Stop it immediately, no clean shutdown'
              : signal === 'HUP'
                ? 'Ask it to reload its configuration'
                : 'Interrupt it, like Ctrl+C',
}))

function sortRows(rows: readonly ProcessRow[], sort: SortState | null): ProcessRow[] {
    if (sort === null) return [...rows]
    const factor = sort.direction === 'asc' ? 1 : -1
    const key = sort.id
    return [...rows].sort((a, b) => {
        if (key === 'command' || key === 'user') return a[key].localeCompare(b[key]) * factor
        if (key === 'pid' || key === 'cpu' || key === 'mem') return (a[key] - b[key]) * factor
        return 0
    })
}

export function ProcessesTab({
    subject,
    running,
}: {
    subject: ContainerSubject
    running: boolean
}) {
    const query = useContainerProcesses(subject, running)
    const [sort, setSort] = useState<SortState | null>({ id: 'cpu', direction: 'desc' })
    const [target, setTarget] = useState<ProcessRow | null>(null)
    const [signal, setSignal] = useState<Signal>('TERM')
    const send = useSignalProcess(subject)
    const rows = useMemo(() => sortRows(query.data ?? [], sort), [query.data, sort])

    return (
        <div className="space-y-4">
            <PreviewNote what="The process list" />
            {!running ? (
                <EmptyState
                    title="No processes while the container is stopped"
                    hint="Start the container to see what is running inside it."
                />
            ) : (
                <Panel title="Processes" meta={`${String(rows.length)} running, refreshed every 3 s`}>
                    <DataTable
                        caption={`Processes in ${subject.name}`}
                        rows={rows}
                        getRowId={(row) => String(row.pid)}
                        columns={[
                            {
                                id: 'pid',
                                header: 'PID',
                                sortable: true,
                                align: 'end',
                                width: '5rem',
                                cell: (row) => <span className="font-mono text-xs">{row.pid}</span>,
                            },
                            { id: 'user', header: 'User', sortable: true, hideBelow: 'sm', cell: (row) => row.user },
                            {
                                id: 'cpu',
                                header: 'CPU',
                                sortable: true,
                                align: 'end',
                                cell: (row) => `${row.cpu.toFixed(1)}%`,
                            },
                            {
                                id: 'mem',
                                header: 'Memory',
                                sortable: true,
                                align: 'end',
                                hideBelow: 'sm',
                                cell: (row) => `${row.mem.toFixed(1)}%`,
                            },
                            {
                                id: 'command',
                                header: 'Command',
                                sortable: true,
                                primary: true,
                                cell: (row) => <span className="font-mono text-xs break-all">{row.command}</span>,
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
                        rowActions={(row) => [
                            {
                                label: 'Send signal',
                                onSelect: () => {
                                    setSignal('TERM')
                                    setTarget(row)
                                },
                                tone: 'danger',
                            },
                        ]}
                        rowActionsLabel={(row) => `Actions for process ${String(row.pid)}`}
                    />
                </Panel>
            )}

            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Send SIG${signal} to process ${String(target?.pid ?? '')}?`}
                consequence={
                    signal === 'KILL'
                        ? 'The process stops immediately, without a clean shutdown. Work in flight is lost.'
                        : signal === 'HUP'
                          ? 'The process is asked to reload. It keeps running.'
                          : 'The process is asked to stop. If it handles the signal, it shuts down cleanly.'
                }
                confirmLabel={`Send SIG${signal}`}
                destructive={signal === 'KILL' || signal === 'TERM'}
                pending={send.pending}
                onConfirm={() => (target ? send.mutateAsync({ pid: target.pid, signal }) : undefined)}
            >
                <div className="space-y-3">
                    <p className="font-mono text-xs break-all">{target?.command}</p>
                    <Field label="Signal">
                        <Select
                            value={signal}
                            onValueChange={(value) => setSignal(value as Signal)}
                            options={SIGNAL_OPTIONS}
                        />
                    </Field>
                </div>
            </ConfirmDialog>
        </div>
    )
}
