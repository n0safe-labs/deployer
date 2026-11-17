import { Context, Effect, Layer } from 'effect'

import { SwarmBootstrap, type SwarmBootstrapPorts } from './swarm-bootstrap'

/**
 * What a HOST'S lifecycle runner drives: converge the cluster at boot, once.
 *
 * The platform has no elected master of its own. Docker Swarm's Raft leader is the only leader, and
 * the cluster view reads it from the engine (`ClusterSnapshot.master`). An earlier per-node election
 * claimed leadership in local SQLite — a compare-and-set on each node's OWN row, so every node could
 * elect itself — and CLUSTER-014 deleted it instead of dressing it up as distributed.
 *
 * Kept structural (no Nest import) so the package stays framework-free and a script can drive the
 * same step.
 */
export type SwarmLifecycleShape = {
    readonly onModuleInit: () => Effect.Effect<
        void,
        unknown,
        SwarmBootstrapPorts
    >
}

export class SwarmLifecycle extends Context.Service<
    SwarmLifecycle,
    SwarmLifecycleShape
>()('swarm/Lifecycle') {}

/** The boot convergence, driven by the host's lifecycle runner (`serviceLifecycle(SwarmLifecycle)`). */
export const SwarmLifecycleLive: Layer.Layer<
    SwarmLifecycle,
    never,
    SwarmBootstrap
> = Layer.effect(
    SwarmLifecycle,
    Effect.map(SwarmBootstrap, (bootstrap) => ({
        onModuleInit: () => bootstrap.onBoot,
    }))
)
