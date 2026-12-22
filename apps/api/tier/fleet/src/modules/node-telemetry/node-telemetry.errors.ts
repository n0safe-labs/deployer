import { domainError } from '@n0safe-labs/effect-core'

export {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'

export type NodeTelemetryRefusalCode =
    | 'agent_identity_invalid'
    | 'identity_mismatch'
    | 'malformed_payload'
    | 'payload_too_large'
    | 'idempotency_key_invalid'
    | 'idempotency_key_mismatch'
    | 'idempotency_conflict'
    | 'unknown_node'
    | 'node_revoked'
    | 'collected_at_in_future'
    | 'unknown_organization'

/** The ingest audit ledger could not be written; the report is refused rather than silently accepted. */
export class NodeTelemetryAuditUnavailable extends domainError(
    'NodeTelemetryAuditUnavailable',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}
