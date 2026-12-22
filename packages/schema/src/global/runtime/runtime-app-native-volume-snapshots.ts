import { sql } from 'drizzle-orm'
import {
    bigint,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * H03: native Kubernetes/Nomad volume snapshot/restore/delete/status operation
 * ledger. Only reference labels and hashes are stored; no secret payloads.
 */

export type RuntimeAppVolumeSnapshotProvider = 'kubernetes' | 'nomad'
export type RuntimeAppVolumeSnapshotKind =
    'backup' | 'restore' | 'delete' | 'status'
export type RuntimeAppVolumeSnapshotStatus =
    'pending' | 'running' | 'ready' | 'failed' | 'refused'

export const runtimeAppVolumeSnapshotOperations = pgTable(
    'runtime_app_volume_snapshot_operations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        environmentId: uuid('environment_id').notNull(),
        environment: text('environment').notNull(),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        provider: text('provider')
            .$type<RuntimeAppVolumeSnapshotProvider>()
            .notNull(),
        volumeName: text('volume_name').notNull(),
        kind: text('kind').$type<RuntimeAppVolumeSnapshotKind>().notNull(),
        status: text('status')
            .$type<RuntimeAppVolumeSnapshotStatus>()
            .default('pending')
            .notNull(),
        externalNamespace: text('external_namespace'),
        externalName: text('external_name'),
        externalUid: text('external_uid'),
        externalResourceVersion: text('external_resource_version'),
        snapshotClass: text('snapshot_class'),
        artifactRef: text('artifact_ref'),
        restoreTargetVolume: text('restore_target_volume'),
        idempotencyKey: text('idempotency_key'),
        requestHash: text('request_hash'),
        sizeBytes: bigint('size_bytes', { mode: 'number' })
            .default(0)
            .notNull(),
        checksum: text('checksum'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        error: text('error'),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_volume_snapshot_operations_idempotency_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.kind,
                table.idempotencyKey
            )
            .where(sql`${table.idempotencyKey} IS NOT NULL`),
        index(
            'runtime_app_volume_snapshot_operations_org_service_volume_idx'
        ).on(table.organizationId, table.serviceId, table.volumeName),
        index('runtime_app_volume_snapshot_operations_provider_name_idx').on(
            table.provider,
            table.externalName
        ),
        index('runtime_app_volume_snapshot_operations_status_created_idx').on(
            table.status,
            table.createdAt
        ),
        check(
            'runtime_app_volume_snapshot_operations_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'runtime_app_volume_snapshot_operations_kind_check',
            sql`${table.kind} IN ('backup', 'restore', 'delete', 'status')`
        ),
        check(
            'runtime_app_volume_snapshot_operations_status_check',
            sql`${table.status} IN ('pending', 'running', 'ready', 'failed', 'refused')`
        ),
        check(
            'runtime_app_volume_snapshot_operations_size_bytes_check',
            sql`${table.sizeBytes} >= 0`
        ),
        check(
            'runtime_app_volume_snapshot_operations_volume_name_check',
            sql`char_length(${table.volumeName}) BETWEEN 1 AND 255`
        ),
        check(
            'runtime_app_volume_snapshot_operations_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
    ]
)

export type RuntimeAppVolumeSnapshotOperationRow =
    typeof runtimeAppVolumeSnapshotOperations.$inferSelect
export type RuntimeAppVolumeSnapshotOperationInsert =
    typeof runtimeAppVolumeSnapshotOperations.$inferInsert
