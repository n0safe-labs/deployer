/**
 * @deployer/swarm — Docker Swarm cluster management as Effect.
 *
 * The cluster snapshot and bootstrap, the fleet view, node placement, this node's participation
 * (create, join, policy) and the join grant a fleet gives a joining node. They run on
 * `@deployer/docker`'s engine and `@deployer/node-state`; A Nest app provides each tag from `SwarmLayer`.
 */
export {
    SwarmConflict,
    SwarmInvalid,
    SwarmTimeout,
    SwarmUnavailable,
} from './errors'

export {
    DEFAULT_SWARM_QUORUM_MAX,
    SwarmBootPolicyService,
    SwarmJoinConfigService,
    SwarmParticipationDefaultsService,
} from './config'
export type { SwarmJoinConfig, SwarmParticipationDefaults } from './config'
export type { SwarmBootstrapPorts } from './bootstrap/swarm-bootstrap'
export type { SwarmJoinGrantPorts } from './join/swarm-join-grant'
export type { SwarmParticipationPorts } from './participation/swarm-participation'

export { SwarmLayer } from './swarm.layer/swarm.layer'

export { SwarmCluster } from './cluster/swarm-cluster'
export type { SwarmClusterShape } from './cluster/swarm-cluster'
export { checkNodeOperationQuorum } from './cluster/node-safety'
export type { QuorumNode, QuorumOperation } from './cluster/node-safety'
export { SwarmFleet } from './fleet/swarm-fleet'
export type { SwarmFleetShape } from './fleet/swarm-fleet'
export { SwarmBootstrap } from './bootstrap/swarm-bootstrap'
export type { SwarmBootstrapShape } from './bootstrap/swarm-bootstrap'
export { SwarmParticipation } from './participation/swarm-participation'
export type {
    ParticipationError,
    SwarmParticipationShape,
} from './participation/swarm-participation'
export { POLICY_DOCUMENTS } from './participation/policy-documents'
export {
    decideRole,
    DEFAULT_QUORUM_TARGET,
    quorumTarget,
} from './join/join-decision'
export { SwarmJoinGrant } from './join/swarm-join-grant'
export type { SwarmJoinGrantShape } from './join/swarm-join-grant'

export {
    parsePlacementPolicyLabel,
    planCrossRegionFailover,
    planRegionPlacement,
    toSwarmPlacement,
} from './placement/node-placement'
export type {
    CrossRegionFailoverCode,
    CrossRegionFailoverDecision,
    CrossRegionFailoverInput,
    PlacementPolicy,
    PlacementPolicyInput,
    RegionPlacementPlan,
    SwarmPlacementPlan,
} from './placement/node-placement'

export { SwarmLifecycle, SwarmLifecycleLive } from './bootstrap/swarm-lifecycle'
export type { SwarmLifecycleShape } from './bootstrap/swarm-lifecycle'
export { isQuorumIntact } from './cluster/quorum'
