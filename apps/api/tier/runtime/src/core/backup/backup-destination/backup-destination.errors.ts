import { domainError } from '@n0safe-labs/effect-core'

/**
 * An S3 offsite copy was requested (schedule destination `s3`) while neither
 * the primary nor the secondary S3-compatible destination is configured.
 * `reason` is a safe, credential-free sentence naming the missing env block.
 */
export class BackupDestinationNotConfigured extends domainError(
    'BackupDestinationNotConfigured',
    'dependency_missing'
)<{ readonly code: 'not_configured'; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
