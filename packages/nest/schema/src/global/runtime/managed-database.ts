import {
    bigint,
    boolean,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * Managed databases (FEAT-006) and their backups (FEAT-012).
 *
 * A managed database is a first-class row beside the `services` row it belongs
 * to: the service is what the UI lists, this table is what the runtime
 * provisions (engine, volume, credentials). The password is stored through the
 * `encryptedText` codec, so it is never plaintext in a row.
 */
export const managedDatabaseEngineEnum = pgEnum('managed_database_engine', [
    'postgres',
    'mysql',
    'mariadb',
    'mongodb',
    'redis',
])

export const managedDatabaseStatusEnum = pgEnum('managed_database_status', [
    'provisioning',
    'running',
    'stopped',
    'failed',
    'removing',
])

export const managedDatabases = pgTable(
    'managed_databases',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        engine: managedDatabaseEngineEnum('engine').notNull(),
        image: text('image').notNull(),
        port: integer('port').notNull(),
        databaseName: text('database_name').notNull(),
        username: text('username').notNull(),
        /** Sealed by the `encryptedText` codec; never selected into list DTOs. */
        password: encryptedText('password').notNull(),
        volumeName: text('volume_name').notNull(),
        status: managedDatabaseStatusEnum('status')
            .notNull()
            .default('provisioning'),
        /** `null` = internal only. A published port always expires. */
        publicPort: integer('public_port'),
        publicPortExpiresAt: timestamp('public_port_expires_at'),
        metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex('managed_databases_service_uidx').on(table.serviceId),
        uniqueIndex('managed_databases_volume_uidx').on(table.volumeName),
    ]
)

export const backupExecutionStatusEnum = pgEnum('backup_execution_status', [
    'running',
    'succeeded',
    'failed',
])

export const databaseBackupSchedules = pgTable('database_backup_schedules', {
    id: uuid('id').primaryKey().defaultRandom(),
    databaseId: uuid('database_id')
        .notNull()
        .references(() => managedDatabases.id, { onDelete: 'cascade' }),
    /** Cron expression (5 fields); the sweeper evaluates it once a minute. */
    cron: text('cron').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    /** Retention in three dimensions: keep at most N, for at most D days, under S bytes. 0 = unset. */
    retentionCount: integer('retention_count').notNull().default(7),
    retentionDays: integer('retention_days').notNull().default(0),
    maxStorageBytes: bigint('max_storage_bytes', { mode: 'number' })
        .notNull()
        .default(0),
    /** Only the local encrypted destination ships today (FEAT-011 owns S3). */
    destination: text('destination').notNull().default('local'),
    lastRunAt: timestamp('last_run_at'),
    nextRunAt: timestamp('next_run_at'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const databaseBackupExecutions = pgTable(
    'database_backup_executions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        scheduleId: uuid('schedule_id').references(
            () => databaseBackupSchedules.id,
            { onDelete: 'set null' }
        ),
        status: backupExecutionStatusEnum('status')
            .notNull()
            .default('running'),
        startedAt: timestamp('started_at').defaultNow().notNull(),
        finishedAt: timestamp('finished_at'),
        /** Bytes of the ENCRYPTED artifact. */
        sizeBytes: bigint('size_bytes', { mode: 'number' })
            .notNull()
            .default(0),
        /** Encrypted artifact path, relative to the backup root. */
        storageKey: text('storage_key'),
        /** SHA-256 (hex) of the encrypted artifact; re-checked before a restore. */
        checksum: text('checksum'),
        encryption: text('encryption').notNull().default('aes-256-gcm'),
        error: text('error'),
        /** Artifacts this run pruned by the retention policy. */
        prunedCount: integer('pruned_count').notNull().default(0),
        createdAt: timestamp('created_at').defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex('database_backup_executions_schedule_started_uidx').on(
            table.scheduleId,
            table.startedAt
        ),
    ]
)
