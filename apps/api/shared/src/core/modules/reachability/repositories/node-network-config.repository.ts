import { Context } from 'effect'

import type { Effect } from 'effect'
import type { StorageFailure } from '../../database/storage'

export type NodeNetworkConfigRow = {
    nodeId: string
    publicAddress: string | null
    addressKind: string | null
    updatedAt: Date
}

/** The single data-access layer for the global `node_network_config` table. */
export type NodeNetworkConfigRepositoryShape = {
    /** A node's network config row; `null` when never configured. */
    readonly findByNodeId: (
        nodeId: string
    ) => Effect.Effect<NodeNetworkConfigRow | null, StorageFailure>
    /** Every node's network config, oldest update first. */
    readonly list: () => Effect.Effect<NodeNetworkConfigRow[], StorageFailure>
    /** Insert or update on `nodeId` conflict. */
    readonly upsert: (input: {
        nodeId: string
        publicAddress: string | null
        addressKind: 'ip' | 'hostname' | null
    }) => Effect.Effect<void, StorageFailure>
    /** Drop a node's row (a node removed from the swarm no longer has a public address). */
    readonly deleteByNodeId: (
        nodeId: string
    ) => Effect.Effect<number, StorageFailure>
}

export class NodeNetworkConfigRepository extends Context.Service<
    NodeNetworkConfigRepository,
    NodeNetworkConfigRepositoryShape
>()('shared/NodeNetworkConfigRepository') {}
