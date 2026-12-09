import { Context } from 'effect'

import type { NodeAgent } from '../../docker/domains/containers/mesh/docker-node-mesh'
import type { ClientContext, ClientLink } from '@orpc/client'


/**
 * The runtime's view of its local agent link.
 *
 * The holder (`NODE_AGENT`) is a plain Nest object that `joinRuntimeMesh` fills after the app
 * starts; an Effect service cannot read a Symbol token, so this tag is the seam. `current()`
 * reads the holder at call time — a link is never captured at boot.
 */
export type NodeAgentLinkShape = {
    readonly current: () => ClientLink<ClientContext> | undefined
    readonly nodeId: () => string | undefined
}

export class NodeAgentLink extends Context.Service<
    NodeAgentLink,
    NodeAgentLinkShape
>()('runtime/NodeAgentLink') {
    static readonly live = class NodeAgentLinkImpl implements NodeAgentLinkShape {
        constructor(private readonly holder: NodeAgent) {}

        current = (): ClientLink<ClientContext> | undefined => this.holder.link

        nodeId = (): string | undefined => this.holder.selfNodeId
    }
}
