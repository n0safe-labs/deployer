import z from 'zod/v4'

/**
 * Node-agent hardware/telemetry inventory schemas shared by the fleet ingest
 * service, the BFF forwarding surface and tests.
 *
 * The payload is strict: unknown fields, oversized strings and oversized arrays
 * are refused. Missing facts are null with a reason; GPUs carry an explicit
 * `available` boolean and reason instead of ever inventing devices.
 */

export const NODE_TELEMETRY_SOURCE = 'node-agent' as const
export const NODE_TELEMETRY_SCHEMA_VERSION = 1 as const
export const NODE_TELEMETRY_AGENT_SOURCE = 'node-agent' as const
export const NODE_TELEMETRY_INGEST_AUDIENCE = 'fleet' as const
export const NODE_TELEMETRY_MAX_PAYLOAD_BYTES = 262_144
export const NODE_TELEMETRY_MAX_REDACTED_FIELDS = 64
export const NODE_TELEMETRY_TTL_MS = 15 * 60 * 1000
export const NODE_TELEMETRY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
export const NODE_TELEMETRY_MAX_CLOCK_SKEW_MS = 5 * 60 * 1000

export const NODE_TELEMETRY_IDEMPOTENCY_PREFIX = 'node-telemetry:' as const

const MAX_SAFE_BYTES = Number.MAX_SAFE_INTEGER

const reasonSchema = z.string().trim().min(1).max(500).nullable()
const byteCountSchema = z.number().int().min(0).max(MAX_SAFE_BYTES).nullable()

export const nodeTelemetryCpuSchema = z.strictObject({
    model: z.string().trim().min(1).max(256).nullable(),
    logicalCount: z.number().int().min(0).max(4096).nullable(),
    physicalCount: z.number().int().min(0).max(4096).nullable(),
    unavailableReason: reasonSchema,
})
export type NodeTelemetryCpu = z.output<typeof nodeTelemetryCpuSchema>

export const nodeTelemetryMemorySchema = z
    .strictObject({
        totalBytes: byteCountSchema,
        availableBytes: byteCountSchema,
        unavailableReason: reasonSchema,
    })
    .superRefine((value, context) => {
        if (
            value.totalBytes !== null &&
            value.availableBytes !== null &&
            value.availableBytes > value.totalBytes
        ) {
            context.addIssue({
                code: 'custom',
                path: ['availableBytes'],
                message: 'availableBytes cannot exceed totalBytes',
            })
        }
    })
export type NodeTelemetryMemory = z.output<typeof nodeTelemetryMemorySchema>

export const nodeTelemetryDiskDeviceSchema = z.strictObject({
    device: z.string().trim().min(1).max(256),
    mountPoint: z.string().trim().min(1).max(1024),
    filesystem: z.string().trim().min(1).max(64).nullable(),
    totalBytes: byteCountSchema,
    availableBytes: byteCountSchema,
    usedBytes: byteCountSchema,
})
export type NodeTelemetryDiskDevice = z.output<
    typeof nodeTelemetryDiskDeviceSchema
>

export const nodeTelemetryDisksSchema = z.strictObject({
    devices: z.array(nodeTelemetryDiskDeviceSchema).max(64),
    totalBytes: byteCountSchema,
    availableBytes: byteCountSchema,
    unavailableReason: reasonSchema,
})
export type NodeTelemetryDisks = z.output<typeof nodeTelemetryDisksSchema>

export const nodeTelemetryOsSchema = z.strictObject({
    name: z.string().trim().min(1).max(128).nullable(),
    version: z.string().trim().min(1).max(256).nullable(),
    kernel: z.string().trim().min(1).max(256).nullable(),
    arch: z.string().trim().min(1).max(128).nullable(),
    unavailableReason: reasonSchema,
})
export type NodeTelemetryOs = z.output<typeof nodeTelemetryOsSchema>

export const nodeTelemetryGpuDeviceSchema = z.strictObject({
    index: z.number().int().min(0).max(1024),
    name: z.string().trim().min(1).max(256).nullable(),
    memoryTotalBytes: byteCountSchema,
})
export type NodeTelemetryGpuDevice = z.output<
    typeof nodeTelemetryGpuDeviceSchema
>

