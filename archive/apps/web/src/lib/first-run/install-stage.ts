/**
 * installStage — one derivation for every first-run surface (wave-4/25 §3).
 *
 * The stage is the furthest point an install has provably reached:
 *
 *   bare                no node has registered; nothing can be scheduled
 *   fleet-no-workload   nodes exist, no service does
 *   workload-no-run     a service exists, it has never been deployed
 *   live                a run exists
 *
 * A surface passes only the counts it already reads. An omitted count is
 * unknown, never zero: `null` means "this surface cannot decide", and the
 * caller keeps its own branch. That is what keeps a list page from claiming
 * "no node" without reading the fleet, or "no run" without reading runs.
 */
export type InstallStage =
    | 'bare'
    | 'fleet-no-workload'
    | 'workload-no-run'
    | 'live'

export interface InstallCounts {
    /** Nodes in the fleet. Omit on a surface that does not read the fleet. */
    nodes?: number
    projects?: number
    services?: number
    runs?: number
}

export function installStage(counts: InstallCounts): InstallStage | null {
    if (counts.nodes === 0) return 'bare'
    if (counts.projects === 0) return 'fleet-no-workload'
    if (counts.services === 0) return 'fleet-no-workload'
    if (counts.runs === 0) return 'workload-no-run'
    if (counts.runs !== undefined) return 'live'
    return null
}
