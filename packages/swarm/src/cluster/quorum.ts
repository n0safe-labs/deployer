/**
 * Raft quorum arithmetic for authorising node operations (drain/demote/remove).
 *
 * Swarm has ONE leader — its Raft leader — and the engine reports it; nothing here elects anything.
 * The platform's earlier "master election" was a local-SQLite compare-and-set that let every node
 * elect itself and was deleted in CLUSTER-014.
 */

/**
 * Raft quorum intactness: reachable managers must be > half of the total
 * manager count (`reachableManagers >= floor(total / 2) + 1`).
 */
export function isQuorumIntact(
    reachableManagers: number,
    totalManagers: number
): boolean {
    const reachable = Math.max(0, Math.floor(reachableManagers))
    const total = Math.max(0, Math.floor(totalManagers))
    if (total === 0) return reachable >= 1
    return reachable >= Math.floor(total / 2) + 1
}
