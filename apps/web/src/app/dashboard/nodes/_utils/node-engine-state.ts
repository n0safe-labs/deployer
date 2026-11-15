/**
 * The Docker engine's own state for a node, distinct from the registry row and
 * from mesh presence. Only the Swarm inventory reports it (`state` + `drain`
 * availability), so an unjoined node honestly reads "unknown".
 *
 * Precedence: down > drained > active. `unknown` only when there is no data.
 */
export type NodeEngineState = 'active' | 'drained' | 'down' | 'unknown'

export interface EngineNodeFacts {
    state?: 'active' | 'down'
    availability?: 'active' | 'pause' | 'drain'
}

export function nodeEngineState(
    node: EngineNodeFacts | null | undefined
): NodeEngineState {
    if (node == null) return 'unknown'
    if (node.state === 'down') return 'down'
    // `pause` also stops scheduling new tasks; the UI has no separate "paused" state.
    if (node.availability === 'drain' || node.availability === 'pause')
        return 'drained'
    if (node.state === undefined && node.availability === undefined)
        return 'unknown'
    return 'active'
}
