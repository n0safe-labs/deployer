import { domainError } from '@n0safe-labs/effect-core'

/**
 * A legal-hold action the caller is not allowed to take.
 *
 * `forbidden` (403): the caller is outside the hold's organization scope, is not
 * a platform administrator, or is the requester trying to decide their own hold.
 * Dual control requires a second administrator for approval and rejection.
 */
export class PlatformAuditLegalHoldForbiddenError extends domainError(
    'PlatformAuditLegalHoldForbiddenError',
    'forbidden'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
