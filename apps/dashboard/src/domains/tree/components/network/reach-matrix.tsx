'use client'

import { Link2 } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    Button,
    Dialog,
    DialogContent,
    EmptyState,
    Panel,
    Popover,
    PopoverClose,
    PopoverContent,
    PopoverTrigger,
    StatusMark,
} from '@deployer/ui/dashboard'

import {
    decisionTrail,
    reachMatrix,
    type ReachCell,
    type ReachState,
} from '../../network/network'
import { useTree } from '../../core/store'

import { PolicyBuilder } from './policy-builder'

const CAP = 8

const WORD: Record<ReachState, string> = {
    allowed: 'Allowed',
    denied: 'Denied',
    bound: 'Bound',
    partial: 'Some ports',
    same: 'Same service',
    none: 'No port',
}

/** A state as a shape and a word: colour only reinforces it. */
function CellMark({ state }: { state: ReachState }) {
    switch (state) {
        case 'allowed':
            return <StatusMark tone="live" word={WORD.allowed} />
        case 'denied':
            return <StatusMark tone="fault" word={WORD.denied} />
        case 'bound':
            return (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap">
                    <Link2
                        aria-hidden
                        className="text-live size-3.5 shrink-0"
                    />
                    {WORD.bound}
                </span>
            )
        case 'partial':
            return <StatusMark tone="idle" word={WORD.partial} />
        case 'same':
            return <StatusMark tone="idle" word={WORD.same} />
        case 'none':
            return <StatusMark tone="idle" word={WORD.none} />
    }
}

interface Pair {
    fromId: string
    toId: string
    effect: 'allow' | 'deny'
}

/**
 * Who can reach whom among the services of a group: callers down the side, targets across the top.
 * Every cell is decided by the same verdict the platform uses; open one to read the decision in
 * words and to write a rule for that pair. On a phone the grid becomes one list per caller.
 */
