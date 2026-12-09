import { domainError } from '@n0safe-labs/effect-core'

/**
 * The stored report exists but has no file to hand over.
 *
 * `conflict` (409): the request is valid; the report's state is not. A `failed`
 * generation carries the source's reason, and returning an empty file instead would
 * present a broken read as a clean report.
 */
export class UsageReportNotReadyError extends domainError(
    'UsageReportNotReadyError',
    'conflict'
)<{ readonly reportId: string; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
