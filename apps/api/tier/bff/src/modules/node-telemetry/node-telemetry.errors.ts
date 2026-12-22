import { domainError } from '@n0safe-labs/effect-core'

/** The BFF could not obtain the platform secret needed to sign the fleet ingest claim. */
export class NodeTelemetryIngestAuthUnavailable extends domainError(
    'NodeTelemetryIngestAuthUnavailable',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
