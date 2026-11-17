'use client'

import { Calculator, Cpu } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState } from '@/components/dashboard'
import { useSetFleetServerCapacity } from '@/domains/fleet/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'

import {
    capacityForecast,
    formatCpu,
    formatMemory,
} from '../../_utils/capacity'

import type { AllocationRow, NodeDetail } from './node-overview-tab'

/** Empty means "no ceiling": the server summary stores `null`, not `0`. */
function parsePositive(value: string): number | null | undefined {
    if (value.trim() === '') return null
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function CeilingEditor({ node }: { node: NodeDetail }) {
    const canManage = useIsPlatformAdmin()
    const update = useSetFleetServerCapacity()
    const initialCpu =
        node.maxCpuMillicores === null
            ? ''
            : String(node.maxCpuMillicores / 1000)
    const initialMemory =
        node.maxMemoryMb === null ? '' : String(node.maxMemoryMb)
    const [cpu, setCpu] = useState(initialCpu)
    const [memory, setMemory] = useState(initialMemory)

    useEffect(() => {
        setCpu(initialCpu)
        setMemory(initialMemory)
    }, [initialCpu, initialMemory])

    const cpuValue = parsePositive(cpu)
    const memoryValue = parsePositive(memory)
    const invalid = cpuValue === undefined || memoryValue === undefined
    const unchanged = cpu === initialCpu && memory === initialMemory
    const reservedCpu = node.allocationSummary.cpuMillicores
    const reservedMemory = node.allocationSummary.memoryMb
    const belowReserved =
        (cpuValue !== null &&
            cpuValue !== undefined &&
            Math.round(cpuValue * 1000) < reservedCpu) ||
        (memoryValue !== null &&
            memoryValue !== undefined &&
            memoryValue < reservedMemory)

    const save = () => {
        if (cpuValue === undefined || memoryValue === undefined) return
        update.mutate({
            serverNodeId: node.nodeId,
                    maxCpuMillicores:
                        cpuValue === null
                            ? null
                            : Math.max(1, Math.round(cpuValue * 1000)),
            maxMemoryMb:
                memoryValue === null
                    ? null
                    : Math.max(1, Math.round(memoryValue)),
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

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <Cpu className="text-muted-foreground size-4" /> Capacity
                    ceiling
                </CardTitle>
                <CardDescription>
                    The most this node may be allocated. Empty means no ceiling
                    is recorded — not a ceiling of zero.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                        <span className="text-muted-foreground">vCPU</span>
                        <Input
                            type="number"
                            min="0.1"
                            step="0.1"
                            inputMode="decimal"
                            value={cpu}
                            disabled={!canManage || update.isPending}
                            placeholder="no ceiling"
                            onChange={(event) => {
                                setCpu(event.target.value)
                            }}
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="text-muted-foreground">Memory (MB)</span>
                        <Input
                            type="number"
                            min="1"
                            step="1"
                            inputMode="numeric"
                            value={memory}
                            disabled={!canManage || update.isPending}
                            placeholder="no ceiling"
                            onChange={(event) => {
                                setMemory(event.target.value)
                            }}
                        />
                    </label>
                </div>
                {invalid ? (
                    <p role="alert" className="text-destructive text-xs">
                        A ceiling must be a positive number, or empty to remove
                        it.
                    </p>
                ) : belowReserved ? (
                    <p role="alert" className="text-status-pending text-xs">
                        This ceiling is below what is already reserved (
                        {formatCpu(reservedCpu)} · {formatMemory(reservedMemory)}{' '}
                        across {node.allocationSummary.services} allocation
                        {node.allocationSummary.services === 1 ? '' : 's'}).
                        Saving starves the node; existing allocations are not
                        changed.
                    </p>
                ) : null}
                {!canManage ? (
                    <p className="text-muted-foreground text-xs">
                        Read-only: changing a node&apos;s capacity ceiling is a
                        platform administrator action.
                    </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-3">
                    <Button
                        type="button"
                        size="sm"
                        disabled={
                            !canManage ||
                            invalid ||
                            unchanged ||
                            update.isPending
                        }
                        onClick={save}
                    >
                        {update.isPending ? 'Saving…' : 'Save ceiling'}
                    </Button>
                    <span className="text-muted-foreground text-xs">
                        {!canManage
                            ? 'Disabled: requires a platform administrator.'
                            : unchanged
                              ? 'No changes'
                              : 'Stored on the node’s fleet record.'}
                    </span>
                </div>
            </CardContent>
        </Card>
    )
}

function ForecastCard({
    node,
    allocations,
    onRetryAllocations,
}: {
    node: NodeDetail
    allocations: readonly AllocationRow[] | undefined
    onRetryAllocations: () => void
}) {
    const forecast = capacityForecast({
        ceiling: {
            cpuMillicores: node.maxCpuMillicores,
            memoryMb: node.maxMemoryMb,
        },
        reserved: node.allocationSummary,
        footprints:
            allocations === undefined
                ? []
                : allocations.map((allocation) => ({
                      cpuMillicores: allocation.cpuMillicores,
                      memoryMb: allocation.memoryMb,
                  })),
    })
    const hasCeiling =
        node.maxCpuMillicores !== null || node.maxMemoryMb !== null

    return (
        <Card>
            <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1.5">
                        <CardTitle className="flex items-center gap-2">
                            <Calculator className="text-muted-foreground size-4" />{' '}
                            What still fits
                        </CardTitle>
                        <CardDescription>
                            Ceiling minus reserved, minus the largest existing
                            allocation. No live usage is subtracted: this is not
                            a measurement.
                        </CardDescription>
                    </div>
                    <Badge variant="outline" className="font-normal">
                        Static estimate
                    </Badge>
                </div>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
                {allocations === undefined ? (
                    <p role="status" className="text-status-pending">
                        Allocations have not loaded, so the largest footprint is
                        unknown and no forecast is shown.{' '}
                        <Button
                            variant="link"
                            size="sm"
                            className="h-auto p-0"
                            onClick={onRetryAllocations}
                        >
                            Retry
                        </Button>
                    </p>
                ) : !hasCeiling ? (
                    <p className="text-muted-foreground">
                        No ceiling is recorded for this node, so there is nothing
                        to forecast against. Set one above.
                    </p>
                ) : (
                    <>
                        <div className="grid gap-2 sm:grid-cols-3">
                            <div>
                                <p className="text-muted-foreground text-xs">
                                    Ceiling
                                </p>
                                <p className="font-medium tabular-nums">
                                    {formatCpu(node.maxCpuMillicores)} ·{' '}
                                    {formatMemory(node.maxMemoryMb)}
                                </p>
                            </div>
                            <div>
                                <p className="text-muted-foreground text-xs">
                                    Reserved
                                </p>
                                <p className="font-medium tabular-nums">
                                    {formatCpu(forecast.reserved.cpuMillicores)}{' '}
                                    · {formatMemory(forecast.reserved.memoryMb)}
                                </p>
                            </div>
                            <div>
                                <p className="text-muted-foreground text-xs">
                                    Largest allocation
                                </p>
                                <p className="font-medium tabular-nums">
                                    {forecast.largest === null
                                        ? 'none yet'
                                        : `${formatCpu(forecast.largest.cpuMillicores)} · ${formatMemory(forecast.largest.memoryMb)}`}
                                </p>
                            </div>
                        </div>
                        <p
                            className={
                                (forecast.headroom.cpuMillicores ?? 0) < 0 ||
                                (forecast.headroom.memoryMb ?? 0) < 0
                                    ? 'text-destructive'
                                    : undefined
                            }
                        >
                            <span className="font-medium">Headroom:</span>{' '}
                            {formatCpu(forecast.headroom.cpuMillicores)} ·{' '}
                            {formatMemory(forecast.headroom.memoryMb)}
                            {(
                                forecast.headroom.cpuMillicores ?? 0
                            ) < 0 ||
                            (forecast.headroom.memoryMb ?? 0) < 0
                                ? ' — over-allocated.'
                                : ' left for one more allocation of the largest size.'}
                        </p>
                    </>
                )}
            </CardContent>
        </Card>
    )
}

export function NodeCapacityTab({
    node,
    allocations,
    onRetryAllocations,
}: {
    node: NodeDetail
    /** `undefined` when the read has not produced data — not an empty list. */
    allocations: readonly AllocationRow[] | undefined
    onRetryAllocations: () => void
}) {
    return (
        <div className="space-y-5">
            <ForecastCard
                node={node}
                allocations={allocations}
                onRetryAllocations={onRetryAllocations}
            />
            <CeilingEditor node={node} />

            <Card>
                <CardHeader>
                    <CardTitle>Allocations on this node</CardTitle>
                    <CardDescription>
                        The per-service budgets the fleet reports. The forecast
                        uses the largest row here as its single-service
                        footprint.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {allocations === undefined ? (
                        <p role="status" className="text-muted-foreground text-sm">
                            Allocations have not loaded, or the fleet read
                            failed.{' '}
                            <Button
                                variant="link"
                                size="sm"
                                className="h-auto p-0"
                                onClick={onRetryAllocations}
                            >
                                Retry
                            </Button>
                        </p>
                    ) : allocations.length === 0 ? (
                        <EmptyState
                            compact
                            icon={Cpu}
                            title="No allocation on this node"
                            description="Nothing is reserved here, so the scheduler places nothing. The forecast then equals the ceiling."
                        />
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Mode</TableHead>
                                    <TableHead className="text-right">
                                        CPU
                                    </TableHead>
                                    <TableHead className="text-right">
                                        Memory
                                    </TableHead>
                                    <TableHead className="text-right">
                                        Max services
                                    </TableHead>
                                    <TableHead>Enabled</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {allocations.map((allocation) => (
                                    <TableRow key={allocation.id}>
                                        <TableCell className="font-medium">
                                            {allocation.allocationMode}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {formatCpu(
                                                allocation.cpuMillicores
                                            )}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {formatMemory(allocation.memoryMb)}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {allocation.maxServices ??
                                                'unlimited'}
                                        </TableCell>
                                        <TableCell>
                                            {allocation.isEnabled
                                                ? 'Enabled'
                                                : 'Disabled'}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
