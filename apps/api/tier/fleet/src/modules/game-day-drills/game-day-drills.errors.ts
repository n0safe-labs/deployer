import { domainError } from '@n0safe-labs/effect-core'

import type { SafeFaultDrillStatus } from '@deployer/fleet-contracts/modules/game-day-drills/schemas'
import { SAFE_FAULT_RUNBOOK_PATH } from '@deployer/fleet-contracts/modules/game-day-drills/schemas'

export { SAFE_FAULT_RUNBOOK_PATH }

/**
 * Refusal codes used by safe-fault preconditions, runtime failures and the
 * report endpoint. Every refusal names a dependency and the manual runbook.
 */
export const SAFE_FAULT_REFUSAL_CODES = {
    multi_node_required: 'multi_node_required',
    fresh_backup_required: 'fresh_backup_required',
    blast_cap_exceeded: 'blast_cap_exceeded',
    abort_unavailable: 'abort_unavailable',
    report_not_ready: 'report_not_ready',
    invalid_fault_plan: 'invalid_fault_plan',
    fault_injection_failed: 'fault_injection_failed',
    fault_revert_failed: 'fault_revert_failed',
} as const

export type SafeFaultRefusalCode =
    (typeof SAFE_FAULT_REFUSAL_CODES)[keyof typeof SAFE_FAULT_REFUSAL_CODES]

/**
 * A safe-fault drill refused to proceed (precondition or report readiness).
 *
 * `dependency_missing` (424): the missing capability/dependency is named and
 * the manual runbook is attached. The drill row (when one was persisted)
 * carries the same code, dependency, reason and manual path.
 */
export class SafeFaultDrillRefusedError extends domainError(
    'SafeFaultDrillRefusedError',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
    readonly drillId: string | null
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason} Manual path: ${this.manualPath}`
    }
}

/**
 * The request collides with persisted state: the drill is not in a state that
 * accepts the action, or the row changed concurrently.
 */
export class SafeFaultDrillConflictError extends domainError(
    'SafeFaultDrillConflictError',
    'conflict'
)<{
    readonly code: string
    readonly reason: string
    readonly existingStatus?: SafeFaultDrillStatus | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * A live fault-injection/restore port has no wired capability. It refuses by
 * naming the dependency and manual runbook instead of faking a success.
 */
export class SafeFaultPortUnavailableError extends domainError(
    'SafeFaultPortUnavailableError',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `${this.dependency}: ${this.reason} Manual path: ${this.manualPath}`
    }
}

export type SafeFaultDomainError =
    | SafeFaultDrillRefusedError
    | SafeFaultDrillConflictError
    | SafeFaultPortUnavailableError

export function isSafeFaultDomainError(
    error: unknown
): error is SafeFaultDomainError {
    return (
        error instanceof SafeFaultDrillRefusedError ||
        error instanceof SafeFaultDrillConflictError ||
        error instanceof SafeFaultPortUnavailableError
    )
}
