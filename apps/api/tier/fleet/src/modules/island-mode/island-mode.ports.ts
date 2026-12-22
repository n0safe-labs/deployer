import { Context, Effect } from 'effect'

import type {
    IslandLastGoodIngressDocument,
    IslandLastGoodIngressStatus,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'
import type {
    IslandModeTransitionInsert,
    IslandModeTransitionRow,
} from '@deployer/schema/global/fleet/island-mode'

import type { IslandPeerLastSeen } from './island-mode.rules'
import type { FleetDatabasePort } from '../fleet/repositories/fleet.repository'

/** Roster peers and their last-seen times, with an optional explicit quorum. */
export type IslandRosterSnapshot = {
    readonly peerIds: readonly string[]
    readonly peerLastSeen: IslandPeerLastSeen
    readonly quorumRequired: number | null
}

export type IslandRosterPortShape = {
    readonly roster: () => Effect.Effect<IslandRosterSnapshot, unknown>
}

export class IslandRosterPort extends Context.Service<
    IslandRosterPort,
    IslandRosterPortShape
>()('fleet/IslandRosterPort') {}

export type IslandReachabilityPortShape = {
    readonly reachablePeerIds: () => Effect.Effect<readonly string[], unknown>
}

export class IslandReachabilityPort extends Context.Service<
    IslandReachabilityPort,
    IslandReachabilityPortShape
>()('fleet/IslandReachabilityPort') {}

export type IslandTransitionRepositoryShape = {
    readonly record: (
        values: IslandModeTransitionInsert
    ) => Effect.Effect<
        IslandModeTransitionRow,
        unknown,
        FleetDatabasePort
    >
    readonly latestForNode: (
        organizationId: string,
        nodeId: string
    ) => Effect.Effect<
        IslandModeTransitionRow | null,
        unknown,
        FleetDatabasePort
    >
    readonly listRecent: (
        organizationId: string,
        nodeId: string,
        limit: number
    ) => Effect.Effect<
        readonly IslandModeTransitionRow[],
        unknown,
        FleetDatabasePort
    >
}

export class IslandTransitionRepository extends Context.Service<
    IslandTransitionRepository,
    IslandTransitionRepositoryShape
>()('fleet/IslandTransitionRepository') {}

export type IslandLastGoodIngressReadResult = {
    readonly status: IslandLastGoodIngressStatus
    readonly document: IslandLastGoodIngressDocument | null
}

export type IslandLastGoodIngressPortShape = {
    readonly read: (
        lane: string
    ) => Effect.Effect<IslandLastGoodIngressReadResult, unknown>
    readonly write: (
        document: IslandLastGoodIngressDocument
    ) => Effect.Effect<void, unknown>
    readonly status: (
        lane: string
    ) => Effect.Effect<IslandLastGoodIngressStatus, unknown>
}

export class IslandLastGoodIngressPort extends Context.Service<
    IslandLastGoodIngressPort,
    IslandLastGoodIngressPortShape
>()('fleet/IslandLastGoodIngressPort') {}

export type IslandClockPortShape = {
    readonly now: () => Effect.Effect<Date>
}

export class IslandClockPort extends Context.Service<
    IslandClockPort,
    IslandClockPortShape
>()('fleet/IslandClockPort') {}
