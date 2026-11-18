/**
 * Capacity is a ledger: committed (a record) against a ceiling (a record).
 * Usage is a measurement and arrives separately (`metrics`), so it is never
 * added to or subtracted from this arithmetic.
 *
 * There is at most one allocation per node (the table has a unique index on
 * `serverNodeId`), so headroom is `ceiling − committed`; subtracting a "largest
 * allocation" again reported `ceiling − 2 × budget` for the only budget there is.
 * Disabled rows are named, never counted.
 */
import { formatBytes, formatNumber } from '@/lib/format'

export interface CapacityCeiling {
    cpuMillicores: number | null
    memoryMb: number | null
}

export interface CapacityAmount {
    cpuMillicores: number
    memoryMb: number
}

export interface AllocationFootprint extends CapacityAmount {
    isEnabled: boolean
}

export interface CapacityLedger {
    ceiling: CapacityCeiling
    committed: CapacityAmount
    /** Disabled rows: real records the scheduler ignores. */
    disabled: CapacityAmount & { count: number }
    /** `ceiling − committed`; null for a dimension with no ceiling. */
    headroom: CapacityCeiling
    /** Committed share of the ceiling, 0–1 (CPU first, memory when CPU is unset). */
    ratio: number | null
    hasAllocation: boolean
    overCommitted: boolean
}

export function capacityLedger(input: {
    ceiling: CapacityCeiling
    allocations: readonly AllocationFootprint[]
}): CapacityLedger {
    const committed = { cpuMillicores: 0, memoryMb: 0 }
    const disabled = { cpuMillicores: 0, memoryMb: 0, count: 0 }

    for (const allocation of input.allocations) {
        const target = allocation.isEnabled ? committed : disabled
        target.cpuMillicores += allocation.cpuMillicores
        target.memoryMb += allocation.memoryMb
        if (!allocation.isEnabled) disabled.count += 1
    }

    const { ceiling } = input
    const headroom: CapacityCeiling = {
        cpuMillicores:
            ceiling.cpuMillicores === null
                ? null
                : ceiling.cpuMillicores - committed.cpuMillicores,
        memoryMb:
            ceiling.memoryMb === null
                ? null
                : ceiling.memoryMb - committed.memoryMb,
    }

    const ratio =
        ceiling.cpuMillicores !== null && ceiling.cpuMillicores > 0
            ? committed.cpuMillicores / ceiling.cpuMillicores
            : ceiling.memoryMb !== null && ceiling.memoryMb > 0
              ? committed.memoryMb / ceiling.memoryMb
              : null

    return {
        ceiling,
        committed,
        disabled,
        headroom,
        ratio,
        hasAllocation:
            input.allocations.length > 0 &&
            (committed.cpuMillicores > 0 ||
                committed.memoryMb > 0 ||
                input.allocations.some((allocation) => allocation.isEnabled)),
        overCommitted:
            (ceiling.cpuMillicores !== null &&
                committed.cpuMillicores > ceiling.cpuMillicores) ||
            (ceiling.memoryMb !== null &&
                committed.memoryMb > ceiling.memoryMb),
    }
}

/** `2000` -> `"2.0 vCPU"`; `—` for no ceiling. */
export function formatCpu(millicores: number | null | undefined): string {
    if (millicores === null || millicores === undefined) return '—'
    return `${formatNumber(millicores / 1000, { digits: 1 })} vCPU`
}

/** `8192` -> `"8 GiB"`; `—` for no ceiling. */
export function formatMemory(mb: number | null | undefined): string {
    if (mb === null || mb === undefined) return '—'
    return formatBytes(mb * 1024 * 1024)
}
