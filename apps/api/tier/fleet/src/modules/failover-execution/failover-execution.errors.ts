import { domainError } from '@n0safe-labs/effect-core'

/**
 * A live failover preflight refused to proceed.
 *
 * `dependency_missing` (424): the missing capability/dependency is named and
 * the manual runbook is attached. The execution row (when one was persisted)
 * carries the same code, dependency, reason and manual path.
 */
export class FailoverPreflightRefusedError extends domainError(
    'FailoverPreflightRefusedError',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
    readonly executionId: string | null
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason} Manual path: ${this.manualPath}`
    }
}

/**
 * The request collides with persisted state: an active execution exists for
 * the tenant/environment, an idempotency key was reused for a different
 * payload, or the execution is not in a state that accepts the action.
 */
export class FailoverExecutionConflictError extends domainError(
    'FailoverExecutionConflictError',
    'conflict'
)<{
    readonly code: string
    readonly reason: string
    readonly existingExecutionId: string | null
    readonly existingDrillId?: string | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type FailoverDomainError =
    FailoverPreflightRefusedError | FailoverExecutionConflictError

export function isFailoverDomainError(
    error: unknown
): error is FailoverDomainError {
    return (
        error instanceof FailoverPreflightRefusedError ||
        error instanceof FailoverExecutionConflictError
    )
}
