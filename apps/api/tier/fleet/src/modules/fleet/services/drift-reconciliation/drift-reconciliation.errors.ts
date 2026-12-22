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

export type DriftReconciliationDomainError =
    DriftReconciliationRefusedError | DriftReconciliationConflictError

export function isDriftReconciliationDomainError(
    error: unknown
): error is DriftReconciliationDomainError {
    return (
        error instanceof DriftReconciliationRefusedError ||
        error instanceof DriftReconciliationConflictError
    )
}
