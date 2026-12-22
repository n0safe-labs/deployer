import { domainError } from '@n0safe-labs/effect-core'

import type {
    IslandState,
    IslandSwarmMutation,
} from '@deployer/fleet-contracts/modules/island-mode/schemas'

/**
 * A Swarm mutation was refused because the node is islanded, degraded on a
 * quorum-sensitive operation, or its island state is unknown. The refusal
 * carries the missing dependency and the manual operator path.
 */
export class IslandModeRefusal extends domainError(
    'IslandModeRefusal',
    'dependency_missing'
)<{
    readonly code: 'ISLAND_MODE_REFUSED'
    readonly mutation: IslandSwarmMutation
    readonly state: IslandState
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `${this.reason} Manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            mutation: this.mutation,
            state: this.state,
            dependency: this.dependency,
            reason: this.reason,
            manualPath: this.manualPath,
        }
    }
}

/** The island state could not be computed from the roster/reachability ports. */
export class IslandStatusUnavailable extends domainError(
    'IslandStatusUnavailable',
    'dependency_missing'
)<{
    readonly reason: string
    readonly dependency: string
}>() {
    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'island_status_unavailable',
            dependency: this.dependency,
            reason: this.reason,
        }
    }
}

/** The last-good ingress document is missing, corrupt or invalid; never served as fresh. */
export class IslandLastGoodIngressUnavailable extends domainError(
    'IslandLastGoodIngressUnavailable',
    'dependency_missing'
)<{
    readonly lane: string
    readonly detailKind: 'missing' | 'corrupt' | 'invalid' | 'unavailable'
    readonly reason: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `${this.reason} Manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'island_last_good_ingress_unavailable',
            lane: this.lane,
            detailKind: this.detailKind,
            reason: this.reason,
            manualPath: this.manualPath,
        }
    }
}

/** A detected island state transition could not be persisted to the ledger. */
export class IslandTransitionPersistFailed extends domainError(
    'IslandTransitionPersistFailed',
    'dependency_missing'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'island_transition_persist_failed',
            reason: this.reason,
        }
    }
}
