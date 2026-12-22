import { domainError } from '@n0safe-labs/effect-core'

/**
 * Canary-upgrade failures, split by the transport kind each one maps to.
 *
 * The service reports a stable `code` alongside the sentence so the CLI can map
 * an exit code without matching on prose; `publicData` carries the code (and,
 * for dependency refusals, the missing dependency + manual path).
 */
export const CANARY_FAILURE_CODES = {
    DEPENDENCY_MISSING: 'dependency_missing',
    INVALID_INPUT: 'CANARY_INVALID_INPUT',
    PREVIOUS_RELEASE_REQUIRED: 'PREVIOUS_RELEASE_REQUIRED',
    INVALID_TARGET_WINDOW: 'INVALID_TARGET_WINDOW',
    INVALID_ROLLBACK_WINDOW: 'INVALID_ROLLBACK_WINDOW',
    SIGNING_KEY_FAILED: 'CANARY_SIGNING_KEY_FAILED',
    PERSISTENCE_FAILED: 'CANARY_PERSISTENCE_FAILED',
    TARGET_PUBLISH_FAILED: 'CANARY_TARGET_PUBLISH_FAILED',
    RELEASE_TARGET_EXPIRED: 'RELEASE_TARGET_EXPIRED',
    RELEASE_TARGET_SIGNATURE_INVALID: 'RELEASE_TARGET_SIGNATURE_INVALID',
    ROLLBACK_AUTH_EXPIRED: 'ROLLBACK_AUTH_EXPIRED',
    ROLLBACK_AUTH_INVALID: 'ROLLBACK_AUTH_INVALID',
    ROLLOUT_NOT_FOUND: 'ROLLOUT_NOT_FOUND',
    ROLLOUT_CONFLICT: 'ROLLOUT_CONFLICT',
    SLO_BURN_RATE_TRIPPED: 'SLO_BURN_RATE_TRIPPED',
    SLO_SOURCE_UNAVAILABLE: 'SLO_SOURCE_UNAVAILABLE',
    MIGRATION_PREFLIGHT_FAILED: 'MIGRATION_PREFLIGHT_FAILED',
    SCHEMA_BEHIND: 'SCHEMA_BEHIND',
    SCHEMA_AHEAD: 'SCHEMA_AHEAD',
    SCHEMA_INCOMPATIBLE: 'SCHEMA_INCOMPATIBLE',
    MIGRATION_PREFLIGHT_UNAVAILABLE: 'MIGRATION_PREFLIGHT_UNAVAILABLE',
    AGENT_HEALTH_FAILED: 'AGENT_HEALTH_FAILED',
    AGENT_NOT_IN_ROLLOUT: 'AGENT_NOT_IN_ROLLOUT',
    WAVE_ORDER_INVALID: 'WAVE_ORDER_INVALID',
    SOAK_NOT_COMPLETE: 'SOAK_NOT_COMPLETE',
    VERSION_MISMATCH: 'VERSION_MISMATCH',
    ROLLBACK_REQUESTED: 'ROLLBACK_REQUESTED',
} as const

export type CanaryFailureCode =
    (typeof CANARY_FAILURE_CODES)[keyof typeof CANARY_FAILURE_CODES]

/**
 * A collaborator/dependency refused the operation (port live implementations,
 * schema compatibility preflight, missing signing key etc.). The kind is
 * `conflict` so the oRPC boundary maps it to 409; `publicData` names the code,
 * the dependency and the manual path when present.
 */
export class CanaryUpgradeRefused extends domainError(
    'CanaryUpgradeRefused',
    'conflict'
)<{
    readonly code: string
    readonly reason: string
    readonly dependency?: string
    readonly manualPath?: string
}>() {
    override publicData() {
        return {
            code: this.code,
            ...(this.dependency === undefined
                ? {}
                : { dependency: this.dependency }),
            ...(this.manualPath === undefined
                ? {}
                : { manualPath: this.manualPath }),
        }
    }

    override publicMessage() {
        return this.reason
    }
}

export class CanaryUpgradeConflict extends domainError(
    'CanaryUpgradeConflict',
    'conflict'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export class CanaryUpgradeValidation extends domainError(
    'CanaryUpgradeValidation',
    'validation'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export class CanaryUpgradeDependency extends domainError(
    'CanaryUpgradeDependency',
    'dependency_missing'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export class CanaryUpgradeInternal extends domainError(
    'CanaryUpgradeInternal',
    'bad_gateway'
)<{ readonly code: string; readonly reason: string }>() {
    override publicData() {
        return { code: this.code }
    }

    override publicMessage() {
        return this.reason
    }
}

export type CanaryFailure =
    | CanaryUpgradeRefused
    | CanaryUpgradeConflict
    | CanaryUpgradeValidation
    | CanaryUpgradeDependency
    | CanaryUpgradeInternal

export const canaryReasonOf = (error: unknown): string => {
    if (typeof error === 'object' && error !== null) {
        const publicMessage = (error as { publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (
                publicMessage as (this: unknown) => unknown
            ).call(error)
            if (typeof message === 'string' && message.length > 0) {
                return message
            }
        }
        if (error instanceof Error && error.message.length > 0) {
            return error.message
        }
    }
    return String(error)
}
