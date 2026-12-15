import { domainError } from '@n0safe-labs/effect-core'

/**
 * A retention policy write that is malformed for its scope.
 *
 * `validation` (400): the contract checks the same rules, and the service
 * re-checks because a direct caller does not pass through the contract.
 */
export class PlatformAuditRetentionPolicyInvalidError extends domainError(
    'PlatformAuditRetentionPolicyInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
