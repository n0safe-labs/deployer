import { domainError } from '@n0safe-labs/effect-core'

/**
 * A release request for a hold that is already released.
 *
 * `conflict` (409): the request is valid, but the row's state has moved on. A
 * second release must not rewrite `released_by`/`released_at`, because those
 * two fields are the evidence of who ended the hold and when.
 */
export class PlatformAuditLegalHoldReleasedError extends domainError(
    'PlatformAuditLegalHoldReleasedError',
    'conflict'
)() {
    override publicMessage() {
        return 'That legal hold was already released.'
    }
}
