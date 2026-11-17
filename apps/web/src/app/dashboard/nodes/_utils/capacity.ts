/**
 * Capacity arithmetic shared by the nodes list and the node capacity tab.
 *
 * The forecast is deliberately STATIC: `ceiling − reserved − largest service
 * footprint`. There is no per-node metrics history to divide by (`metrics` on a
 * server summary is one snapshot), so nothing here extrapolates or projects.
 */

export interface CapacityCeiling {
    cpuMillicores: number | null
    memoryMb: number | null
}

export interface CapacityAmount {
    cpuMillicores: number
    memoryMb: number
}

export interface CapacityForecast {
    ceiling: CapacityCeiling
    reserved: CapacityAmount
    /** Largest single allocation on the node; null when nothing is allocated. */
    largest: CapacityAmount | null
    /** `ceiling − reserved − largest`; null when that dimension has no ceiling. */
    headroom: CapacityCeiling
}

export function formatCpu(millicores: number | null | undefined): string {
    if (millicores == null) return '—'
    return `${(millicores / 1000).toFixed(1)} vCPU`
}

export function formatMemory(mb: number | null | undefined): string {
    if (mb == null) return '—'
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${String(mb)} MB`
}

export function capacityForecast(input: {
    ceiling: CapacityCeiling
    reserved: CapacityAmount
    /** One entry per allocation on the node, as the fleet reports it. */
    footprints: readonly CapacityAmount[]
}): CapacityForecast {
    const largest =
        input.footprints.length === 0
            ? null
            : input.footprints.reduce<CapacityAmount>(
                  (max, item) => ({
                      cpuMillicores: Math.max(
                          max.cpuMillicores,
                          item.cpuMillicores
                      ),
                      memoryMb: Math.max(max.memoryMb, item.memoryMb),
                  }),
                  { cpuMillicores: 0, memoryMb: 0 }
              )

    return {
        ceiling: input.ceiling,
        reserved: input.reserved,
        largest,
        headroom: {
            cpuMillicores:
                input.ceiling.cpuMillicores === null
                    ? null
                    : input.ceiling.cpuMillicores -
                      input.reserved.cpuMillicores -
                      (largest?.cpuMillicores ?? 0),
            memoryMb:
                input.ceiling.memoryMb === null
                    ? null
                    : input.ceiling.memoryMb -
                      input.reserved.memoryMb -
                      (largest?.memoryMb ?? 0),
        },
    }
}
