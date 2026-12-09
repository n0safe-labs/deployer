import { domainError } from '@n0safe-labs/effect-core'

/**
 * A legal-hold request that cannot mean what it says.
 *
 * `validation` (400): the contract already checks the obvious cases (a window
 * in the wrong order, an empty reason), but the service re-checks because a
 * direct caller does not go through the contract. A hold with no subject would
 * silently freeze a whole trail; refusing it here is the last line.
 */
export class PlatformAuditLegalHoldInvalidError extends domainError(
    'PlatformAuditLegalHoldInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
