import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { clusterNodes } from './cluster'

/**
 * Node-agent hardware/telemetry inventory (H09 feature 2).
 *
 * A snapshot is one normalized, redacted hardware report submitted by the node
 * agent after the fleet service has authenticated its node identity from a
 * signed system-actor claim. Tenant scope, node identity, payload hash/size,
 * times and normalized sections are persisted explicitly; `gpus` is always an
 * object with an explicit `available` boolean and reason, never fabricated.
 *
 * Ingest is idempotent twice over: `(organization_id, idempotency_key)` and
 * `(organization_id, node_id, collected_at, payload_hash)` are unique. Refused
 * and duplicate attempts are recorded in `node_telemetry_ingests`, which also
 * keeps the redacted-field list and bounded refusal details for audit.
 */

export const NODE_TELEMETRY_SOURCE = 'node-agent' as const
export const NODE_TELEMETRY_MAX_PAYLOAD_BYTES = 262_144
export const NODE_TELEMETRY_MAX_REDACTED_FIELDS = 64

export type NodeTelemetryCpu = {
    readonly model: string | null
    readonly logicalCount: number | null
    readonly physicalCount: number | null
    readonly unavailableReason: string | null
}

export type NodeTelemetryMemory = {
    readonly totalBytes: number | null
    readonly availableBytes: number | null
    readonly unavailableReason: string | null
}

export type NodeTelemetryDiskDevice = {
    readonly device: string
    readonly mountPoint: string
    readonly filesystem: string | null
    readonly totalBytes: number | null
    readonly availableBytes: number | null
    readonly usedBytes: number | null
}

export type NodeTelemetryDisks = {
    readonly devices: readonly NodeTelemetryDiskDevice[]
    readonly totalBytes: number | null
    readonly availableBytes: number | null
    readonly unavailableReason: string | null
}

export type NodeTelemetryOs = {
    readonly name: string | null
    readonly version: string | null
    readonly kernel: string | null
    readonly arch: string | null
    readonly unavailableReason: string | null
}

export type NodeTelemetryGpuDevice = {
    readonly index: number
    readonly name: string | null
    readonly memoryTotalBytes: number | null
}

export type NodeTelemetryGpus = {
    readonly available: boolean
    readonly reason: string | null
    readonly devices: readonly NodeTelemetryGpuDevice[]
}

export type NodeTelemetryNetworkInterface = {
    readonly name: string
    readonly addresses: readonly string[]
    readonly mac: string | null
    readonly internal: boolean
    readonly up: boolean | null
}

export type NodeTelemetryNetwork = {
    readonly interfaces: readonly NodeTelemetryNetworkInterface[]
    readonly unavailableReason: string | null
}

