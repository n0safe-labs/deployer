import { Context } from 'effect'

import {
    ClusterNodeInventoryRepository,
    type ClusterNodeInventoryRepositoryShape,
    type ClusterNodeRepositoryShape,
} from '@deployer/node-state'
import type { EnvService } from '@deployer/shared/config/env/env.module'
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
export class ClusterNodeRepoPort extends Context.Service<
    ClusterNodeRepoPort,
    ClusterNodeRepositoryShape
>()('fleet/ClusterNodeRepoPort') {}
export class NodeInventoryPort extends Context.Service<
    NodeInventoryPort,
    ClusterNodeInventoryRepositoryShape
>()('fleet/NodeInventoryPort') {}
export class ClusterEnvPort extends Context.Service<
    ClusterEnvPort,
    EnvService
>()('fleet/ClusterEnvPort') {}
