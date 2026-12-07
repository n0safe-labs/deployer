import { domainError } from '@n0safe-labs/effect-core'

import type { JoinTokenFault } from '@deployer/node-agent-contracts'

/** No live replica of the service is known to the directory. */
export class MeshNoReplica extends domainError('MeshNoReplica', 'not_found')<{
    readonly service: string
}>() {
    override publicMessage() {
        return `No replica of ${this.service} is available`
    }
}

/** Redirects kept bouncing: the hop limit was reached, or every replica had already been tried. */
export class MeshRedirectExhausted extends domainError(
    'MeshRedirectExhausted',
    'dependency_missing'
)<{
    readonly service: string
    readonly hops: number
}>() {
    override publicMessage() {
        return `${this.service} kept redirecting the call`
    }
}

/** The agent has no link to the node a call is pinned to. */
export class MeshNoNode extends domainError('MeshNoNode', 'not_found')<{
    readonly nodeId: string
}>() {
    override publicMessage() {
        return `Node ${this.nodeId} is not reachable from this agent`
    }
}

/** A join token could not be redeemed: it is not one of ours, it is spent, or it was issued for another node. */
export class MeshJoinRejected extends domainError(
    'MeshJoinRejected',
    'validation'
)<{
    readonly reason: JoinTokenFault
}>() {
    override publicMessage() {
        switch (this.reason) {
            case 'expired':
                return 'The join token has expired'
            case 'revoked':
                return 'The join token has been revoked'
            case 'used':
                return 'The join token has already been redeemed'
            case 'wrong-node':
                return 'The join token was issued for another node'
            case 'bad-signature':
                return 'The join token was not signed by this swarm'
            case 'wrong-swarm':
                return 'The join token is for another swarm'
            case 'unreachable':
                return 'The agent that issued the join token could not be reached'
            case 'blocked':
                return 'This node is blocked from the swarm until an operator unblocks it'
            case 'malformed':
                return 'The join token is not valid'
        }
    }
}

/**
 * No path to the node a call is pinned to: the direct link failed and no next hop answered. The target and the hops
 * tried are in the payload, so an operator can tell a dead node from a partition.
 */
export class MeshNoRoute extends domainError(
    'MeshNoRoute',
    'dependency_missing'
)<{
    readonly nodeId: string
    readonly hops: readonly string[]
}>() {
    override publicMessage() {
        return `No route to node ${this.nodeId} from this agent`
    }
}

/**
 * A procedure that only this node's own socket may call was reached on another door: the peer websocket, or the Nest
 * HTTP surface (which carries no door marker at all). Joining a swarm and writing a setting are the two.
 */
export class MeshLocalOnly extends domainError('MeshLocalOnly', 'forbidden')() {
    override publicMessage() {
        return "This action is only available on the node's own socket"
    }
}

/** A forwarded call came back to a node it had already been through. */
export class MeshRelayLoop extends domainError('MeshRelayLoop', 'validation')<{
    readonly nodeId: string
}>() {
    override publicMessage() {
        return `The relay looped back to ${this.nodeId}`
    }
}

/** A log stream pinned to another node could not be opened: the node's agent refused, or the link failed. */
export class MeshLogForwardFailed extends domainError(
    'MeshLogForwardFailed',
    'dependency_missing'
)<{
    readonly nodeId: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `The logs of node ${this.nodeId} could not be read: ${this.reason}`
    }
}

/** This node's roster authority does not let it perform the operation (IDEA-004). */
export class MeshNotAuthorized extends domainError(
    'MeshNotAuthorized',
    'forbidden'
)<{
    readonly action: string
    readonly subject: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `Not authorized to ${this.action} ${this.subject}: ${this.reason}`
    }
}

/** A catastrophic roster operation did not collect the agreement its policy requires (IDEA-004). */
export class MeshQuorumNotReached extends domainError(
    'MeshQuorumNotReached',
    'forbidden'
)<{
    readonly action: string
    readonly subject: string
    readonly required: number
    readonly approved: readonly string[]
}>() {
    override publicMessage() {
        return `Not enough members agreed to ${this.action} ${this.subject}`
    }
}
