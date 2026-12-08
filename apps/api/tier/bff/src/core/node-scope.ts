import { ORPCError } from '@orpc/client'

import {
    NODE_SCOPE_UNSUPPORTED_CODE,
    NODE_SCOPE_UNSUPPORTED_STATUS,
    type NodeScopeUnsupportedPayload,
} from '@deployer/fleet-contracts'

export type NodeScopeError = ORPCError<
    typeof NODE_SCOPE_UNSUPPORTED_CODE,
    NodeScopeUnsupportedPayload
>

const TARGET_UNKNOWN = 'unknown'

/**
 * The refusal for a destructive action aimed at a node this BFF cannot reach.
 *
 * The BFF acts on the node whose engine it is wired to; a caller-supplied id that differs
 * is not a routing preference, it is a request to act somewhere else. Both ids travel in
 * the message and in `data`, so the caller can see what it asked for and what this BFF has.
 */
export function nodeScopeError(
    requestedNodeId: string,
    targetNodeId: string | null,
    reason?: string
): NodeScopeError {
    // `status` is declared on the contract, not by `ORPCError`'s options in this
    // version. It stays in the options object (assigned first, so it is not an
    // excess property) because the thrown error mirrors the contract triple.
    const options = {
        status: NODE_SCOPE_UNSUPPORTED_STATUS,
        message: `Requested node ${requestedNodeId} is not the node this BFF is talking to (${targetNodeId ?? TARGET_UNKNOWN})`,
        data: {
            requestedNodeId,
            targetNodeId,
            reason:
                reason ??
                (targetNodeId === null
                    ? 'target-node-unknown'
                    : 'node-mismatch'),
        },
    }
    return new ORPCError(NODE_SCOPE_UNSUPPORTED_CODE, options)
}

/**
 * Null when the action may proceed, the typed 409 otherwise.
 *
 * A target of `null` means the BFF could not resolve its own node id; refusing is the only
 * safe answer, because proceeding would act on a node the caller did not name.
 */
export function assertNodeScope(
    requestedNodeId: string,
    targetNodeId: string | null
): NodeScopeError | null {
    if (targetNodeId !== null && requestedNodeId === targetNodeId) return null
    return nodeScopeError(requestedNodeId, targetNodeId)
}
