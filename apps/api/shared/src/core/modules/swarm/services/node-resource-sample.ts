import type { ClusterNodeResourceSample } from '@deployer/nest-schema/global/fleet/cluster'

/** The denominators `docker info` reports for this engine. */
export type EngineResourceTotals = {
    readonly cpuCount: number | null
    /** Bytes. */
    readonly memoryBytes: number | null
}

/** What the engine's running containers are using right now. */
export type ContainerResourceUse = {
    /** Σ of the engine's per-container CPU percentages (100 = one core's share of the host). */
    readonly cpuPercent: number
    /** Σ of the engine's per-container memory samples, in bytes. Includes page cache — it is the engine's figure, not an estimate. */
    readonly memoryBytes: number
    readonly containers: number
}

const clamp01 = (value: number): number =>
    Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0

/**
 * One honest sample, or `null` when the engine did not report the totals the
 * fractions need — a node with no denominator has no usage percentage, and
 * printing `0 %` for it would be an invented measurement.
 */
export function buildNodeResourceSample(
    totals: EngineResourceTotals,
    use: ContainerResourceUse
): ClusterNodeResourceSample | null {
    const { cpuCount, memoryBytes } = totals
    if (
        cpuCount === null ||
        memoryBytes === null ||
        !Number.isFinite(cpuCount) ||
        !Number.isFinite(memoryBytes) ||
        cpuCount <= 0 ||
        memoryBytes <= 0
    ) {
        return null
    }

    return {
        cpuUsage: clamp01(use.cpuPercent / 100),
        memoryUsage: clamp01(use.memoryBytes / memoryBytes),
        cpuMillicores: Math.round(cpuCount * 1_000),
        memoryTotalMb: Math.round(memoryBytes / 1_048_576),
        memoryUsedMb: Math.round(use.memoryBytes / 1_048_576),
        runningContainers: Math.max(0, Math.round(use.containers)),
    }
}
