import { Context, Effect } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'

import {
    ClusterNodeInventoryRepository,
    ClusterNodeRepository,
    NodeConfigRepository,
    type ClusterNodeInventoryRepositoryShape,
    type ClusterNodeRepositoryShape,
} from '@deployer/node-state'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import {
    SwarmBootPolicyService,
    SwarmCluster,
    SwarmElectionConfigService,
    SwarmFleet,
    SwarmHostHooksService,
    SwarmJoinConfigService,
    SwarmParticipation,
    SwarmParticipationDefaultsService,
    type SwarmClusterShape,
    type SwarmFleetShape,
    type SwarmParticipationShape,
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
 * The three swarm ports carry the shape WITH THE ENGINE DISCHARGED.
 *
 * The module provides them through `dischargeEngine`, so the tag must describe what it actually
 * holds: forwarding the raw shape would put `DockerEngine` back into the requirement of every caller,
 * which is the state the discharge exists to end.
 */
export class SwarmClusterPort extends Context.Service<
    SwarmClusterPort,
    EngineDischarged<SwarmClusterShape>
>()('fleet/SwarmClusterPort') {}
export class SwarmFleetPort extends Context.Service<
    SwarmFleetPort,
    EngineDischarged<SwarmFleetShape>
>()('fleet/SwarmFleetPort') {}
export class SwarmParticipationPort extends Context.Service<
    SwarmParticipationPort,
    EngineDischarged<SwarmParticipationShape>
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

/**
 * What a swarm method may yield that the PORT itself already stands for.
 *
 * `Exclude` of the engine alone is not enough: the swarm shapes also yield `SwarmCluster`, the
 * defaults and the node repositories. A port cannot forward those either — the port IS the boundary
 * at which they stop. Removing the whole delegated set is what makes a port a single tag again.
 */
export type DelegatedSwarmServices =
    | DockerEngine
    | SwarmCluster
    | SwarmParticipation
    | SwarmFleet
    | ClusterNodeRepository
    | NodeConfigRepository
    | ClusterNodeInventoryRepository
    | SwarmParticipationDefaultsService
    | SwarmJoinConfigService
    | SwarmElectionConfigService
    | SwarmBootPolicyService
    | SwarmHostHooksService

/** A shape with every delegated service discharged from its methods' requirements. */
export type EngineDischarged<S> = {
    readonly [K in keyof S]: S[K] extends (
        ...args: infer A
    ) => Effect.Effect<infer X, infer E, infer R>
        ? (
              ...args: A
          ) => Effect.Effect<X, E, Exclude<R, DelegatedSwarmServices>>
        : S[K]
}

/** One Effect, with the engine supplied as a VALUE. */
export const provideEngine =
    (engine: DockerEngineShape) =>
    <A, E, R>(
        effect: Effect.Effect<A, E, R | DockerEngine>
    ): Effect.Effect<A, E, Exclude<R, DockerEngine>> =>
        Effect.provideService(effect, DockerEngine, engine)

/**
 * A swarm shape with the engine bound to the instance.
 *
 * WHY A VALUE AND NOT `Effect.flatMap(DockerEngine, …)`
 * The swarm services YIELD `DockerEngine` per call, so a port that forwards one forwards that
 * requirement to whoever calls it. Yielding the engine inside the wrapper only moves the requirement
 * up a frame — the caller still needs it. Binding the instance the module ALREADY injected discharges
 * it for real, which is what lets a port stay a single tag.
 *
 * `this` is preserved on every call: a `live` class keeps private helpers on its prototype.
 */
export function dischargeEngine<S extends object>(
    shape: S,
    engine: DockerEngineShape
): EngineDischarged<S> {
    const provide = provideEngine(engine)
    return new Proxy(shape, {
        get(target, key) {
            const value: unknown = Reflect.get(target, key)
            if (typeof value !== 'function') return value
            return (...args: unknown[]) =>
                provide(
                    (
                        value as (
                            ...a: unknown[]
                        ) => Effect.Effect<unknown, unknown, unknown>
                    ).apply(target, args)
                )
        },
    }) as EngineDischarged<S>
}
