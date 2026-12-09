import { domainError } from '@n0safe-labs/effect-core'

/**
 * A compliance row named by id does not exist (`B07`).
 *
 * `not_found` (404): the caller named a bundle or DSAR request and the store has
 * no such row. It is not a validation error — the id is well formed — and not a
 * conflict.
 */
export class ComplianceRecordNotFoundError extends domainError(
    'ComplianceRecordNotFoundError',
    'not_found'
)<{
    readonly record: 'evidence bundle' | 'DSAR request'
    readonly id: string
}>() {
    override publicMessage() {
        return `That ${this.record} does not exist (${this.id}).`
    }
}