export const nodeTelemetryGpusSchema = z
    .strictObject({
        available: z.boolean(),
        reason: reasonSchema,
        devices: z.array(nodeTelemetryGpuDeviceSchema).max(16),
    })
    .superRefine((value, context) => {
        if (!value.available && value.devices.length > 0) {
            context.addIssue({
                code: 'custom',
                path: ['devices'],
                message: 'unavailable GPUs must not carry fabricated devices',
            })
        }
        if (value.available && value.reason === null) {
            context.addIssue({
                code: 'custom',
                path: ['reason'],
                message: 'available GPUs must carry a reason',
            })
        }
    })
export type NodeTelemetryGpus = z.output<typeof nodeTelemetryGpusSchema>

export const nodeTelemetryNetworkInterfaceSchema = z.strictObject({
    name: z.string().trim().min(1).max(64),
    addresses: z.array(z.string().trim().min(1).max(64)).max(16),
    mac: z.string().trim().min(1).max(32).nullable(),
    internal: z.boolean(),
    up: z.boolean().nullable(),
})
export type NodeTelemetryNetworkInterface = z.output<
    typeof nodeTelemetryNetworkInterfaceSchema
>

export const nodeTelemetryNetworkSchema = z.strictObject({
    interfaces: z.array(nodeTelemetryNetworkInterfaceSchema).max(32),
    unavailableReason: reasonSchema,
})
export type NodeTelemetryNetwork = z.output<typeof nodeTelemetryNetworkSchema>

export const nodeTelemetryRedactedFieldsSchema = z
    .array(z.string().trim().min(1).max(120))
    .max(NODE_TELEMETRY_MAX_REDACTED_FIELDS)
export type NodeTelemetryRedactedFields = z.output<
    typeof nodeTelemetryRedactedFieldsSchema
>

export const nodeTelemetryPayloadSchema = z.strictObject({
    schemaVersion: z.literal(NODE_TELEMETRY_SCHEMA_VERSION),
    source: z.literal(NODE_TELEMETRY_SOURCE),
    nodeId: z.string().trim().min(1).max(200),
    agentVersion: z.string().trim().min(1).max(100),
    collectedAt: z.iso.datetime(),
    cpu: nodeTelemetryCpuSchema,
    memory: nodeTelemetryMemorySchema,
    disks: nodeTelemetryDisksSchema,
    os: nodeTelemetryOsSchema,
    gpus: nodeTelemetryGpusSchema,
    network: nodeTelemetryNetworkSchema,
    redactedFields: nodeTelemetryRedactedFieldsSchema,
})
export type NodeTelemetryPayload = z.output<typeof nodeTelemetryPayloadSchema>

export const nodeTelemetryIdempotencyKeySchema = z
    .string()
    .regex(
        /^node-telemetry:[0-9a-f]{64}$/,
        'idempotency key must be node-telemetry:<sha256 payload hash>'
    )
export type NodeTelemetryIdempotencyKey = z.output<
    typeof nodeTelemetryIdempotencyKeySchema
>

export const nodeTelemetryIngestInputSchema = z.strictObject({
    idempotencyKey: nodeTelemetryIdempotencyKeySchema,
    payload: nodeTelemetryPayloadSchema,
})
export type NodeTelemetryIngestInput = z.output<
    typeof nodeTelemetryIngestInputSchema
>

export const nodeTelemetryIngestReceiptSchema = z.strictObject({
    snapshotId: z.uuid(),
    nodeId: z.string().min(1).max(200),
    duplicate: z.boolean(),
    payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
    payloadBytes: z.number().int().min(1).max(NODE_TELEMETRY_MAX_PAYLOAD_BYTES),
    redactedFields: nodeTelemetryRedactedFieldsSchema,
    receivedAt: z.iso.datetime(),
    collectedAt: z.iso.datetime(),
    staleAfter: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
})
export type NodeTelemetryIngestReceipt = z.output<
    typeof nodeTelemetryIngestReceiptSchema
>

export const nodeTelemetryFreshnessSchema = z.enum([
    'fresh',
    'stale',
    'unknown',
])
export type NodeTelemetryFreshness = z.output<
    typeof nodeTelemetryFreshnessSchema
>

