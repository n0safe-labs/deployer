import {
    bigint,
    boolean,
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'
import { projects, services } from '../project/deployment'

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
        /**
         * The last applied resize (C08). Null = never resized, so the service
         * runs with the engine image's own limits. A resize writes both together.
         */
        cpuLimitMillicores: integer('cpu_limit_millicores'),
        memoryLimitMb: integer('memory_limit_mb'),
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
    /** `local` or `s3`: the schedule's offsite-copy destination (F09). */
    destination: text('destination').notNull().default('local'),
    lastRunAt: timestamp('last_run_at'),
    nextRunAt: timestamp('next_run_at'),
    /** Paused schedules keep their config but are skipped by the due sweep. */
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    pausedBy: text('paused_by'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

/**
 * Local audit trail for backup schedule changes (F09): create/update/pause/
 * resume/delete. A deleted schedule sets `schedule_id` to null while the
 * snapshot columns keep the history readable.
 */
export const databaseBackupScheduleEvents = pgTable(
    'database_backup_schedule_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id').references(
            () => databaseBackupSchedules.id,
            { onDelete: 'set null' }
        ),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        cron: text('cron').notNull(),
        kind: text('kind')
            .$type<'created' | 'updated' | 'paused' | 'resumed' | 'deleted'>()
            .notNull(),
        actor: text('actor'),
        /** A safe sentence; never a credential or artifact payload. */
        summary: text('summary').notNull(),
        changes: jsonb('changes').$type<Record<string, unknown> | null>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('database_backup_schedule_events_database_created_idx').on(
            table.databaseId,
            table.createdAt
        ),
    ]
)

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
        /** `local` or `s3`: whether this run also targeted the offsite copy. */
        destination: text('destination')
            .$type<'local' | 's3'>()
            .notNull()
            .default('local'),
        /** Primary offsite copy state; null when no copy was attempted. */
        remote: jsonb('remote').$type<Record<string, unknown> | null>(),
        /** Optional secondary offsite copy state. */
        secondary: jsonb('secondary').$type<Record<string, unknown> | null>(),
        encryption: text('encryption').notNull().default('aes-256-gcm'),
        error: text('error'),
        /** Artifacts this run pruned by the retention policy. */
        prunedCount: integer('pruned_count').notNull().default(0),
        /**
         * The newest restore drill for this artifact: status, scratch database,
         * table/row probes and a safe sentence. The result is written even when
         * the drill fails, so the history can surface the failure.
         */
        drill: jsonb('drill').$type<Record<string, unknown> | null>(),
        createdAt: timestamp('created_at').defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex('database_backup_executions_schedule_started_uidx').on(
            table.scheduleId,
            table.startedAt
        ),
    ]
)

// ─── Point-in-time recovery (design 44, phases 1–2) ─────────────────────────
//
// PITR is DELIBERATELY SEPARATE from the snapshot tables above. A snapshot is a
// logical dump; a base backup plus a WAL range is a timeline. Mixing them would
// let a restore treat a dump as a base and silently restore an unrelated point.
//
// None of these tables stores a database credential. The archive destination is
// a LABEL (`local-volume`), and a WAL segment's name is its own archive
// reference: `/wal-archive/<segment>`.

