/**
 * Pure presentation model for a node's hardware facts and its static capacity
 * forecast. The shapes mirror the fleet contracts locally: the dashboard does
 * not depend on that package, and an unknown fact stays `null` with its reason
 * rather than being invented as 0.
 */

export interface HardwareText {
    value: string | null
    source: 'local-engine' | 'swarm-node' | null
    unknownReason: string | null
}

export interface HardwareNumber {
    value: number | null
    source: 'local-engine' | 'swarm-node' | null
    unknownReason: string | null
}

export interface NodeHardwareView {
    nodeId: string
    swarmNodeId: string | null
    os: HardwareText
    kernel: HardwareText
    engineVersion: HardwareText
    architecture: HardwareText
    cpuModel: HardwareText
    cpuCount: HardwareNumber
    memoryBytes: HardwareNumber
    diskTotalBytes: HardwareNumber
    probedAt: string | null
}

export type NodeCapacityView =
    | {
          status: 'ok'
          isStatic: true
          nodeId: string
          swarmNodeId: string | null
          ceiling: { cpuMillicores: number; memoryMb: number }
          reserved: {
              cpuMillicores: number
              memoryMb: number
              services: number
          }
          remaining: { cpuMillicores: number; memoryMb: number }
          largest: {
              serviceName: string
              cpuMillicores: number
              memoryMb: number
              constraints: string[]
              matchedBy: { constraint: string; label: string; value: string }[]
          } | null
          largestUnknownReason: string | null
          afterLargest: {
              cpuMillicores: number
              memoryMb: number
              fits: boolean
          } | null
          note: string
      }
    | {
          status: 'refused'
          code: 'node-unknown' | 'ceiling-unknown'
          reason: string
      }

export type NodeCapacityOk = Extract<NodeCapacityView, { status: 'ok' }>

// ─── Byte and CPU formatting ────────────────────────────────────────────────

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] as const

/**
 * Binary byte sizes (`512 MiB`, `8 GiB`). Null — and anything that is not a
 * finite number — is null, never `'0 B'`: an unknown size is not zero bytes.
 * A true 0 is `'0 B'`. Negative values keep their sign (a negative remaining
 * memory is a real, over-committed figure, not an unknown one).
 */
export function formatBytes(bytes: number | null | undefined): string | null {
    if (bytes === null || bytes === undefined || !Number.isFinite(bytes))
        return null
    if (bytes === 0) return '0 B'
    const sign = bytes < 0 ? '-' : ''
    let value = Math.abs(bytes)
    let unit = 0
    while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
        value /= 1024
        unit += 1
    }
    if (unit === 0) return `${sign}${String(Math.round(value))} B`
    const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2
    const factor = 10 ** decimals
    let rounded = Math.round(value * factor) / factor
    if (rounded >= 1024 && unit < BYTE_UNITS.length - 1) {
        rounded = 1
        unit += 1
    }
    const label = BYTE_UNITS[unit] ?? 'B'
    const formatted = new Intl.NumberFormat('en-US', {
        maximumFractionDigits: decimals,
    }).format(rounded)
    return `${sign}${formatted} ${label}`
}

/**
 * Millicores as cores when the value reads cleanly (`1500` → `1.5 cores`),
 * otherwise as millicores (`500` → `500 mCPU`). The sign is preserved so a
 * negative remainder displays as itself.
 */
export function formatMillicores(millicores: number): string {
    if (!Number.isFinite(millicores)) return '—'
    const sign = millicores < 0 ? '-' : ''
    const absolute = Math.abs(millicores)
    if (absolute >= 1000 && absolute % 100 === 0) {
        const cores = absolute / 1000
        const text = Number.isInteger(cores) ? String(cores) : cores.toFixed(1)
        return `${sign}${text} ${cores === 1 ? 'core' : 'cores'}`
    }
    return `${sign}${String(absolute)} mCPU`
}

/** A forecast memory figure in MB, via binary bytes (`8192` → `8 GiB`). */
export function formatMemoryMb(memoryMb: number): string | null {
    return formatBytes(memoryMb * 1_048_576)
}

// ─── Hardware rows ──────────────────────────────────────────────────────────

export const HARDWARE_ROWS = [
    { key: 'os', label: 'OS' },
    { key: 'kernel', label: 'Kernel' },
    { key: 'engineVersion', label: 'Container engine' },
    { key: 'architecture', label: 'Architecture' },
    { key: 'cpuModel', label: 'CPU model' },
    { key: 'cpuCount', label: 'CPU count' },
    { key: 'memoryBytes', label: 'Memory' },
    { key: 'diskTotalBytes', label: 'Disk' },
] as const

export interface HardwareRow {
    label: string
    value: string | null
    unknownReason: string | null
}

function textValue(field: HardwareText): string | null {
    if (field.value === null || field.value.trim() === '') return null
    return field.value
}

