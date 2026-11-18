import { Context, type Effect } from 'effect'

import type { ClusterNodeInventoryRepositoryShape } from '@deployer/node-state'
import type {
    SwarmClusterShape,
    SwarmFleetShape,
    SwarmParticipationShape,
} from '@deployer/swarm'

/**
 * What the cluster module depends on, as Effect ports.
 *
 * The swarm services and node repositories are Promise-based (or synchronous) Nest providers owned
 * by other packages; each tag is registered in the module with `useExisting`, so a Layer asks for the
 * port without importing Nest. `ClusterEvents` is the RxJS stream hub that feeds the `stream*`
 * procedures: it owns Docker-event subscriptions and lifecycle hooks, so it stays a Nest provider
 * and the controller reaches it through this port.
 */
/**
 * The three swarm ports carry the package's OWN shape, unchanged.
 *
 * Each member declares `DockerEngine` in `R` — the swarm services resolve the engine per call — so a
 * consumer's Effect inherits it. That is the honest contract: `DockerEngine` is a real dependency of
 * the operation, and `CoreDockerModule` supplies it in every module's context. Hiding it here (a
 * discharge proxy, a `useFactory` that binds the engine) is what forced a helper whose only job was
 * to re-state a requirement the runtime already satisfies.
 */
export class SwarmClusterPort extends Context.Service<
    SwarmClusterPort,
    SwarmClusterShape
>()('fleet/SwarmClusterPort') {}
export class SwarmFleetPort extends Context.Service<
    SwarmFleetPort,
    SwarmFleetShape
>()('fleet/SwarmFleetPort') {}
export class SwarmParticipationPort extends Context.Service<
    SwarmParticipationPort,
    SwarmParticipationShape
>()('fleet/SwarmParticipationPort') {}
export class NodeInventoryPort extends Context.Service<
    NodeInventoryPort,
    ClusterNodeInventoryRepositoryShape
>()('fleet/NodeInventoryPort') {}
/**
 * Mesh membership revocation, for the remove-node saga (CLUSTER-018).
 *
 * The ingress service owns the page's state; the saga only asks it to drop the removed node from this
 * node's mesh agent. `Pick` keeps the cluster module from reaching the rest of that service.
 */
export class MeshMemberRevokePort extends Context.Service<
    MeshMemberRevokePort,
    {
        readonly revokeMeshMember: (
            memberId: string,
            reason: string
        ) => Effect.Effect<unknown, unknown>
    }
>()('fleet/MeshMemberRevokePort') {}

/** The node's public-address row, deleted once the node is gone. */
export class NodeNetworkConfigPort extends Context.Service<
    NodeNetworkConfigPort,
    {
        readonly deleteByNodeId: (
            nodeId: string
        ) => Effect.Effect<number, unknown>
    }
>()('fleet/NodeNetworkConfigPort') {}

/**
 * NET-062: re-converge the lane DNS after the removed node's public address is gone, so the `direct` edge's A record set
 * no longer contains it. The ingress service owns the lanes and the provider, so the saga only asks it to reconcile.
 */
export class IngressDnsPort extends Context.Service<
    IngressDnsPort,
    {
        readonly reconcileDns: () => Effect.Effect<
            readonly {
                readonly name: string
                readonly status: 'synced' | 'manual' | 'error'
                readonly detail: string | null
            }[],
            never
        >
    }
>()('fleet/IngressDnsPort') {}

/** The event bus, so a removal is announced (and audited downstream) instead of silent. */
export class NodeEventPort extends Context.Service<
    NodeEventPort,
    {
        readonly enqueue: (input: {
            readonly topic: string
            readonly payload: Record<string, unknown>
        }) => Effect.Effect<void, unknown>
    }
>()('fleet/NodeEventPort') {}
