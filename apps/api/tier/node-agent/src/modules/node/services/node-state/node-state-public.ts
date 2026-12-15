import type {
    MeshNodeConfig,
    MeshNodeStatePublic,
} from '@deployer/node-agent-contracts'

/**
 * The ONLY fields a non-admin consumer may learn about the node record. Kept as a frozen list so the projection and the
 * boot assertion over the service-door contract (`node.statePublic`) cannot drift.
 */
export const NODE_STATE_PUBLIC_FIELDS = Object.freeze([
    'agentId',
    'configured',
    'nodeId',
    'setupState',
    'strategy',
] as const)

export type NodeStatePublicInput = {
    readonly agentId: string
    readonly configured: boolean
    readonly config: MeshNodeConfig | null
}

/** Build the secret-free public projection explicitly, field by field. */
export function projectNodeStatePublic(
    state: NodeStatePublicInput
): MeshNodeStatePublic {
    return {
        agentId: state.agentId,
        configured: state.configured,
        nodeId: state.config?.nodeId ?? null,
        setupState: state.config?.setupState ?? null,
        strategy: state.config?.strategy ?? null,
    }
}