/** The hardware facts in display order; unknown facts keep their reason. */
export function hardwareRows(hardware: NodeHardwareView): HardwareRow[] {
    return HARDWARE_ROWS.map((row) => {
        switch (row.key) {
            case 'os':
                return {
                    label: row.label,
                    value: textValue(hardware.os),
                    unknownReason: hardware.os.unknownReason,
                }
            case 'kernel':
                return {
                    label: row.label,
                    value: textValue(hardware.kernel),
                    unknownReason: hardware.kernel.unknownReason,
                }
            case 'engineVersion':
                return {
                    label: row.label,
                    value: textValue(hardware.engineVersion),
                    unknownReason: hardware.engineVersion.unknownReason,
                }
            case 'architecture':
                return {
                    label: row.label,
                    value: textValue(hardware.architecture),
                    unknownReason: hardware.architecture.unknownReason,
                }
            case 'cpuModel':
                return {
                    label: row.label,
                    value: textValue(hardware.cpuModel),
                    unknownReason: hardware.cpuModel.unknownReason,
                }
            case 'cpuCount':
                return {
                    label: row.label,
                    value:
                        hardware.cpuCount.value === null
                            ? null
                            : `${String(hardware.cpuCount.value)} vCPU`,
                    unknownReason: hardware.cpuCount.unknownReason,
                }
            case 'memoryBytes':
                return {
                    label: row.label,
                    value: formatBytes(hardware.memoryBytes.value),
                    unknownReason: hardware.memoryBytes.unknownReason,
                }
            case 'diskTotalBytes':
                return {
                    label: row.label,
                    value: formatBytes(hardware.diskTotalBytes.value),
                    unknownReason: hardware.diskTotalBytes.unknownReason,
                }
        }
    })
}

/** The rows whose value is unknown, with the reason the engine/swarm gave. */
export function unknownFields(hardware: NodeHardwareView): HardwareRow[] {
    return hardwareRows(hardware).filter((row) => row.value === null)
}

// ─── Capacity arithmetic ────────────────────────────────────────────────────

export type CapacityArithmeticTone = 'ok' | 'over-committed' | 'does-not-fit'

export interface CapacityArithmetic {
    ceilingCpu: string
    reservedCpu: string
    remainingCpu: string
    ceilingMemory: string | null
    reservedMemory: string | null
    remainingMemory: string | null
    afterLargestCpu: string | null
    afterLargestMemory: string | null
    /** Null when there is no largest workload to try to place. */
    fits: boolean | null
    /** A negative remainder: reservations already exceed the ceiling. */
    overCommitted: boolean
    tone: CapacityArithmeticTone
}

/**
 * Display strings for a static forecast (allocatable minus enabled
 * reservations). Only called when the forecast is `ok`. `tone` names the one
 * thing to check first: an over-commit outranks a largest-workload misfit,
 * and both booleans are carried so the panel can show each on its own row.
 */
export function capacityArithmetic(
    forecast: NodeCapacityOk
): CapacityArithmetic {
    const overCommitted =
        forecast.remaining.cpuMillicores < 0 || forecast.remaining.memoryMb < 0
    const fits = forecast.afterLargest?.fits ?? null
    const tone: CapacityArithmeticTone = overCommitted
        ? 'over-committed'
        : fits === false
          ? 'does-not-fit'
          : 'ok'
    return {
        ceilingCpu: formatMillicores(forecast.ceiling.cpuMillicores),
        reservedCpu: formatMillicores(forecast.reserved.cpuMillicores),
        remainingCpu: formatMillicores(forecast.remaining.cpuMillicores),
        ceilingMemory: formatMemoryMb(forecast.ceiling.memoryMb),
        reservedMemory: formatMemoryMb(forecast.reserved.memoryMb),
        remainingMemory: formatMemoryMb(forecast.remaining.memoryMb),
        afterLargestCpu:
            forecast.afterLargest === null
                ? null
                : formatMillicores(forecast.afterLargest.cpuMillicores),
        afterLargestMemory:
            forecast.afterLargest === null
                ? null
                : formatMemoryMb(forecast.afterLargest.memoryMb),
        fits,
        overCommitted,
        tone,
    }
}

// ─── Placement explanation and labels ───────────────────────────────────────

/**
 * One line per label the largest workload's constraints matched on this node.
 * Empty when there is no largest workload (or the forecast was refused).
 */
export function placementExplanation(forecast: NodeCapacityView): string[] {
    if (forecast.status !== 'ok' || forecast.largest === null) return []
    return forecast.largest.matchedBy.map(
        (match) =>
            `\`${match.constraint}\` matched this node's \`${match.label}=${match.value}\`.`
    )
}

export interface LabelRow {
    key: string
    value: string
    usedByPlacement: boolean
}

/**
 * What may mark a label as used by placement: the whole forecast (preferred —
 * its `largest.matchedBy` labels are the used set), or that set directly.
 */
export type LabelPlacementSource =
    | NodeCapacityView
    | ReadonlySet<string>
    | readonly string[]
    | null
    | undefined

const NO_PLACEMENT_LABELS: ReadonlySet<string> = new Set()

function usedPlacementLabels(
    source: LabelPlacementSource
): ReadonlySet<string> {
    if (source === null || source === undefined) return NO_PLACEMENT_LABELS
    if ('status' in source) {
        if (source.status === 'ok' && source.largest !== null)
            return new Set(source.largest.matchedBy.map((match) => match.label))
        return NO_PLACEMENT_LABELS
    }
    return new Set(source)
}

/** The node's labels, sorted by key, with matched keys flagged. */
export function labelRows(
    labels: Readonly<Record<string, string>>,
    placement?: LabelPlacementSource
): LabelRow[] {
    const used = usedPlacementLabels(placement)
    return Object.entries(labels)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, value]) => ({
            key,
            value,
            usedByPlacement: used.has(key),
        }))
}
