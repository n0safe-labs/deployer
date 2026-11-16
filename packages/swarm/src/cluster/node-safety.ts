import { isQuorumIntact } from '../election/quorum-planner'
import { SwarmInvalid } from '../errors'

/**
 * The node fields the quorum check reads. Kept structural so the engine's own summary (and a spec's
 * plain fixture) both fit without importing dockerode here.
 */
export type QuorumNode = {
    readonly ID: string
    readonly Spec?: { readonly Role?: string } | undefined
    readonly ManagerStatus?:
        { readonly Leader?: boolean | null } | null | undefined
}

/** The operations that can remove a manager from the Raft quorum. */
export type QuorumOperation = 'drain' | 'pause' | 'demote' | 'remove'

const isManager = (node: QuorumNode): boolean =>
    node.ManagerStatus !== null && node.ManagerStatus !== undefined
        ? true
        : node.Spec?.Role === 'manager'

/**
 * Refuse a node operation that would take the control plane below quorum.
 *
 * Returns the typed failure rather than throwing: an Effect generator turns a synchronous throw into
 * a defect, which the boundary would report as a crash instead of a refused operation.
 */
export function checkNodeOperationQuorum(
    nodes: readonly QuorumNode[],
    nodeId: string,
    operation: QuorumOperation
): SwarmInvalid | null {
    const target = nodes.find((node) => node.ID === nodeId)
    if (target === undefined) {
        return new SwarmInvalid({
            reason: `Node '${nodeId}' is not a member of this cluster`,
        })
    }
    if (!isManager(target)) return null

    const managers = nodes.filter(isManager).length
    if (managers <= 1) {
        return new SwarmInvalid({
            reason: `Refusing to ${operation} the only manager: the cluster would lose its control plane`,
        })
    }
    // Draining keeps the node in the quorum; only role/removal changes can shrink it.
    if (operation === 'drain' || operation === 'pause') return null
    if (!isQuorumIntact(managers - 1, managers)) {
        const required = Math.floor(managers / 2) + 1
        return new SwarmInvalid({
            reason: `Refusing to ${operation} this node: ${String(managers)} managers need ${String(required)} to keep quorum, only ${String(managers - 1)} would remain`,
        })
    }
    return null
}
