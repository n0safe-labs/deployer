'use client'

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
import { PageError, PageLoading } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { ConfirmDestructive } from '@/components/forms/confirm-destructive'
import { FormField } from '@/components/forms/form-field'
import { useDirtyGuard } from '@/components/forms/use-dirty-guard'
import {
    useDeleteFleetAllocation,
    useSetFleetServerCapacity,
    useUpsertFleetAllocation,
} from '@/domains/fleet/hooks'
import { formatBytes, formatNumber, formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'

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

function cpuText(millicores: number | null): string {
    if (millicores === null) return '—'
    return `${formatNumber(millicores / 1000, { digits: 1 })} vCPU`
}

function memoryText(mb: number | null): string {
    if (mb === null) return '—'
    return formatBytes(mb * 1024 * 1024)
}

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
    canOperate,
}: {
    node: NodeDetail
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
    const belowCommitted =
        (cpu !== null &&
            cpu !== undefined &&
            Math.round(cpu * 1000) < node.allocationSummary.cpuMillicores) ||
        (memory !== null &&
            memory !== undefined &&
            memory < node.allocationSummary.memoryMb)
    const invalid = cpu === undefined || memory === undefined
    const unchanged =
        draft.cpu === initial.cpu && draft.memory === initial.memory

    const save = () => {
        if (cpu === undefined || memory === undefined || aboveEngine) return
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
                <p className="text-status-pending text-xs">
                    This ceiling is below what is already committed (
                    {cpuText(node.allocationSummary.cpuMillicores)} ·{' '}
                    {memoryText(node.allocationSummary.memoryMb)}). Saving
                    leaves the node over-committed; existing allocations are not
                    changed.
                </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="submit"
                    size="sm"
                    disabled={
                        invalid || unchanged || aboveEngine || update.isPending
                    }
                >
                    {update.isPending ? 'Saving…' : 'Save ceiling'}
                </Button>
                <span className="text-muted-foreground text-xs">
                    {unchanged
                        ? 'No changes'
                        : 'Stored on the node’s fleet record.'}
                </span>
            </div>
        </form>
    )
}

function AllocationEditor({
    node,
    allocation,
    canOperate,
}: {
    node: NodeDetail
    allocation: AllocationRow | null
    canOperate: boolean
}) {
    const upsert = useUpsertFleetAllocation()
    const remove = useDeleteFleetAllocation()
    const [confirmOpen, setConfirmOpen] = useState(false)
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

    const save = () => {
        if (invalid) return
        upsert.mutate(
            {
                serverNodeId: node.nodeId,
                allocationMode: draft.mode,
                cpuMillicores: Math.max(1, Math.round(cpu * 1000)),
                memoryMb: Math.max(1, Math.round(memory)),
                maxServices,
                isEnabled: draft.enabled,
            },
            {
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
            }
        )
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
                save()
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
                    error={
                        cpu === null || cpu === undefined
                            ? 'A budget is required.'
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
                    error={
                        memory === null || memory === undefined
                            ? 'A budget is required.'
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
                    disabled={invalid || unchanged || upsert.isPending}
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
    const overCommitted =
        (node.maxCpuMillicores !== null &&
            node.maxCpuMillicores - node.allocationSummary.cpuMillicores < 0) ||
        (node.maxMemoryMb !== null &&
            node.maxMemoryMb - node.allocationSummary.memoryMb < 0)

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
                    {metrics === null ? (
                        'The node has never reported a measurement, so the tick is absent — not zero.'
                    ) : (
                        <>
                            Measured <Time iso={metrics.reportedAt} />:{' '}
                            {formatPercent(metrics.cpuUsage, {
                                scale: 'fraction',
                            })}{' '}
                            CPU,{' '}
                            {formatPercent(metrics.memoryUsage, {
                                scale: 'fraction',
                            })}{' '}
                            memory, {formatNumber(metrics.activeStreams)} active
                            streams.
                        </>
                    )}
                </p>
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Set the ceiling</h2>
                <CeilingForm node={node} canOperate={canOperate} />
            </section>

            <section className="space-y-3">
                <h2 className="text-sm font-medium">Allocation</h2>
                {allocations === undefined ? (
                    allocationsLoading ? (
                        <PageLoading shape="table" rows={3} />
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
                                    reason="Without an allocation the scheduler places nothing here; headroom then equals the ceiling."
                                />
                            }
                        />
                        <AllocationEditor
                            node={node}
                            allocation={allocation}
                            canOperate={canOperate}
                        />
                    </>
                )}
            </section>
        </div>
    )
}