export const nodeTelemetryAvailabilitySchema = z.enum(['inventory', 'unknown'])
export type NodeTelemetryAvailability = z.output<
    typeof nodeTelemetryAvailabilitySchema
>

export const nodeTelemetrySnapshotSchema = z.strictObject({
    id: z.uuid(),
    nodeId: z.string().min(1).max(200),
    source: z.literal(NODE_TELEMETRY_SOURCE),
    schemaVersion: z.literal(NODE_TELEMETRY_SCHEMA_VERSION),
    agentVersion: z.string().min(1).max(100),
    agentIdentity: z.string().min(1).max(200),
    collectedAt: z.iso.datetime(),
    receivedAt: z.iso.datetime(),
    staleAfter: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
    payloadBytes: z.number().int().min(1).max(NODE_TELEMETRY_MAX_PAYLOAD_BYTES),
    cpu: nodeTelemetryCpuSchema,
    memory: nodeTelemetryMemorySchema,
    disks: nodeTelemetryDisksSchema,
    os: nodeTelemetryOsSchema,
    gpus: nodeTelemetryGpusSchema,
    network: nodeTelemetryNetworkSchema,
    redactedFields: nodeTelemetryRedactedFieldsSchema,
})
export type NodeTelemetrySnapshot = z.output<typeof nodeTelemetrySnapshotSchema>

export const nodeTelemetrySourceAgentSchema = z.strictObject({
    identity: z.string().min(1).max(200),
    version: z.string().min(1).max(100),
    source: z.literal(NODE_TELEMETRY_SOURCE),
})
export type NodeTelemetrySourceAgent = z.output<
    typeof nodeTelemetrySourceAgentSchema
>

export const nodeTelemetryReadSchema = z.strictObject({
    nodeId: z.string().min(1).max(200),
    availability: nodeTelemetryAvailabilitySchema,
    freshness: nodeTelemetryFreshnessSchema,
    staleReason: z.string().max(1000).nullable(),
    observedAt: z.iso.datetime().nullable(),
    receivedAt: z.iso.datetime().nullable(),
    staleAfter: z.iso.datetime().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    sourceAgent: nodeTelemetrySourceAgentSchema.nullable(),
    snapshot: nodeTelemetrySnapshotSchema.nullable(),
    redactedFields: nodeTelemetryRedactedFieldsSchema,
})
export type NodeTelemetryRead = z.output<typeof nodeTelemetryReadSchema>

export const nodeTelemetryRecentEntrySchema =
    nodeTelemetrySnapshotSchema.extend({
        freshness: nodeTelemetryFreshnessSchema,
        staleReason: z.string().max(1000).nullable(),
    })
export type NodeTelemetryRecentEntry = z.output<
    typeof nodeTelemetryRecentEntrySchema
>

export const nodeTelemetryRecentSchema = z.strictObject({
    nodeId: z.string().min(1).max(200),
    availability: nodeTelemetryAvailabilitySchema,
    items: z.array(nodeTelemetryRecentEntrySchema).max(50),
    generatedAt: z.iso.datetime(),
})
export type NodeTelemetryRecent = z.output<typeof nodeTelemetryRecentSchema>

export const nodeTelemetrySnapshotsQuerySchema = z.strictObject({
    limit: z.coerce.number().int().min(1).max(50).default(20),
})
export type NodeTelemetrySnapshotsQuery = z.output<
    typeof nodeTelemetrySnapshotsQuerySchema
>

export const nodeTelemetryNodeIdParamsSchema = z.strictObject({
    nodeId: z.string().trim().min(1).max(200),
})
export type NodeTelemetryNodeIdParams = z.output<
    typeof nodeTelemetryNodeIdParamsSchema
>

/** The idempotency key bound to one payload hash. */
export function nodeTelemetryIdempotencyKeyFor(payloadHash: string): string {
    return `${NODE_TELEMETRY_IDEMPOTENCY_PREFIX}${payloadHash}`
}

/** Whether an idempotency key names this exact payload hash. */
export function nodeTelemetryIdempotencyKeyMatches(
    idempotencyKey: string,
    payloadHash: string
): boolean {
    return idempotencyKey === nodeTelemetryIdempotencyKeyFor(payloadHash)
}
