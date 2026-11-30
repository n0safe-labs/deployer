/**
 * @deprecated Compatibility module for the node workspace's in-flight rewrite
 * (agent 06). The derivation lives in `./node-status`; this file only keeps the
 * old names compiling and must be deleted once `[nodeId]` imports `node-status`
 * directly. There is no second implementation here.
 */
import {
    liveNodeIds as liveIdsOf,
    nodeScheduling,
    nodeStatus,
    NODE_ONLINE_WINDOW_MS,
    NODE_STALE_WINDOW_MS,
    type NodePresence,
} from './node-status'

export type { NodePresence }
export const ONLINE_WINDOW_MS = NODE_ONLINE_WINDOW_MS
export const STALE_WINDOW_MS = NODE_STALE_WINDOW_MS

export interface PresenceNode {
    nodeId: string
    status?: string
    lastSeenAt?: string | null
}

export const liveNodeIds = liveIdsOf

export function nodePresence(
    node: PresenceNode,
    now: number,
    liveIds: ReadonlySet<string>,
    localNodeId?: string | null
): NodePresence {
    return nodeStatus({
        registry: node,
        now,
        liveIds,
        localNodeId,
    }).presence
}

export function isPresent(presence: NodePresence): boolean {
    return presence === 'this-node' || presence === 'online'
}

export { nodeScheduling }
