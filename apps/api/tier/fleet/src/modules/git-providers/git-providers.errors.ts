import { domainError } from '@n0safe-labs/effect-core'

/**
 * No usable credential for a provider.
 *
 * The connection exists (or not) but cannot reach the provider: the row is
 * `not_configured`, disabled, or has no access token. It is a dependency the
 * platform is missing, not a bug, so the caller gets `dependency_missing` and
 * a sentence naming the provider.
 */
export class GitProviderNotConnected extends domainError(
    'GitProviderNotConnected',
    'dependency_missing'
)<{ readonly provider: string; readonly reason: string }>() {
    override publicMessage() {
        return `provider_not_connected: ${this.provider} (${this.reason})`
    }
}

/** The provider refused the stored credential (401/403 at the provider). */
export class GitProviderUnauthorized extends domainError(
    'GitProviderUnauthorized',
    'unauthorized'
)<{ readonly provider: string; readonly reason: string }>() {
    override publicMessage() {
        return `${this.provider} refused the stored credential: ${this.reason}`
    }
}

/** The credential works, but the provider does not expose the capability asked for. */
export class GitProviderUnsupported extends domainError(
    'GitProviderUnsupported',
    'validation'
)<{
    readonly provider: string
    readonly capability: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `${this.provider} does not support ${this.capability}: ${this.reason}`
    }
}

/** The provider answered something unusable (5xx, malformed body, timeout). */
export class GitProviderApiFailure extends domainError(
    'GitProviderApiFailure',
    'bad_gateway'
)<{ readonly provider: string; readonly reason: string }>() {
    override publicMessage() {
        return `${this.provider} API failed: ${this.reason}`
    }
}
