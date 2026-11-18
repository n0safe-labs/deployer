/**
 * Control-plane arithmetic, shared by the quorum band and the lifecycle guard so
 * a dialog and the page cannot disagree about whether a change is allowed.
 */

/** Swarm (Raft) needs a majority of managers reachable to accept any change. */
export function quorumInfo(managers: number): {
    majority: number
    tolerated: number
} {
    if (managers <= 0) return { majority: 0, tolerated: 0 }
    const majority = Math.floor(managers / 2) + 1
    return { majority, tolerated: managers - majority }
}

export type ClusterWritability = 'writable' | 'at-risk' | 'read-only'

export interface ClusterHealth {
    managers: number
    /** Managers the inventory did not report as down. */
    reachable: number
    majority: number
    /** Managers that may still fail before the cluster stops accepting changes. */
    tolerated: number
    writable: boolean
    state: ClusterWritability
    /** One sentence for the band: reachability, majority and the next loss. */
    sentence: string
}

export function clusterHealth(
    nodes: readonly { swarmRole: string; state?: 'active' | 'down' }[]
): ClusterHealth {
    const managers = nodes.filter((node) => node.swarmRole === 'manager')
    const reachable = managers.filter((node) => node.state !== 'down').length
    const majority = quorumInfo(managers.length).majority
    const tolerated = Math.max(0, reachable - majority)
    const writable = reachable >= majority && managers.length > 0
    const state: ClusterWritability = !writable
        ? 'read-only'
        : tolerated === 0
          ? 'at-risk'
          : 'writable'
    const total = managers.length
    const sentence =
        total === 0
            ? 'No manager is registered, so the cluster cannot accept changes.'
            : `${String(reachable)} of ${String(total)} managers reachable · majority ${String(majority)} · ${
                  tolerated === 0
                      ? 'losing one more blocks changes'
                      : `${String(tolerated)} more may fail`
              }`
    return { managers: total, reachable, majority, tolerated, writable, state, sentence }
}
