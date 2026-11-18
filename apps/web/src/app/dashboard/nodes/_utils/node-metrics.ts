/**
 * The one real measurement the platform holds for a node: a single engine
 * snapshot, not a history. Every capacity surface reads it from here so a
 * missing sample is "no samples", never 0 %.
 */
export interface NodeMetrics {
    cpuUsage: number
    memoryUsage: number
    activeStreams: number
    queueDepth: number
    reportedAt: string
}

/** `null` when the node has not reported, or reported without a timestamp. */
export function reportedMetrics(
    metrics: NodeMetrics | null | undefined
): NodeMetrics | null {
    if (metrics === null || metrics === undefined) return null
    return metrics.reportedAt === '' ? null : metrics
}
