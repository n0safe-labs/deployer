/**
 * The Docker engine's own state for a node, distinct from the registry row and
 * from mesh presence. Only the Swarm inventory reports it (`state` + `drain`
 * availability), so an unjoined node honestly reads "unknown".
 *
 * Precedence: down > drained > paused > active. `unknown` only when there is no
 * data.
 */
export type NodeEngineState =
    | 'active'
    | 'drained'
    | 'paused'
    | 'down'
    | 'unknown'

export interface EngineNodeFacts {
    state?: 'active' | 'down'
    availability?: 'active' | 'pause' | 'drain'
}

export function nodeEngineState(
    node: EngineNodeFacts | null | undefined
): NodeEngineState {
    if (node == null) return 'unknown'
    if (node.state === 'down') return 'down'
    // A paused node keeps its existing tasks and only stops NEW scheduling; a
    // drained one moves them. Collapsing both into "drained" stated a behaviour
    // the engine did not report.
    if (node.availability === 'drain') return 'drained'
    if (node.availability === 'pause') return 'paused'
    if (node.state === undefined && node.availability === undefined)
        return 'unknown'
    return 'active'
}