export const databasePitrConfig = pgTable(
    'database_pitr_config',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        enabled: boolean('enabled').notNull().default(false),
        /** disabled | active | degraded | failed */
        status: text('status')
            .$type<'disabled' | 'active' | 'degraded' | 'failed'>()
            .notNull()
            .default('disabled'),
        /** The named volume mounted at /wal-archive; never the data volume. */
        archiveVolume: text('archive_volume').notNull(),
        /** A label for the copy target. Never a URL with credentials. */
        archiveDestination: text('archive_destination')
            .notNull()
            .default('local-volume'),
        baseIntervalSeconds: integer('base_interval_seconds')
            .notNull()
            .default(86_400),
        baseRetentionDays: integer('base_retention_days').notNull().default(7),
        /** The minimum WAL window; required segments are always kept longer. */
        walRetentionDays: integer('wal_retention_days').notNull().default(7),
        lastArchiveAt: timestamp('last_archive_at', { withTimezone: true }),
        /** A safe sentence naming the last archive_command failure. */
        lastArchiveFailure: text('last_archive_failure'),
        lastBaseBackupAt: timestamp('last_base_backup_at', {
            withTimezone: true,
        }),
        lastRestoreAt: timestamp('last_restore_at', { withTimezone: true }),
        oldestRecoverableAt: timestamp('oldest_recoverable_at', {
            withTimezone: true,
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('database_pitr_config_database_uidx').on(table.databaseId),
    ]
)

export const databaseBaseBackups = pgTable(
    'database_base_backups',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        /** running | completed | failed | pruned */
        status: text('status')
            .$type<'running' | 'completed' | 'failed' | 'pruned'>()
            .notNull()
            .default('running'),
        timeline: integer('timeline'),
        systemIdentifier: text('system_identifier'),
        postgresVersion: text('postgres_version'),
        startLsn: text('start_lsn'),
        stopLsn: text('stop_lsn'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        stoppedAt: timestamp('stopped_at', { withTimezone: true }),
        /** Path relative to the archive root: `base/<uuid>`. */
        storageKey: text('storage_key').notNull(),
        archiveVolume: text('archive_volume').notNull(),
        /** SHA-256 (hex) of the base.tar.gz archive. */
        checksum: text('checksum'),
        sizeBytes: bigint('size_bytes', { mode: 'number' })
            .notNull()
            .default(0),
        /** The first/last WAL segment the manifest says this base needs. */
        firstWalSegment: text('first_wal_segment'),
        lastWalSegment: text('last_wal_segment'),
        /** A safe sentence; the database password never appears here. */
        error: text('error'),
        prunedAt: timestamp('pruned_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('database_base_backups_storage_uidx').on(
            table.databaseId,
            table.storageKey
        ),
        index('database_base_backups_database_started_idx').on(
            table.databaseId,
            table.startedAt
        ),
    ]
)

export const databaseWalSegments = pgTable(
    'database_wal_segments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        timeline: integer('timeline').notNull(),
        /** The 24-hex PostgreSQL WAL file name; also its archive reference. */
        segment: text('segment').notNull(),
        startLsn: text('start_lsn').notNull(),
        endLsn: text('end_lsn').notNull(),
        /** archived | missing | pruned */
        status: text('status')
            .$type<'archived' | 'missing' | 'pruned'>()
            .notNull()
            .default('archived'),
        sizeBytes: bigint('size_bytes', { mode: 'number' })
            .notNull()
            .default(0),
        archivedAt: timestamp('archived_at', { withTimezone: true }),
        prunedAt: timestamp('pruned_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('database_wal_segments_timeline_segment_uidx').on(
            table.databaseId,
            table.timeline,
            table.segment
        ),
        index('database_wal_segments_database_archived_idx').on(
            table.databaseId,
            table.archivedAt
        ),
    ]
)

export const databaseRestorePoints = pgTable('database_restore_points', {
    id: uuid('id').primaryKey().defaultRandom(),
    databaseId: uuid('database_id')
        .notNull()
        .references(() => managedDatabases.id, { onDelete: 'cascade' }),
    /** planned | running | completed | failed | rolled_back */
    status: text('status')
        .$type<'planned' | 'running' | 'completed' | 'failed' | 'rolled_back'>()
        .notNull()
        .default('planned'),
    targetTime: timestamp('target_time', { withTimezone: true }).notNull(),
    baseBackupId: uuid('base_backup_id').references(
        () => databaseBaseBackups.id,
        { onDelete: 'set null' }
    ),
    /** The resolved plan, verification result and safe error, as JSON/data. */
    plan: jsonb('plan').$type<Record<string, unknown> | null>(),
    verification: jsonb('verification').$type<Record<string, unknown> | null>(),
    error: text('error'),
    /** Rollback evidence: the scratch volume that became live and the old one kept. */
    recoveredVolume: text('recovered_volume'),
    previousVolume: text('previous_volume'),
    timeline: integer('timeline'),
    systemIdentifier: text('system_identifier'),
    rolledBackAt: timestamp('rolled_back_at', { withTimezone: true }),
    rollbackOfRestorePointId: uuid('rollback_of_restore_point_id'),
    rollbackRequestedBy: text('rollback_requested_by'),
    requestedAt: timestamp('requested_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
        .notNull()
        .defaultNow(),
})

/**
 * The last observed local backup destination state per database. The backup
 * root IS an environment configuration (`DATABASE_BACKUP_DIR`): when it is
 * unset a backup/restore is refused with `backup_destination_not_configured`,
 * and this row records the honest last observation for the API/UI.
 */
export const databaseBackupDestinationStates = pgTable(
    'database_backup_destination_states',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        localConfigured: boolean('local_configured').notNull().default(false),
        /** Safe path label when configured; never a credential. */
        localRoot: text('local_root'),
        reason: text('reason'),
        checkedAt: timestamp('checked_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('database_backup_destination_states_database_uidx').on(
            table.databaseId
        ),
    ]
)

// ─── Streaming replication HA (design 44, phase 4) ──────────────────────────
//
// A replica set is ONE row per managed database, plus one row per member. The
// stable service endpoint is not a separate load balancer: whichever member is
// primary answers the database's existing DNS name, and the old primary is
// stopped before a standby is promoted.
//
// No credential is stored here. The replication role reuses the database's
// existing encrypted password; the HBA file is a non-secret Swarm config.
//
// `lease_epoch` is a fencing token: a promotion must present the epoch it
// acquired, so two supervisors cannot both decide they own the writable role.

