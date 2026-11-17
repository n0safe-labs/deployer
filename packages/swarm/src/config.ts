import { Context, type Effect } from 'effect'

export type SwarmJoinConfig = {
    /** The most managers the cluster aims to hold quorum with. */
    readonly quorumMax: number
}

/** The quorum cap every app starts from; the fleet grant carries it. */
export const DEFAULT_SWARM_QUORUM_MAX = 3

/**
 * First-run participation defaults, supplied as DATA by the app. The persisted
 * `node_config.swarmConfig` always wins; these are consulted only before the wizard has recorded a
 * decision. They arrive as a value because which variables carry them is an app convention.
 */
export type SwarmParticipationDefaults = {
    readonly mode?: 'create' | 'join'
    readonly policy?: 'auto' | 'manager' | 'worker'
    readonly advertiseAddr?: string | null
    readonly joinToken?: string | null
    readonly joinAddrs?: readonly string[]
    /** This node's mesh address, resolved when needed. A failure counts as "no address yet". */
    readonly meshAddress?: Effect.Effect<string | null, unknown>
    /** False when the deployment owns every platform service and no swarm is wanted. */
    readonly swarmManaged?: boolean
}

export class SwarmJoinConfigService extends Context.Service<
    SwarmJoinConfigService,
    SwarmJoinConfig
>()('swarm/JoinConfig') {}
export class SwarmParticipationDefaultsService extends Context.Service<
    SwarmParticipationDefaultsService,
    SwarmParticipationDefaults
>()('swarm/ParticipationDefaults') {}

/**
 * Whether THIS app converges the engine at boot.
 *
 * A service rather than a constructor argument because it is an app-level decision, not a per-instance
 * one: the API must re-converge on restart so its supervisors have a swarm to schedule onto, while
 * setup FOUNDS the cluster inside an operator-driven flow. As a tag, a module supplies it the same way
 * it supplies every other environment-derived value, and the services that act on it stay stateless.
 */
export class SwarmBootPolicyService extends Context.Service<
    SwarmBootPolicyService,
    { readonly convergeOnBoot: boolean }
>()('swarm/BootPolicy') {}

