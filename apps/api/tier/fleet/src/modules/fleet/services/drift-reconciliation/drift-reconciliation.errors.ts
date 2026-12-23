import { domainError } from '@n0safe-labs/effect-core'

/**
 * A drift scan or reconcile could not use a named dependency (Docker engine for
 * actual state, or the runtime system-actor deployment trigger). The report or
 * action row persists the same code/dependency/reason/manual path; no result is
 * ever reported as clean or reconciled when the dependency was unavailable.
 */
export class DriftReconciliationRefusedError extends domainError(
    'DriftReconciliationRefusedError',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
    readonly reportId: string | null
    readonly actionId: string | null
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason} Manual path: ${this.manualPath}`
    }
}

/**
 * The request collides with persisted drift-policy state: a stale row version,
 * or a pause lease held by another operator.
 */
export class DriftReconciliationConflictError extends domainError(
    'DriftReconciliationConflictError',
    'conflict'
)<{
    readonly code: string
    readonly reason: string
    readonly policyId: string | null
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * A drift policy/scheduler bound or persisted time window is outside the
 * supported range (non-finite, non-integer, negative where forbidden, too large
 * or overflowing the Date range). Callers surface the typed code/reason instead
 * of clamping silently or scheduling an invalid timer.
 */
export class DriftReconciliationBoundsError extends domainError(
    'DriftReconciliationBoundsError',
    'validation'
)<{
    readonly code: string
    readonly reason: string
    readonly field?: string
}>() {
    override publicMessage() {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            reason: this.reason,
            ...(this.field === undefined ? {} : { field: this.field }),
        }
    }
}

export type DriftReconciliationDomainError =
    | DriftReconciliationRefusedError
    | DriftReconciliationConflictError
    | DriftReconciliationBoundsError

export function isDriftReconciliationDomainError(
    error: unknown
): error is DriftReconciliationDomainError {
    return (
        error instanceof DriftReconciliationRefusedError ||
        error instanceof DriftReconciliationConflictError ||
        error instanceof DriftReconciliationBoundsError
    )
}
