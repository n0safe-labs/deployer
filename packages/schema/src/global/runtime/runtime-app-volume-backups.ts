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
 * H03: runtime-app volume backup artifacts and the append-only
 * backup/restore/delete/drill run ledger. No secret values, credentials or
 * artifact payloads are stored here.
 */

export type RuntimeAppVolumeBackupProvider =
    'local' | 'docker' | 'kubernetes' | 'nomad' | 's3'
export type RuntimeAppVolumeBackupDestination = 'local' | 's3'
export type RuntimeAppVolumeBackupStatus =
    'pending' | 'running' | 'ready' | 'failed'
export type RuntimeAppVolumeBackupCompression = 'none' | 'gzip' | 'zstd'
export type RuntimeAppVolumeBackupRunKind =
    'backup' | 'restore' | 'delete' | 'drill'
export type RuntimeAppVolumeBackupRunStatus =
    'pending' | 'running' | 'succeeded' | 'failed' | 'refused'

export const runtimeAppVolumeBackups = pgTable(
    'runtime_app_volume_backups',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        environmentId: uuid('environment_id').notNull(),
        environment: text('environment').notNull(),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        volumeName: text('volume_name').notNull(),
        provider: text('provider')
            .$type<RuntimeAppVolumeBackupProvider>()
            .notNull(),
        destination: text('destination')
            .$type<RuntimeAppVolumeBackupDestination>()
            .default('local')
            .notNull(),
        status: text('status')
            .$type<RuntimeAppVolumeBackupStatus>()
            .default('pending')
            .notNull(),
        sizeBytes: bigint('size_bytes', { mode: 'number' })
            .default(0)
            .notNull(),
        checksum: text('checksum'),
        compression: text('compression')
            .$type<RuntimeAppVolumeBackupCompression>()
            .default('gzip')
            .notNull(),
        storageLocation: text('storage_location').notNull(),
        credentialRef: text('credential_ref'),
        manifest: jsonb('manifest')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        error: text('error'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
    },
    (table) => [
        index(
            'runtime_app_volume_backups_org_service_deployment_created_idx'
        ).on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.createdAt.desc()
        ),
        index('runtime_app_volume_backups_service_volume_idx').on(
            table.serviceId,
            table.volumeName
        ),
        index('runtime_app_volume_backups_status_idx').on(table.status),
        check(
            'runtime_app_volume_backups_provider_check',
            sql`${table.provider} IN ('local', 'docker', 'kubernetes', 'nomad', 's3')`
        ),
        check(
            'runtime_app_volume_backups_destination_check',
            sql`${table.destination} IN ('local', 's3')`
        ),
        check(
            'runtime_app_volume_backups_status_check',
            sql`${table.status} IN ('pending', 'running', 'ready', 'failed')`
        ),
        check(
            'runtime_app_volume_backups_size_bytes_check',
            sql`${table.sizeBytes} >= 0`
        ),
        check(
            'runtime_app_volume_backups_compression_check',
            sql`${table.compression} IN ('none', 'gzip', 'zstd')`
        ),
        check(
            'runtime_app_volume_backups_manifest_check',
            sql`jsonb_typeof(${table.manifest}) = 'object'`
        ),
        check(
            'runtime_app_volume_backups_volume_name_check',
            sql`char_length(${table.volumeName}) BETWEEN 1 AND 255`
        ),
    ]
)

export const runtimeAppVolumeBackupRuns = pgTable(
    'runtime_app_volume_backup_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        backupId: uuid('backup_id').references(
            () => runtimeAppVolumeBackups.id,
            { onDelete: 'set null' }
        ),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        volumeName: text('volume_name').notNull(),
        kind: text('kind').$type<RuntimeAppVolumeBackupRunKind>().notNull(),
        status: text('status')
            .$type<RuntimeAppVolumeBackupRunStatus>()
            .default('running')
            .notNull(),
        idempotencyKey: text('idempotency_key'),
        requestHash: text('request_hash'),
        provider: text('provider'),
        destination: text('destination'),
        checksum: text('checksum'),
        error: text('error'),
        detail: jsonb('detail')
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
    },
    (table) => [
        index('runtime_app_volume_backup_runs_backup_idx').on(table.backupId),
        index('runtime_app_volume_backup_runs_scope_created_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.createdAt.desc()
        ),
        uniqueIndex('runtime_app_volume_backup_runs_idempotency_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.kind,
                table.idempotencyKey
            )
            .where(sql`${table.idempotencyKey} IS NOT NULL`),
        check(
            'runtime_app_volume_backup_runs_kind_check',
            sql`${table.kind} IN ('backup', 'restore', 'delete', 'drill')`
        ),
        check(
            'runtime_app_volume_backup_runs_status_check',
            sql`${table.status} IN ('pending', 'running', 'succeeded', 'failed', 'refused')`
        ),
        check(
            'runtime_app_volume_backup_runs_detail_check',
            sql`jsonb_typeof(${table.detail}) = 'object'`
        ),
    ]
)

export type RuntimeAppVolumeBackupRow =
    typeof runtimeAppVolumeBackups.$inferSelect
export type RuntimeAppVolumeBackupInsert =
    typeof runtimeAppVolumeBackups.$inferInsert
export type RuntimeAppVolumeBackupRunRow =
    typeof runtimeAppVolumeBackupRuns.$inferSelect
export type RuntimeAppVolumeBackupRunInsert =
    typeof runtimeAppVolumeBackupRuns.$inferInsert
