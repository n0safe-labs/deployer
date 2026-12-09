import { domainError } from '@n0safe-labs/effect-core'

/**
 * A legal-hold id that does not exist.
 *
 * `not_found` (404) rather than validation: the caller named a hold, and the
 * store has no such row. Releasing an id twice would be this error if the row
 * did not exist at all, so the repository is read first to keep the two cases
 * apart (an already-released hold is a conflict, not a missing row).
 */
export class PlatformAuditLegalHoldNotFoundError extends domainError(
    'PlatformAuditLegalHoldNotFoundError',
    'not_found'
)() {
    override publicMessage() {
        return 'That legal hold does not exist.'
    }
}
