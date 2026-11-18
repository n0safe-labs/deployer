/**
 * The one real measurement the platform holds for a node: a single engine
 * snapshot, not a history. Every capacity surface reads it from here so a
 * missing sample is "no samples", never 0 %.
 *
 * `cpuUsage`/`memoryUsage` are shares of the NODE's total (0…1), taken against
 * the totals recorded beside them — not a share of the node's ceiling.
 */
export interface NodeMetrics {
    cpuUsage: number
    memoryUsage: number
    /** The CPU total the fraction was taken against; null when the engine reported none. */
    cpuMillicores: number | null
    memoryTotalMb: number | null
    memoryUsedMb: number | null
    /** Running containers at sample time — the denominator behind the fractions. */
    runningContainers: number
    reportedAt: string
}

/** `null` when the node has not reported, or reported without a timestamp. */
export function reportedMetrics(
    metrics: NodeMetrics | null | undefined
): NodeMetrics | null {
    if (metrics === null || metrics === undefined) return null
    return metrics.reportedAt === '' ? null : metrics
}