export const nodeTelemetrySnapshots = pgTable(
    'node_telemetry_snapshots',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        nodeId: text('node_id')
            .notNull()
            .references(() => clusterNodes.nodeId, { onDelete: 'cascade' }),
        /** Trusted system-actor identity bound to the signed ingest claim. */
        agentIdentity: text('agent_identity').notNull(),
        source: text('source')
            .$type<typeof NODE_TELEMETRY_SOURCE>()
            .notNull()
            .default(NODE_TELEMETRY_SOURCE),
        schemaVersion: integer('schema_version').notNull(),
        agentVersion: text('agent_version').notNull(),
        collectedAt: timestamp('collected_at', {
            withTimezone: true,
        }).notNull(),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        staleAfter: timestamp('stale_after', { withTimezone: true }).notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        payloadHash: text('payload_hash').notNull(),
        payloadBytes: integer('payload_bytes').notNull(),
        idempotencyKey: text('idempotency_key').notNull(),
        payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
        cpu: jsonb('cpu').$type<NodeTelemetryCpu>().notNull(),
        memory: jsonb('memory').$type<NodeTelemetryMemory>().notNull(),
        disks: jsonb('disks').$type<NodeTelemetryDisks>().notNull(),
        os: jsonb('os').$type<NodeTelemetryOs>().notNull(),
        gpus: jsonb('gpus').$type<NodeTelemetryGpus>().notNull(),
        networkInterfaces: jsonb('network_interfaces')
            .$type<NodeTelemetryNetwork>()
            .notNull(),
        redactedFields: jsonb('redacted_fields')
            .$type<string[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
    },
    (table) => [
        uniqueIndex('node_telemetry_snapshots_org_idempotency_uniq').on(
            table.organizationId,
            table.idempotencyKey
        ),
        uniqueIndex('node_telemetry_snapshots_org_node_collected_hash_uniq').on(
            table.organizationId,
            table.nodeId,
            table.collectedAt,
            table.payloadHash
        ),
        index('node_telemetry_snapshots_org_node_latest_idx').on(
            table.organizationId,
            table.nodeId,
            table.collectedAt.desc(),
            table.receivedAt.desc()
        ),
        index('node_telemetry_snapshots_org_received_idx').on(
            table.organizationId,
            table.receivedAt.desc()
        ),
        index('node_telemetry_snapshots_node_received_idx').on(
            table.nodeId,
            table.receivedAt.desc()
        ),
        index('node_telemetry_snapshots_expires_idx').on(table.expiresAt),
        check(
            'node_telemetry_snapshots_organization_id_check',
            sql`char_length(${table.organizationId}) BETWEEN 1 AND 64`
        ),
        check(
            'node_telemetry_snapshots_node_id_check',
            sql`char_length(${table.nodeId}) BETWEEN 1 AND 200`
        ),
        check(
            'node_telemetry_snapshots_agent_identity_check',
            sql`char_length(${table.agentIdentity}) BETWEEN 1 AND 200`
        ),
        check(
            'node_telemetry_snapshots_source_check',
            sql`${table.source} = 'node-agent'`
        ),
        check(
            'node_telemetry_snapshots_schema_version_check',
            sql`${table.schemaVersion} BETWEEN 1 AND 100`
        ),
        check(
            'node_telemetry_snapshots_agent_version_check',
            sql`char_length(${table.agentVersion}) BETWEEN 1 AND 100`
        ),
        check(
            'node_telemetry_snapshots_payload_hash_check',
            sql`${table.payloadHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'node_telemetry_snapshots_payload_bytes_check',
            sql`${table.payloadBytes} BETWEEN 1 AND 262144`
        ),
        check(
            'node_telemetry_snapshots_idempotency_key_check',
            sql`${table.idempotencyKey} ~ '^node-telemetry:[0-9a-f]{64}$'`
        ),
        check(
            'node_telemetry_snapshots_payload_check',
            sql`jsonb_typeof(${table.payload}) = 'object' AND octet_length(${table.payload}::text) <= 262144`
        ),
        check(
            'node_telemetry_snapshots_cpu_check',
            sql`jsonb_typeof(${table.cpu}) = 'object'`
        ),
        check(
            'node_telemetry_snapshots_memory_check',
            sql`jsonb_typeof(${table.memory}) = 'object'`
        ),
        check(
            'node_telemetry_snapshots_disks_check',
            sql`jsonb_typeof(${table.disks}) = 'object'`
        ),
        check(
            'node_telemetry_snapshots_os_check',
            sql`jsonb_typeof(${table.os}) = 'object'`
        ),
        check(
            'node_telemetry_snapshots_gpus_check',
            sql`jsonb_typeof(${table.gpus}) = 'object' AND jsonb_typeof(${table.gpus}->'available') = 'boolean'`
        ),
        check(
            'node_telemetry_snapshots_network_interfaces_check',
            sql`jsonb_typeof(${table.networkInterfaces}) = 'object'`
        ),
        check(
            'node_telemetry_snapshots_redacted_fields_check',
            sql`jsonb_typeof(${table.redactedFields}) = 'array' AND jsonb_array_length(${table.redactedFields}) <= 64`
        ),
        check(
            'node_telemetry_snapshots_time_window_check',
            sql`${table.staleAfter} <= ${table.expiresAt} AND ${table.expiresAt} > ${table.receivedAt}`
        ),
    ]
)

export type NodeTelemetryIngestOutcome = 'accepted' | 'duplicate' | 'rejected'

/**
 * Append-only ingest ledger: accepted, duplicate and refused attempts with the
 * trusted agent identity, bounded reason and redacted field names. No request
 * headers, secrets or raw values are stored here.
 */
export const nodeTelemetryIngests = pgTable(
    'node_telemetry_ingests',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id'),
        nodeId: text('node_id'),
        agentIdentity: text('agent_identity'),
        payloadHash: text('payload_hash'),
        idempotencyKey: text('idempotency_key'),
        outcome: text('outcome').$type<NodeTelemetryIngestOutcome>().notNull(),
        refusalCode: text('refusal_code'),
        reason: text('reason'),
        redactedFields: jsonb('redacted_fields')
            .$type<string[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        payloadBytes: integer('payload_bytes'),
        snapshotId: uuid('snapshot_id').references(
            () => nodeTelemetrySnapshots.id,
            { onDelete: 'set null' }
        ),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('node_telemetry_ingests_org_received_idx').on(
            table.organizationId,
            table.receivedAt.desc()
        ),
        index('node_telemetry_ingests_node_received_idx').on(
            table.nodeId,
            table.receivedAt.desc()
        ),
        index('node_telemetry_ingests_outcome_received_idx').on(
            table.outcome,
            table.receivedAt.desc()
        ),
        index('node_telemetry_ingests_idempotency_idx').on(
            table.organizationId,
            table.idempotencyKey
        ),
        check(
            'node_telemetry_ingests_outcome_check',
            sql`${table.outcome} IN ('accepted', 'duplicate', 'rejected')`
        ),
        check(
            'node_telemetry_ingests_refusal_coherence_check',
            sql`(${table.outcome} = 'rejected' AND ${table.refusalCode} IS NOT NULL) OR (${table.outcome} <> 'rejected' AND ${table.refusalCode} IS NULL)`
        ),
        check(
            'node_telemetry_ingests_organization_id_check',
            sql`${table.organizationId} IS NULL OR char_length(${table.organizationId}) BETWEEN 1 AND 64`
        ),
        check(
            'node_telemetry_ingests_node_id_check',
            sql`${table.nodeId} IS NULL OR char_length(${table.nodeId}) BETWEEN 1 AND 200`
        ),
        check(
            'node_telemetry_ingests_agent_identity_check',
            sql`${table.agentIdentity} IS NULL OR char_length(${table.agentIdentity}) BETWEEN 1 AND 200`
        ),
        check(
            'node_telemetry_ingests_payload_hash_check',
            sql`${table.payloadHash} IS NULL OR ${table.payloadHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'node_telemetry_ingests_idempotency_key_check',
            sql`${table.idempotencyKey} IS NULL OR ${table.idempotencyKey} ~ '^node-telemetry:[0-9a-f]{64}$'`
        ),
        check(
            'node_telemetry_ingests_refusal_code_check',
            sql`${table.refusalCode} IS NULL OR char_length(${table.refusalCode}) BETWEEN 1 AND 64`
        ),
        check(
            'node_telemetry_ingests_reason_check',
            sql`${table.reason} IS NULL OR char_length(${table.reason}) BETWEEN 1 AND 1000`
        ),
        check(
            'node_telemetry_ingests_redacted_fields_check',
            sql`jsonb_typeof(${table.redactedFields}) = 'array' AND jsonb_array_length(${table.redactedFields}) <= 64`
        ),
        check(
            'node_telemetry_ingests_payload_bytes_check',
            sql`${table.payloadBytes} IS NULL OR ${table.payloadBytes} BETWEEN 0 AND 262144`
        ),
    ]
)

export type NodeTelemetrySnapshotRow =
    typeof nodeTelemetrySnapshots.$inferSelect
export type NodeTelemetrySnapshotInsert =
    typeof nodeTelemetrySnapshots.$inferInsert
export type NodeTelemetryIngestRow = typeof nodeTelemetryIngests.$inferSelect
export type NodeTelemetryIngestInsert = typeof nodeTelemetryIngests.$inferInsert
