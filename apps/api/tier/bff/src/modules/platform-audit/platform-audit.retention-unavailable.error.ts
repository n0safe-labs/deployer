import { domainError } from '@n0safe-labs/effect-core'

/**
 * A prune was requested while retention is disabled or its value is unusable.
 *
 * There is no cutoff to prune against, so the operation is refused instead of guessing one. This
 * is `conflict` (409) rather than `validation`: the request is fine, the server's configuration is
 * not. The status endpoint reports the same `configurationError`.
 */
export class PlatformAuditRetentionUnavailableError extends domainError(
    'PlatformAuditRetentionUnavailableError',
    'conflict'
)<{ readonly configurationError: string | null }>() {
    override publicMessage() {
        return (
            this.configurationError ??
            'Platform audit retention is not configured, so there is no cutoff to prune.'
        )
    }
}
