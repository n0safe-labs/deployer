'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { EmptyState } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { ConfirmDestructive } from '@/components/forms/confirm-destructive'
import { FormField } from '@/components/forms/form-field'
import { useDirtyGuard } from '@/components/forms/use-dirty-guard'
import { useClusterTasks } from '@/domains/cluster/hooks'
import {
    useDeleteFleetAllocation,
    useFleetMetricsHistory,
    useSetFleetServerCapacity,
    useUpsertFleetAllocation,
} from '@/domains/fleet/hooks'
import { formatNumber, formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'
import { AuthDashboardNodesNodeId } from '@/routes'

import {
    formatCpu as cpuText,
    formatMemory as memoryText,
} from '../../_utils/capacity'
import { movingTaskCount } from '../../_utils/node-lifecycle-guard'

import { NodeUsageHistory } from './node-usage-history'

import type { AllocationRow, NodeDetail } from '../_models/node-facts'

const MODES: readonly AllocationRow['allocationMode'][] = [
    'dedicated_full',
    'dedicated_slice',
    'shared_slice',
]

const MODE_LABEL: Record<AllocationRow['allocationMode'], string> = {
    dedicated_full: 'Dedicated, whole node',
    dedicated_slice: 'Dedicated slice',
    shared_slice: 'Shared slice',
}

const ALLOCATION_COLUMNS: readonly DataTableColumn<AllocationRow>[] = [
    {
        id: 'mode',
        header: 'Mode',
        priority: 1,
        cell: (row) => (
            <span className="font-medium">{MODE_LABEL[row.allocationMode]}</span>
        ),
    },
    {
        id: 'cpu',
        header: 'CPU',
        align: 'end',
        priority: 2,
        cell: (row) => (
            <span className="tabular-nums">{cpuText(row.cpuMillicores)}</span>
        ),
    },
    {
        id: 'memory',
        header: 'Memory',
        align: 'end',
        priority: 3,
        cell: (row) => (
            <span className="tabular-nums">{memoryText(row.memoryMb)}</span>
        ),
    },
    {
        id: 'max-services',
        header: 'Max services',
        align: 'end',
        priority: 4,
        cell: (row) => (
            <span className="tabular-nums">
                {row.maxServices === null
                    ? 'unlimited'
                    : formatNumber(row.maxServices)}
            </span>
        ),
    },
]

/** The Select hands back a string; a mode outside the contract is not one. */
function isMode(value: string): value is AllocationRow['allocationMode'] {
    return MODES.some((mode) => mode === value)
}

/** Empty means "no ceiling" (the column stores null, not 0); undefined means unreadable. */
function parseQuantity(value: string): number | null | undefined {
    if (value.trim() === '') return null
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function clampRatio(value: number): number {
    if (!Number.isFinite(value)) return 0
    return Math.min(1, Math.max(0, value))
}

/**
 * One axis of the node: what is committed against what the ceiling allows, and
 * where the node actually is right now. The tick is drawn only when the engine
 * reported both a capacity and a measurement — a missing measurement is a gap,
 * not a zero.
 */
function CapacityBar({
    label,
    committed,
    ceiling,
    engine,
    usage,
    overCommitted,
}: {
    label: 'CPU' | 'Memory'
    committed: number
    ceiling: number | null
    engine: number | null
    usage: number | null
    /** The single lamp turns red when the commitment exceeds the ceiling. */
    overCommitted: boolean
}) {
    if (ceiling === null) {
        return (
            <div className="space-y-1">
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="text-muted-foreground text-sm">
                    No ceiling recorded — nothing to divide by.
                </p>
            </div>
        )
    }

    const fill = clampRatio(committed / ceiling)
    const tick =
        usage !== null && engine !== null
            ? clampRatio((usage * engine) / ceiling)
            : null

    return (
        <div className="space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{label}</span>
                <span className="tabular-nums">
                    {label === 'CPU'
                        ? `${cpuText(committed)} of ${cpuText(ceiling)}`
                        : `${memoryText(committed)} of ${memoryText(ceiling)}`}
                </span>
            </div>
            <div
                role="img"
                aria-label={`${label}: ${formatPercent(fill, { scale: 'fraction' })} committed${tick === null ? '' : `, ${formatPercent(tick, { scale: 'fraction' })} measured`}`}
                className="bg-muted relative h-1.5 w-full overflow-hidden rounded-full"
            >
                <div
                    className="bg-muted-foreground/30 h-full"
                    style={{ width: `${String(fill * 100)}%` }}
                />
                {tick === null ? null : (
                    <span
                        aria-hidden
                        className={
                            overCommitted
                                ? 'bg-status-danger absolute inset-y-0 w-0.5'
                                : 'bg-status-live absolute inset-y-0 w-0.5'
                        }
                        style={{ left: `${String(tick * 100)}%` }}
                    />
                )}
            </div>
        </div>
    )
}

function CeilingForm({
    node,
    allocations,
    canOperate,
}: {
    node: NodeDetail
    /** Every allocation on this node, so an over-commit can be counted by name. */
    allocations: readonly AllocationRow[]
    canOperate: boolean
}) {
    const update = useSetFleetServerCapacity()
    const initial = useMemo(
        () => ({
            cpu:
                node.maxCpuMillicores === null
                    ? ''
                    : String(node.maxCpuMillicores / 1000),
            memory: node.maxMemoryMb === null ? '' : String(node.maxMemoryMb),
        }),
        [node.maxCpuMillicores, node.maxMemoryMb]
    )
    // Seeded once from the saved ceiling. A save becomes the new baseline on
    // refetch, so the dirty count returns to zero without an effect.
    const [draft, setDraft] = useState(initial)
    useDirtyGuard(initial, draft)

    const name = node.displayName ?? node.nodeId.slice(0, 12)
    const cpu = parseQuantity(draft.cpu)
    const memory = parseQuantity(draft.memory)
    const engineCpu = node.engineCapacity.millicores
    const engineMemory = node.engineCapacity.memoryMb
    const aboveEngine =
        (cpu !== null &&
            cpu !== undefined &&
            engineCpu !== null &&
            Math.round(cpu * 1000) > engineCpu) ||
        (memory !== null &&
            memory !== undefined &&
            engineMemory !== null &&
            memory > engineMemory)
    const proposedCpu = typeof cpu === 'number' ? Math.round(cpu * 1000) : null
    const proposedMemory = typeof memory === 'number' ? Math.round(memory) : null
    const belowCommitted =
        (proposedCpu !== null &&
            proposedCpu < node.allocationSummary.cpuMillicores) ||
        (proposedMemory !== null &&
            proposedMemory < node.allocationSummary.memoryMb)
    // One allocation per node, so this count is 0 or 1 — it is still counted
    // from the rows rather than assumed, and the same rule runs in the API.
    const overAllocations = allocations.filter(
        (allocation) =>
            allocation.isEnabled &&
            ((proposedCpu !== null &&
                allocation.cpuMillicores > proposedCpu) ||
                (proposedMemory !== null &&
                    allocation.memoryMb > proposedMemory))
    ).length
    const invalid = cpu === undefined || memory === undefined
    const unchanged =
        draft.cpu === initial.cpu && draft.memory === initial.memory

    const save = () => {
        if (
            cpu === undefined ||
            memory === undefined ||
            aboveEngine ||
            belowCommitted
        )
            return
        update.mutate(
            {
                serverNodeId: node.nodeId,
                maxCpuMillicores:
                    cpu === null ? null : Math.max(1, Math.round(cpu * 1000)),
                maxMemoryMb:
                    memory === null ? null : Math.max(1, Math.round(memory)),
            },
            {
                onSuccess: () => {
                    toast.success('Capacity ceiling saved')
                },
                onError: (error) => {
                    toast.error('Could not save the capacity ceiling', {
                        description:
                            error instanceof Error ? error.message : undefined,
                    })
                },
            }
        )
    }

    if (!canOperate) {
        return (
            <p className="text-muted-foreground text-sm">
                Changing the ceiling needs the node:operate capability.
            </p>
        )
    }

    return (
        <form
            className="space-y-3"
            onSubmit={(event) => {
                event.preventDefault()
                save()
            }}
        >
            <div className="grid gap-3 sm:grid-cols-2">
                <FormField
                    label="vCPU ceiling"
                    hint="Empty removes the ceiling — it is not a ceiling of zero."
                    error={
                        cpu === undefined
                            ? 'Enter a positive number, or leave empty.'
                            : aboveEngine && engineCpu !== null
                              ? `The engine reports only ${cpuText(engineCpu)}; a ceiling above that cannot be met.`
                              : undefined
                    }
                >
                    <Input
                        type="number"
                        min="0.1"
                        step="0.1"
                        inputMode="decimal"
                        value={draft.cpu}
                        disabled={update.isPending}
                        placeholder="no ceiling"
                        onChange={(event) => {
                            setDraft((current) => ({
                                ...current,
                                cpu: event.target.value,
                            }))
                        }}
                    />
                </FormField>
                <FormField
                    label="Memory ceiling (MiB)"
                    hint={
                        engineMemory === null
                            ? 'The engine reported no memory capacity.'
                            : `The engine reports ${memoryText(engineMemory)}.`
                    }
                    error={
                        memory === undefined
                            ? 'Enter a positive number, or leave empty.'
                            : undefined
                    }
                >
                    <Input
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        value={draft.memory}
                        disabled={update.isPending}
                        placeholder="no ceiling"
                        onChange={(event) => {
                            setDraft((current) => ({
                                ...current,
                                memory: event.target.value,
                            }))
                        }}
                    />
                </FormField>
            </div>
            {typeof memory === 'number' &&
            engineMemory !== null &&
            memory > engineMemory ? (
                <p className="text-destructive text-xs">
                    The engine reports {memoryText(engineMemory)} of memory; a
                    ceiling above that cannot be met.
                </p>
            ) : null}
            {belowCommitted ? (
                <p className="text-destructive text-xs">
                    {name} has {cpuText(node.allocationSummary.cpuMillicores)} ·{' '}
                    {memoryText(node.allocationSummary.memoryMb)} committed, and{' '}
                    {overAllocations === 1
                        ? '1 allocation is'
                        : `${formatNumber(overAllocations)} allocations are`}{' '}
                    above a ceiling of{' '}
                    {proposedCpu === null ? 'no CPU' : cpuText(proposedCpu)} ·{' '}
                    {proposedMemory === null
                        ? 'no memory'
                        : memoryText(proposedMemory)}
                    . Saving is refused here and by the API: raise the ceiling or
                    shrink the allocation first.
                </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="submit"
                    size="sm"
                    disabled={
                        invalid ||
                        unchanged ||
                        aboveEngine ||
                        belowCommitted ||
                        update.isPending
                    }
                >
                    {update.isPending ? 'Saving…' : 'Save ceiling'}
                </Button>
                <span className="text-muted-foreground text-xs">
                    {unchanged
                        ? 'No changes'
                        : belowCommitted
                          ? 'Refused below the committed budget.'
                          : 'Stored on the node’s fleet record.'}
                </span>
            </div>
        </form>
    )
}

function AllocationEditor({
    node,
    allocation,
    placedTasks,
    canOperate,
}: {
    node: NodeDetail
    allocation: AllocationRow | null
    /** Tasks the engine reports on this node; null when the read has not answered. */
    placedTasks: number | null
    canOperate: boolean
}) {
    const upsert = useUpsertFleetAllocation()
    const remove = useDeleteFleetAllocation()
    const [confirmOpen, setConfirmOpen] = useState(false)
    const [shrinkOpen, setShrinkOpen] = useState(false)
    const initial = useMemo(
        () => ({
            mode: allocation?.allocationMode ?? 'dedicated_slice',
            cpu:
                allocation === null
                    ? ''
                    : String(allocation.cpuMillicores / 1000),
            memory: allocation === null ? '' : String(allocation.memoryMb),
            maxServices:
                allocation?.maxServices == null
                    ? ''
                    : String(allocation.maxServices),
            enabled: allocation?.isEnabled ?? true,
        }),
        [allocation]
    )
    // Seeded once from the saved allocation; the refetch after a save is the new
    // baseline, so no effect has to rewrite the operator's draft.
    const [draft, setDraft] = useState(initial)
    useDirtyGuard(initial, draft)

    const cpu = parseQuantity(draft.cpu)
    const memory = parseQuantity(draft.memory)
    const maxServices =
        draft.maxServices.trim() === ''
            ? null
            : parseQuantity(draft.maxServices)
    const invalid =
        cpu === undefined ||
        cpu === null ||
        memory === undefined ||
        memory === null ||
        maxServices === undefined
    const unchanged =
        draft.mode === initial.mode &&
        draft.cpu === initial.cpu &&
        draft.memory === initial.memory &&
        draft.maxServices === initial.maxServices &&
        draft.enabled === initial.enabled

    const nextCpu =
        cpu === null || cpu === undefined
            ? null
            : Math.max(1, Math.round(cpu * 1000))
    const nextMemory =
        memory === null || memory === undefined
            ? null
            : Math.max(1, Math.round(memory))
    // A budget above the ceiling cannot be honoured; the API refuses it too.
    const overCeiling =
        (nextCpu !== null &&
            node.maxCpuMillicores !== null &&
            nextCpu > node.maxCpuMillicores) ||
        (nextMemory !== null &&
            node.maxMemoryMb !== null &&
            nextMemory > node.maxMemoryMb)
    // Lowering the record is a real change to the promise this node carries:
    // running tasks are not evicted, but the operator should see what moves.
    const shrinks =
        allocation !== null &&
        ((nextCpu !== null && nextCpu < allocation.cpuMillicores) ||
            (nextMemory !== null && nextMemory < allocation.memoryMb) ||
            (maxServices !== null &&
                maxServices !== undefined &&
                allocation.maxServices !== null &&
                maxServices < allocation.maxServices))
    const blocked = invalid || overCeiling

    const payload =
        nextCpu === null || nextMemory === null
            ? null
            : {
                  serverNodeId: node.nodeId,
                  allocationMode: draft.mode,
                  cpuMillicores: nextCpu,
                  memoryMb: nextMemory,
                  maxServices,
                  isEnabled: draft.enabled,
              }

    const save = () => {
        if (payload === null || overCeiling) return
        upsert.mutate(payload, {
            onSuccess: () => {
                toast.success(
                    allocation === null
                        ? 'Allocation granted'
                        : 'Allocation updated'
                )
            },
            onError: (error) => {
                toast.error('Could not save the allocation', {
                    description:
                        error instanceof Error ? error.message : undefined,
                })
            },
        })
    }

    // The dialog keeps its own rejection inline instead of a toast behind it.
    const confirmShrink = async () => {
        if (payload === null || overCeiling) return
        await upsert.mutateAsync(payload)
        toast.success('Allocation lowered')
        setShrinkOpen(false)
    }

    if (!canOperate) {
        return (
            <p className="text-muted-foreground text-sm">
                Granting or changing an allocation needs the node:operate
                capability.
            </p>
        )
    }

    return (
        <form
            className="space-y-3"
            onSubmit={(event) => {
                event.preventDefault()
                if (blocked) return
                if (shrinks) setShrinkOpen(true)
                else save()
            }}
        >
            <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Mode" required>
                    <Select
                        value={draft.mode}
                        onValueChange={(value) => {
                            if (!isMode(value)) return
                            setDraft((current) => ({
                                ...current,
                                mode: value,
                            }))
                        }}
                    >
                        <SelectTrigger>
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {MODES.map((mode) => (
                                <SelectItem key={mode} value={mode}>
                                    {MODE_LABEL[mode]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </FormField>
                <FormField label="Max services" hint="Empty means unlimited.">
                    <Input
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        value={draft.maxServices}
                        placeholder="unlimited"
                        onChange={(event) => {
                            setDraft((current) => ({
                                ...current,
                                maxServices: event.target.value,
                            }))
                        }}
                    />
                </FormField>
                <FormField
                    label="vCPU budget"
                    required
                    hint={
                        node.maxCpuMillicores === null
                            ? 'No ceiling is recorded, so any budget is accepted.'
                            : `The ceiling is ${cpuText(node.maxCpuMillicores)}.`
                    }
                    error={
                        cpu === null || cpu === undefined
                            ? 'A budget is required.'
                            : nextCpu !== null &&
                                node.maxCpuMillicores !== null &&
                                nextCpu > node.maxCpuMillicores
                              ? `Above the ${cpuText(node.maxCpuMillicores)} ceiling — refused here and by the API.`
                              : undefined
                    }
                >
                    <Input
                        type="number"
                        min="0.1"
                        step="0.1"
                        inputMode="decimal"
                        value={draft.cpu}
                        onChange={(event) => {
                            setDraft((current) => ({
                                ...current,
                                cpu: event.target.value,
                            }))
                        }}
                    />
                </FormField>
                <FormField
                    label="Memory budget (MiB)"
                    required
                    hint={
                        node.maxMemoryMb === null
                            ? 'No ceiling is recorded, so any budget is accepted.'
                            : `The ceiling is ${memoryText(node.maxMemoryMb)}.`
                    }
                    error={
                        memory === null || memory === undefined
                            ? 'A budget is required.'
                            : nextMemory !== null &&
                                node.maxMemoryMb !== null &&
                                nextMemory > node.maxMemoryMb
                              ? `Above the ${memoryText(node.maxMemoryMb)} ceiling — refused here and by the API.`
                              : undefined
                    }
                >
                    <Input
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        value={draft.memory}
                        onChange={(event) => {
                            setDraft((current) => ({
                                ...current,
                                memory: event.target.value,
                            }))
                        }}
                    />
                </FormField>
            </div>
            <label className="flex items-center gap-2 text-sm">
                <Switch
                    checked={draft.enabled}
                    onCheckedChange={(checked) => {
                        setDraft((current) => ({
                            ...current,
                            enabled: checked,
                        }))
                    }}
                />
                Enabled — a disabled allocation is not counted as committed
            </label>
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="submit"
                    size="sm"
                    disabled={blocked || unchanged || upsert.isPending}
                >
                    {upsert.isPending
                        ? 'Saving…'
                        : allocation === null
                          ? 'Grant allocation'
                          : 'Save allocation'}
                </Button>
                {allocation === null ? null : (
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive"
                        onClick={() => {
                            setConfirmOpen(true)
                        }}
                    >
                        Remove allocation
                    </Button>
                )}
                <span className="text-muted-foreground text-xs">
                    {unchanged ? 'No changes' : 'One allocation per node.'}
                </span>
            </div>

            {allocation === null ? null : (
                <ConfirmDestructive
                    open={shrinkOpen}
                    onOpenChange={setShrinkOpen}
                    level="consequence"
                    title="Lower this node’s budget?"
                    objectName={node.displayName ?? node.nodeId.slice(0, 12)}
                    confirmLabel="Lower allocation"
                    consequence={
                        <>
                            The record goes from{' '}
                            {cpuText(allocation.cpuMillicores)} ·{' '}
                            {memoryText(allocation.memoryMb)} to{' '}
                            {nextCpu === null ? '—' : cpuText(nextCpu)} ·{' '}
                            {nextMemory === null ? '—' : memoryText(nextMemory)}.
                            {' '}
                            {placedTasks === null
                                ? 'The tasks placed here could not be read, so their count is unknown.'
                                : `${formatNumber(placedTasks)} ${placedTasks === 1 ? 'task stays' : 'tasks stay'} running; this save evicts nothing.`}{' '}
                            {maxServices !== null &&
                            maxServices !== undefined &&
                            allocation.maxServices !== null &&
                            maxServices < allocation.maxServices
                                ? `The service cap drops from ${formatNumber(allocation.maxServices)} to ${formatNumber(maxServices)}; placement itself is unchanged.`
                                : ''}
                        </>
                    }
                    pending={upsert.isPending}
                    onConfirm={confirmShrink}
                />
            )}

            {allocation === null ? null : (
                <ConfirmDestructive
                    open={confirmOpen}
                    onOpenChange={setConfirmOpen}
                    level="consequence"
                    title="Remove this allocation?"
                    objectName={node.displayName ?? node.nodeId}
                    confirmLabel="Remove allocation"
                    consequence="The scheduler stops placing services here and the committed budget returns to zero."
                    pending={remove.isPending}
                    onConfirm={async () => {
                        await remove.mutateAsync({ serverNodeId: node.nodeId })
                        toast.success('Allocation removed')
                        setConfirmOpen(false)
                    }}
                />
            )}
        </form>
    )
}

/**
 * Capacity — the one lamp of this page. Ceiling vs what the engine reports,
 * what is committed, and where the node actually is; then the two writes
 * (ceiling, allocation) that change the ledger. Headroom is `ceiling −
 * committed`, the same subtraction the API's admission check makes.
 *
 * Placement sits between them: the engine's task list says what actually runs
 * here, is grouped by service, and doubles as the drain progress — a drained
 * node prints the count that is still moving until the stream reports zero.
 */
export function NodeCapacityTab({
    node,
    allocations,
    allocationsLoading,
    onRetryAllocations,
    canOperate,
}: {
    node: NodeDetail
    /** `undefined` when the read has not produced data — not an empty list. */
    allocations: readonly AllocationRow[] | undefined
    /** True while the first read is still in flight; distinguishes pending from failed. */
    allocationsLoading: boolean
    onRetryAllocations: () => void
    canOperate: boolean
}) {
    // One row per node (unique index on the server id): edit it whatever its
    // enabled state, so a disabled allocation can still be changed or removed.
    const allocation = allocations?.[0] ?? null
    const disabledAllocations = (allocations ?? []).filter(
        (row) => !row.isEnabled
    )
    const metrics = node.metrics
    // The node's own pressure history: the same table the fleet row's newest
    // sample comes from, read for the last hour and bucketed by the API.
    const history = useFleetMetricsHistory({ serverNodeId: node.nodeId })
    const overCommitted =
        (node.maxCpuMillicores !== null &&
            node.maxCpuMillicores - node.allocationSummary.cpuMillicores < 0) ||
        (node.maxMemoryMb !== null &&
            node.maxMemoryMb - node.allocationSummary.memoryMb < 0)

    // Placement: the engine's own task list for this node, the same read the
    // drain wizard counts. The live stream keeps it current after a drain.
    const tasks = useClusterTasks(
        node.swarmNodeId === null ? undefined : { nodeId: node.swarmNodeId },
        { enabled: node.swarmNodeId !== null }
    )
    const placed = useMemo(() => {
        const rows = tasks.data
        if (rows === undefined) return undefined
        const byService = new Map<string, number>()
        for (const task of rows) {
            const name =
                task.serviceName === ''
                    ? 'Unnamed service'
                    : task.serviceName
            byService.set(name, (byService.get(name) ?? 0) + 1)
        }
        return [...byService.entries()].sort((a, b) => b[1] - a[1])
    }, [tasks.data])
    const placedTotal = placed?.reduce((sum, [, count]) => sum + count, 0)
    const moving = tasks.data === undefined ? null : movingTaskCount(tasks.data)
    const checkedAt =
        tasks.dataUpdatedAt === 0 ? null : tasks.dataUpdatedAt

    return (
        <div className="space-y-8">
            <section className="space-y-4">
                <h2 className="text-sm font-medium">
                    Committed against the ceiling
                </h2>
                <dl className="border-border/60 grid gap-x-6 gap-y-2 border-b pb-4 text-sm sm:grid-cols-2">
                    <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">Ceiling</dt>
                        <dd className="tabular-nums">
                            {cpuText(node.maxCpuMillicores)} ·{' '}
                            {memoryText(node.maxMemoryMb)}
                        </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">
                            Engine reports
                        </dt>
                        <dd className="tabular-nums">
                            {cpuText(node.engineCapacity.millicores)} ·{' '}
                            {memoryText(node.engineCapacity.memoryMb)}
                        </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">Committed</dt>
                        <dd className="tabular-nums">
                            {cpuText(node.allocationSummary.cpuMillicores)} ·{' '}
                            {memoryText(node.allocationSummary.memoryMb)}
                        </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">Headroom</dt>
                        <dd
                            className={cn(
                                'tabular-nums',
                                overCommitted && 'text-destructive'
                            )}
                        >
                            {cpuText(
                                node.maxCpuMillicores === null
                                    ? null
                                    : node.maxCpuMillicores -
                                          node.allocationSummary.cpuMillicores
                            )}{' '}
                            ·{' '}
                            {memoryText(
                                node.maxMemoryMb === null
                                    ? null
                                    : node.maxMemoryMb -
                                          node.allocationSummary.memoryMb
                            )}
                        </dd>
                    </div>
                </dl>

                {disabledAllocations.length > 0 ? (
                    <p className="text-muted-foreground text-xs">
                        {formatNumber(disabledAllocations.length)} disabled
                        allocation
                        {disabledAllocations.length === 1 ? '' : 's'} (
                        {cpuText(
                            disabledAllocations.reduce(
                                (sum, row) => sum + row.cpuMillicores,
                                0
                            )
                        )}{' '}
                        ·{' '}
                        {memoryText(
                            disabledAllocations.reduce(
                                (sum, row) => sum + row.memoryMb,
                                0
                            )
                        )}
                        ) are on record and not counted as committed.
                    </p>
                ) : null}

                <div className="grid gap-4 sm:grid-cols-2">
                    <CapacityBar
                        label="CPU"
                        committed={node.allocationSummary.cpuMillicores}
                        ceiling={node.maxCpuMillicores}
                        engine={node.engineCapacity.millicores}
                        usage={metrics?.cpuUsage ?? null}
                        overCommitted={
                            node.maxCpuMillicores !== null &&
                            node.allocationSummary.cpuMillicores >
                                node.maxCpuMillicores
                        }
                    />
                    <CapacityBar
                        label="Memory"
                        committed={node.allocationSummary.memoryMb}
                        ceiling={node.maxMemoryMb}
                        engine={node.engineCapacity.memoryMb}
                        usage={metrics?.memoryUsage ?? null}
                        overCommitted={
                            node.maxMemoryMb !== null &&
                            node.allocationSummary.memoryMb > node.maxMemoryMb
                        }
                    />
                </div>

                <p className="text-muted-foreground text-xs">
                    {metrics === null
                        ? 'The node has never reported a measurement, so the tick is absent — not zero.'
                        : `The tick is the newest engine sample, taken ${formatPercent(metrics.cpuUsage, { scale: 'fraction' })} CPU and ${formatPercent(metrics.memoryUsage, { scale: 'fraction' })} memory.`}
                </p>

                <NodeUsageHistory
                    points={history.data?.points}
                    windowMinutes={history.data?.windowMinutes ?? 60}
                    latest={metrics}
                    isLoading={history.isLoading}
                    isError={history.isError}
                    onRetry={() => void history.refetch()}
                />
            </section>

            <section className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h2 className="text-sm font-medium">Placement</h2>
                    <span className="text-muted-foreground text-xs">
                        {checkedAt === null ? (
                            'not read yet'
                        ) : (
                            <>
                                read{' '}
                                <Time
                                    iso={new Date(checkedAt).toISOString()}
                                />
                            </>
                        )}
                    </span>
                </div>
                <p className="text-muted-foreground text-sm">
                    Committed is the record (
                    {cpuText(node.allocationSummary.cpuMillicores)} ·{' '}
                    {memoryText(node.allocationSummary.memoryMb)}); placed is
                    what the engine runs here.
                    {placedTotal === undefined || placed === undefined
                        ? ''
                        : ` ${formatNumber(placedTotal)} ${placedTotal === 1 ? 'task' : 'tasks'} across ${formatNumber(placed.length)} ${placed.length === 1 ? 'service' : 'services'}.`}
                </p>

                {node.scheduling === 'drained' ? (
                    <p
                        className={
                            moving === 0
                                ? 'text-status-live text-sm'
                                : 'text-status-pending text-sm'
                        }
                    >
                        {moving === null
                            ? 'Draining — the engine’s task list did not answer, so the remaining count is unknown.'
                            : moving === 0
                              ? 'Drained: no task remains here. The node can be activated or deleted.'
                              : `Draining — ${formatNumber(moving)} ${moving === 1 ? 'task' : 'tasks'} still placed. The count follows the live task stream until it reaches zero; no refresh is needed.`}
                    </p>
                ) : null}

                {node.scheduling === 'schedulable' &&
                moving !== null &&
                moving > 0 ? (
                    <p className="text-muted-foreground text-xs">
                        To move these tasks, open{' '}
                        <Link
                            href={`${AuthDashboardNodesNodeId({ nodeId: node.nodeId })}?tab=settings`}
                            className="text-foreground underline underline-offset-4"
                        >
                            Drain in Settings
                        </Link>
                        : the confirmation names the destination nodes and
                        refuses when none has headroom.
                    </p>
                ) : null}

                {node.swarmNodeId === null ? (
                    <p className="text-muted-foreground text-sm">
                        This node has not completed a Swarm inventory sweep, so
                        the engine cannot be asked what runs here.
                    </p>
                ) : placed === undefined ? (
                    tasks.isLoading ? (
                        <DeferredLoading busy shape="table" rows={2} />
                    ) : (
                        <PageError
                            title="Placement not read"
                            message="The per-node task list did not answer, so no task count is printed rather than zero."
                            onRetry={() => void tasks.refetch()}
                            register="blocked"
                        />
                    )
                ) : placed.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No task is placed on this node.
                    </p>
                ) : (
                    <ul className="flex flex-wrap gap-1.5">
                        {placed.map(([name, count]) => (
                            <li
                                key={name}
                                className="border-border/60 flex items-baseline gap-1.5 rounded-full border px-2 py-0.5 text-xs"
                            >
                                <span className="max-w-56 truncate">
                                    {name}
                                </span>
                                <span className="text-muted-foreground tabular-nums">
                                    {formatNumber(count)}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Set the ceiling</h2>
                <CeilingForm
                    node={node}
                    allocations={allocations ?? []}
                    canOperate={canOperate}
                />
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Allocation</h2>
                {allocations === undefined ? (
                    allocationsLoading ? (
                        <DeferredLoading busy shape="table" rows={3} />
                    ) : (
                        <PageError
                            title="Allocations not loaded"
                            message="The fleet read did not answer, so the committed budget and the editor are unavailable."
                            onRetry={onRetryAllocations}
                            register="blocked"
                        />
                    )
                ) : (
                    <>
                        <DataTableShell
                            label="Allocations on this node"
                            caption="The resource budget the fleet grants this node"
                            rows={allocations}
                            columns={ALLOCATION_COLUMNS}
                            rowKey={(row) => row.id}
                            mobileFamily="B"
                            empty={
                                <EmptyState
                                    compact
                                    title="No allocation on this node"
                                    reason="Without an allocation the scheduler places nothing here; headroom then equals the ceiling. Grant one in the editor below."
                                    docs="fleet"
                                />
                            }
                        />
                        <AllocationEditor
                            node={node}
                            allocation={allocation}
                            placedTasks={moving}
                            canOperate={canOperate}
                        />
                    </>
                )}
            </section>
        </div>
    )
}