export const databaseReplicaSets = pgTable(
    'database_replica_sets',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        /** disabled | single-node | enabling | active | degraded | failed */
        status: text('status')
            .$type<
                | 'disabled'
                | 'single-node'
                | 'enabling'
                | 'active'
                | 'degraded'
                | 'failed'
            >()
            .notNull()
            .default('disabled'),
        /** single-node | replica-set */
        topology: text('topology')
            .$type<'single-node' | 'replica-set'>()
            .notNull()
            .default('single-node'),
        /** The stable DNS name applications use; it follows the writable primary. */
        endpoint: text('endpoint').notNull(),
        /** The desired number of streaming standbys; reconcile converges to it. */
        standbyCount: integer('standby_count').notNull().default(1),
        /** Automatic failover is opt-in; a manual failover always needs confirmation. */
        autoFailover: boolean('auto_failover').notNull().default(false),
        /** The member that may write. A promotion requires this owner and epoch. */
        leaseOwnerMemberId: text('lease_owner_member_id'),
        leaseEpoch: integer('lease_epoch').notNull().default(0),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        primaryMemberId: uuid('primary_member_id'),
        lastFailoverAt: timestamp('last_failover_at', { withTimezone: true }),
        /** A safe sentence naming the last convergence failure. */
        lastError: text('last_error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('database_replica_sets_database_uidx').on(table.databaseId),
        index('database_replica_sets_status_idx').on(table.status),
    ]
)

export const databaseReplicaMembers = pgTable(
    'database_replica_members',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        replicaSetId: uuid('replica_set_id')
            .notNull()
            .references(() => databaseReplicaSets.id, { onDelete: 'cascade' }),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        /** primary | standby */
        role: text('role')
            .$type<'primary' | 'standby'>()
            .notNull()
            .default('standby'),
        /**
         * provisioning | cloning | streaming | lagging | degraded | stopped |
         * promoting | fenced | failed
         */
        status: text('status')
            .$type<
                | 'provisioning'
                | 'cloning'
                | 'streaming'
                | 'lagging'
                | 'degraded'
                | 'stopped'
                | 'promoting'
                | 'fenced'
                | 'failed'
            >()
            .notNull()
            .default('provisioning'),
        /** The Swarm service that runs this member. */
        serviceName: text('service_name').notNull(),
        /** This member's own data volume; members never share a volume. */
        volumeName: text('volume_name').notNull(),
        /** The stable DNS name this member answers to on the database overlay. */
        endpoint: text('endpoint').notNull(),
        /** Pinned Swarm node, so primary and standbys cannot share a host. */
        nodeId: text('node_id'),
        /** The primary's WAL insert position when this member was last observed. */
        lastLsn: text('last_lsn'),
        /** The last WAL position this member has replayed. */
        replayLsn: text('replay_lsn'),
        lagBytes: bigint('lag_bytes', { mode: 'number' }).notNull().default(0),
        lagSeconds: integer('lag_seconds').notNull().default(0),
        /** When the standby's base backup finished; null = not cloned yet. */
        clonedAt: timestamp('cloned_at', { withTimezone: true }),
        leaseEpoch: integer('lease_epoch').notNull().default(0),
        lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('database_replica_members_service_uidx').on(
            table.replicaSetId,
            table.serviceName
        ),
        uniqueIndex('database_replica_members_volume_uidx').on(
            table.replicaSetId,
            table.volumeName
        ),
        index('database_replica_members_database_idx').on(table.databaseId),
    ]
)

/**
 * The local audit trail for an HA lifecycle transition. This is deliberately
 * NOT `platform_audit_events` (that chain is owned by the BFF): an HA event is a
 * row the database domain writes inside the same operation that changed the
 * topology, so a failover cannot succeed without its audit entry being attempted.
 */
export const databaseReplicaSetEvents = pgTable(
    'database_replica_set_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        replicaSetId: uuid('replica_set_id')
            .notNull()
            .references(() => databaseReplicaSets.id, { onDelete: 'cascade' }),
        databaseId: uuid('database_id')
            .notNull()
            .references(() => managedDatabases.id, { onDelete: 'cascade' }),
        /** enable | disable | reconcile | update | failover | promotion | fence | lease_refused | reclone */
        kind: text('kind')
            .$type<
                | 'enable'
                | 'disable'
                | 'reconcile'
                | 'update'
                | 'failover'
                | 'promotion'
                | 'fence'
                | 'lease_refused'
                | 'reclone'
            >()
            .notNull(),
        /** succeeded | refused | failed */
        outcome: text('outcome')
            .$type<'succeeded' | 'refused' | 'failed'>()
            .notNull(),
        actor: text('actor'),
        epoch: integer('epoch').notNull().default(0),
        /** The Postgres timeline the promoted primary started, when readable. */
        timeline: integer('timeline'),
        fromPrimaryMemberId: uuid('from_primary_member_id'),
        toPrimaryMemberId: uuid('to_primary_member_id'),
        dataLossBytes: bigint('data_loss_bytes', { mode: 'number' }),
        /** A safe sentence; never a password, secret or WAL contents. */
        message: text('message').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('database_replica_set_events_database_created_idx').on(
            table.databaseId,
            table.createdAt
        ),
        index('database_replica_set_events_set_created_idx').on(
            table.replicaSetId,
            table.createdAt
        ),
    ]
)