export function ReachMatrix({ groupId }: { groupId: string }) {
    const { state } = useTree()
    const matrix = useMemo(() => reachMatrix(state, groupId), [state, groupId])
    const [showAll, setShowAll] = useState(false)
    const [adding, setAdding] = useState<Pair | null>(null)

    const total = matrix.services.length
    const shown = showAll ? total : Math.min(total, CAP)
    const names = new Map(
        matrix.services.map((service) => [service.id, service.label])
    )
    const nameOf = (id: string) => names.get(id) ?? 'a service'

    function cellButton(cell: ReachCell) {
        if (cell.state === 'same' || cell.state === 'none') {
            return (
                <span className="inline-flex min-h-8 items-center px-2">
                    <CellMark state={cell.state} />
                </span>
            )
        }
        const from = nameOf(cell.fromId)
        const to = nameOf(cell.toId)
        return (
            <Popover>
                <PopoverTrigger asChild>
                    <button
                        type="button"
                        aria-label={`${from} calling ${to}: ${WORD[cell.state]}. Show why`}
                        className="hover:bg-muted focus-visible:bg-muted inline-flex min-h-8 items-center rounded-md px-2"
                    >
                        <CellMark state={cell.state} />
                    </button>
                </PopoverTrigger>
                <PopoverContent className="w-80 space-y-3">
                    <p className="font-medium">{`${from} → ${to}`}</p>
                    <ul className="space-y-3">
                        {cell.ports.map((entry) => {
                            const trail = decisionTrail(
                                state,
                                cell.fromId,
                                entry.port
                            )
                            const decisive = trail.steps.find(
                                (step) => step.decisive
                            )
                            return (
                                <li key={entry.port.id} className="space-y-1">
                                    <p className="flex flex-wrap items-center gap-x-2 text-sm">
                                        <span className="font-medium">{`${entry.port.name} (${String(entry.port.number)})`}</span>
                                        <StatusMark
                                            tone={
                                                trail.verdict.allowed
                                                    ? 'live'
                                                    : 'fault'
                                            }
                                            word={
                                                trail.verdict.allowed
                                                    ? 'Allowed'
                                                    : 'Denied'
                                            }
                                        />
                                    </p>
                                    <ol className="text-muted-foreground space-y-0.5 text-sm">
                                        {trail.steps
                                            .filter((step) => step.reached)
                                            .map((step) => (
                                                <li
                                                    key={step.rule}
                                                    className={
                                                        step.decisive
                                                            ? 'text-foreground font-medium'
                                                            : undefined
                                                    }
                                                >
                                                    {`${step.title}: ${step.outcome}`}
                                                </li>
                                            ))}
                                    </ol>
                                    {decisive === undefined ? null : (
                                        <p className="text-sm">
                                            {decisive.sentence}
                                        </p>
                                    )}
                                </li>
                            )
                        })}
                    </ul>
                    <PopoverClose asChild>
                        <Button
                            size="sm"
                            onClick={() => {
                                setAdding({
                                    fromId: cell.fromId,
                                    toId: cell.toId,
                                    effect:
                                        cell.allowedCount === 0
                                            ? 'allow'
                                            : 'deny',
                                })
                            }}
                        >
                            Add a rule for this pair
                        </Button>
                    </PopoverClose>
                </PopoverContent>
            </Popover>
        )
    }

    const rows = matrix.services.slice(0, shown)
    const columns = matrix.services.slice(0, shown)

    return (
        <Panel
            title="Who can reach whom"
            meta={
                total === 0
                    ? undefined
                    : `${String(total)} ${total === 1 ? 'service' : 'services'}`
            }
            description="Callers down the side, targets across the top. Open a cell to see why."
            footer={
                total > CAP ? (
                    <Button
                        size="sm"
                        onClick={() => {
                            setShowAll((current) => !current)
                        }}
                    >
                        {showAll
                            ? `Show the first ${String(CAP)}`
                            : `Show all ${String(total)} services`}
                    </Button>
                ) : undefined
            }
        >
            {total < 2 ? (
                <EmptyState
                    title="Nothing to compare yet"
                    hint="Who can reach whom appears once this group holds two services."
                />
            ) : (
                <>
                    <div className="hidden overflow-x-auto md:block">
                        <table className="w-full border-collapse text-sm">
                            <caption className="sr-only">
                                Which service can call which. Rows are callers,
                                columns are targets.
                            </caption>
                            <thead>
                                <tr>
                                    <th
                                        scope="col"
                                        className="text-muted-foreground px-4 py-2 text-left text-xs font-normal"
                                    >
                                        Caller, then target
                                    </th>
                                    {columns.map((column) => (
                                        <th
                                            key={column.id}
                                            scope="col"
                                            className="px-2 py-2 text-left font-medium"
                                        >
                                            {column.label}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row, rowIndex) => (
                                    <tr
                                        key={row.id}
                                        className="border-border border-t"
                                    >
                                        <th
                                            scope="row"
                                            className="px-4 py-2 text-left font-medium"
                                        >
                                            {row.label}
                                            <span className="text-muted-foreground block text-xs font-normal">
                                                {row.path}
                                            </span>
                                        </th>
                                        {columns.map((column, columnIndex) => {
                                            const cell =
                                                matrix.cells[rowIndex]?.[
                                                    columnIndex
                                                ]
                                            return (
                                                <td
                                                    key={column.id}
                                                    className="px-1 py-1"
                                                >
                                                    {cell === undefined
                                                        ? null
                                                        : cellButton(cell)}
                                                </td>
                                            )
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <div className="divide-border divide-y md:hidden">
                        {rows.map((row, rowIndex) => (
                            <section
                                key={row.id}
                                aria-label={`${row.label} calls`}
                                className="px-4 py-3"
                            >
                                <h3 className="text-sm font-medium">{`${row.label} calls`}</h3>
                                <ul className="mt-1 space-y-1">
                                    {columns.map((column, columnIndex) => {
                                        const cell =
                                            matrix.cells[rowIndex]?.[
                                                columnIndex
                                            ]
                                        if (
                                            cell === undefined ||
                                            cell.state === 'same'
                                        )
                                            return null
                                        return (
                                            <li
                                                key={column.id}
                                                className="flex items-center justify-between gap-3 text-sm"
                                            >
                                                <span className="min-w-0 truncate">
                                                    {column.label}
                                                </span>
                                                {cellButton(cell)}
                                            </li>
                                        )
                                    })}
                                </ul>
                            </section>
                        ))}
                    </div>
                </>
            )}

            <Dialog
                open={adding !== null}
                onOpenChange={(open) => {
                    if (!open) setAdding(null)
                }}
            >
                <DialogContent
                    title="Add a rule for this pair"
                    description="Check what it would change, then add it."
                    size="lg"
                >
                    {adding === null ? null : (
                        <PolicyBuilder
                            groupId={groupId}
                            initial={{
                                effect: adding.effect,
                                fromServiceId: adding.fromId,
                                toServiceId: adding.toId,
                            }}
                            onAdded={() => {
                                setAdding(null)
                            }}
                        />
                    )}
                </DialogContent>
            </Dialog>
        </Panel>
    )
}
