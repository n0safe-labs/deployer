import { Layer } from 'effect'

import { defineEffectLayer } from '@n0safe-labs/effect-core'

import { LocalDatabase } from './database/local-database'
import { ClusterNodeInventoryRepository } from './nodes/cluster-node-inventory.repository'
import { ClusterNodeRepository } from './nodes/cluster-node.repository'
import { NodeConfigRepository } from './nodes/node-config.repository'

/** The repositories as `NodeStateLayer` builds them. */
const AllRepositoriesLive = Layer.mergeAll(
    NodeConfigRepository.layer,
    ClusterNodeRepository.layer,
    ClusterNodeInventoryRepository.layer
)

/**
 * Every node-state repository a host can register as one value.
 *
 * For a host that reads the rows as they are (the setup app writes `node_config`; nothing decorates
 * it there). Two repositories need nothing but `LocalDatabase`, so `requires` is exactly that.
 */
export const NodeStateLayer = defineEffectLayer({
    name: 'NodeState',
    layer: AllRepositoriesLive,
    provides: [
        NodeConfigRepository,
        ClusterNodeRepository,
        ClusterNodeInventoryRepository,
    ],
    requires: [LocalDatabase],
})

/** The cluster repositories alone: the API decorates `NodeConfigRepository` with its agent's record. */
const ClusterRepositoriesLive = Layer.mergeAll(
    ClusterNodeRepository.layer,
    ClusterNodeInventoryRepository.layer
)

/**
 * The two cluster repositories, for a host whose `NodeConfigRepository` is app-decorated.
 *
 * ── WHY A SECOND DEFINITION ─────────────────────────────────────────────────
 * The API wraps the config repository in `new NodeConfigRepository.live(db, records)` (the node agent owns
 * that record), an app decision. Registering the full `NodeStateLayer` there would build a second
 * provider for the same token; this one provides exactly what the app does not override.
 */
export const NodeStateClusterLayer = defineEffectLayer({
    name: 'NodeStateCluster',
    layer: ClusterRepositoriesLive,
    provides: [ClusterNodeRepository, ClusterNodeInventoryRepository],
    requires: [LocalDatabase],
})
