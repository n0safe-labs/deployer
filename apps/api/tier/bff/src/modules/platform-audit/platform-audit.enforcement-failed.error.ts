import { domainError } from '@n0safe-labs/effect-core'

/**
 * A retention enforcement run failed after its ledger row was written.
 *
 * `dependency_missing` (503): the window and the policy may be fine; the prune
 * could not complete (database, lock, checkpoint). Returning the failure is the
 * point: the operator sees the run in `GET /audit/retention` and can retry,
 * rather than a 200 hiding a prune that deleted nothing.
 */
export class PlatformAuditEnforcementFailedError extends domainError(
    'PlatformAuditEnforcementFailedError',
    'dependency_missing'
)<{ readonly runId: number | null; readonly reason: string }>() {
    override publicMessage() {
        return `Retention enforcement failed: ${this.reason}`
    }
}
