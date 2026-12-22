import { oc } from '@orpc/contract'

import {
    nodeTelemetryIngestInputSchema,
    nodeTelemetryIngestReceiptSchema,
    nodeTelemetryNodeIdParamsSchema,
    nodeTelemetryReadSchema,
    nodeTelemetryRecentSchema,
    nodeTelemetrySnapshotsQuerySchema,
} from '@deployer/fleet-contracts/modules/node-telemetry/schemas'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export {
    NODE_TELEMETRY_AGENT_SOURCE,
    NODE_TELEMETRY_INGEST_AUDIENCE,
    NODE_TELEMETRY_MAX_PAYLOAD_BYTES,
    NODE_TELEMETRY_RETENTION_MS,
    NODE_TELEMETRY_SCHEMA_VERSION,
    NODE_TELEMETRY_SOURCE,
    NODE_TELEMETRY_TTL_MS,
    nodeTelemetryAvailabilitySchema,
    nodeTelemetryFreshnessSchema,
    nodeTelemetryIdempotencyKeyFor,
    nodeTelemetryIdempotencyKeyMatches,
    nodeTelemetryIngestInputSchema,
    nodeTelemetryIngestReceiptSchema,
    nodeTelemetryNodeIdParamsSchema,
    nodeTelemetryPayloadSchema,
    nodeTelemetryReadSchema,
    nodeTelemetryRecentEntrySchema,
    nodeTelemetryRecentSchema,
    nodeTelemetrySnapshotSchema,
    nodeTelemetrySnapshotsQuerySchema,
    nodeTelemetrySourceAgentSchema,
    type NodeTelemetryAvailability,
    type NodeTelemetryFreshness,
    type NodeTelemetryIngestInput,
    type NodeTelemetryIngestReceipt,
    type NodeTelemetryPayload,
    type NodeTelemetryRead,
    type NodeTelemetryRecent,
    type NodeTelemetryRecentEntry,
    type NodeTelemetrySnapshot,
    type NodeTelemetrySourceAgent,
} from '@deployer/fleet-contracts/modules/node-telemetry/schemas'

/**
 * Node hardware/telemetry inventory screen surface.
 *
 * The BFF forwards every read to fleet through `ServiceClientRegistry.effectFor`
 * with the caller's credentials, so fleet enforces Node read access and tenant
 * scope. `ingest` is the service-to-service door authenticated by a signed
 * system-actor claim; the BFF re-signs an `aud: fleet` claim before forwarding.
 */

const ingestOps = standard.zod(
    nodeTelemetryIngestReceiptSchema,
    'bffNodeTelemetryIngest'
)
const readOps = standard.zod(nodeTelemetryReadSchema, 'bffNodeTelemetryRead')
const recentOps = standard.zod(
    nodeTelemetryRecentSchema,
    'bffNodeTelemetryRecent'
)

export const bffNodeTelemetryIngestContract = ingestOps
    .create()
    .path('/node-telemetry/ingest')
    .input((b) => b.body(nodeTelemetryIngestInputSchema))
    .output(nodeTelemetryIngestReceiptSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffNodeTelemetryInventoryContract = readOps
    .read()
    .path('/node-telemetry/{nodeId}')
    .input((b) => b.params(nodeTelemetryNodeIdParamsSchema))
    .output(nodeTelemetryReadSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffNodeTelemetrySnapshotsContract = recentOps
    .list()
    .path('/node-telemetry/{nodeId}/snapshots')
    .input((b) =>
        b
            .params(nodeTelemetryNodeIdParamsSchema)
            .query(nodeTelemetrySnapshotsQuerySchema)
    )
    .output(nodeTelemetryRecentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffNodeTelemetryContract = oc.router({
    ingest: bffNodeTelemetryIngestContract,
    inventory: bffNodeTelemetryInventoryContract,
    snapshots: bffNodeTelemetrySnapshotsContract,
})

export type BffNodeTelemetryContract = typeof bffNodeTelemetryContract
