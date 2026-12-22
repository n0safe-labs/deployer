import { domainError } from '@n0safe-labs/effect-core'

import { CLUSTER_SETUP_MANUAL_PATH } from '@deployer/fleet-contracts/modules/cluster-setup/schemas'

export { CLUSTER_SETUP_MANUAL_PATH }

/**
 * A setup-v2 operation was refused for a named reason (missing spec, role cap
 * exceeded, invalid/used/revoked/expired join capability, ...). The refusal
 * carries the dependency/manual path so an operator is never left without the
 * next step; no raw join code or private key is ever part of the message/data.
 */
export class ClusterSetupRefusedError extends domainError(
    'ClusterSetupRefusedError',
    'conflict'
)<{
    readonly code: string
    readonly reason: string
    readonly dependency?: string
    readonly manualPath?: string
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason} Manual path: ${this.manualPath ?? CLUSTER_SETUP_MANUAL_PATH}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            dependency: this.dependency ?? 'cluster-spec',
            manualPath: this.manualPath ?? CLUSTER_SETUP_MANUAL_PATH,
        }
    }
}

/** The request collides with the persisted spec revision head or capability state. */
export class ClusterSetupConflictError extends domainError(
    'ClusterSetupConflictError',
    'conflict'
)<{
    readonly code: string
    readonly reason: string
    readonly currentRevision?: number | null
}>() {
    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            reason: this.reason,
            currentRevision: this.currentRevision ?? null,
        }
    }
}

/** A required setup-v2 dependency (e.g. the signing key) is unavailable. */
export class ClusterSetupDependencyError extends domainError(
    'ClusterSetupDependencyError',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath?: string
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath ?? CLUSTER_SETUP_MANUAL_PATH}]`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            dependency: this.dependency,
            manualPath: this.manualPath ?? CLUSTER_SETUP_MANUAL_PATH,
        }
    }
}

/** The input breaks a setup-v2 rule (e.g. an out-of-bounds TTL). */
export class ClusterSetupValidationError extends domainError(
    'ClusterSetupValidationError',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}
