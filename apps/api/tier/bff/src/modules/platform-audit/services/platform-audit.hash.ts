/**
 * Re-export the canonical audit hash helpers the orchestrator host also uses.
 *
 * The orchestrator writes and prunes the chain inside its own service, so the
 * canonical form lives in `@deployer/orchestrator-contracts` and both sides
 * share the exact functions. This module keeps the BFF's existing import paths
 * working without a second implementation that could drift.
 */
export {
    canonicalAuditMetadata,
    canonicalPlatformAuditCheckpoint,
    canonicalPlatformAuditEvent,
    hashPlatformAuditCheckpoint,
    hashPlatformAuditEvent,
    PLATFORM_AUDIT_CHECKPOINT_HASH_VERSION,
    PLATFORM_AUDIT_HASH_VERSION,
    type PlatformAuditCheckpointFacts,
    type PlatformAuditHashInput,
} from '@deployer/orchestrator-contracts'
