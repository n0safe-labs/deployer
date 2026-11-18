/**
 * @deprecated Compatibility module for the node workspace's in-flight rewrite
 * (agent 06). The scheduling derivation lives in `./node-status`; this file only
 * keeps the old name compiling. `paused` is its own value now — it never folds
 * into `drained`.
 */
import { nodeScheduling } from './node-status'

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
    const scheduling = nodeScheduling(node)
    if (scheduling === 'schedulable') return 'active'
    if (scheduling === 'paused') return 'paused'
    if (scheduling === 'drained') return 'drained'
    return 'unknown'
}
