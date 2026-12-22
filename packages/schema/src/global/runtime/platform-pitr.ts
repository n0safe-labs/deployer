import {
    bigint,
    boolean,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Platform/global Postgres PITR ledger (I05-4, design 44).
 *
 * Separate from `database_*_pitr` tables, which are keyed by `managed_databases`:
 * this set belongs to the ONE platform database and has no tenant/database FK.
 * A base backup + contiguous WAL range is the recovery unit; every restore
 * request, verification, cutover and refusal is persisted here.
 */

export const platformPitrConfig = pgTable(
    'platform_pitr_config',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The singleton row key; only `default` is valid. */
        configKey: text('config_key').notNull().default('default'),
        enabled: boolean('enabled').notNull().default(false),
        /** disabled | active | degraded | failed */
        status: text('status')
            .$type<'disabled' | 'active' | 'degraded' | 'failed'>()
            .notNull()
            .default('disabled'),
        /** The named volume mounted at /wal-archive; never the live data volume. */
        archiveVolume: text('archive_volume')
            .notNull()
            .default('deployer-platform-pitr-wal'),
        /** A label for the copy target; never a credential URI. */
        archiveDestination: text('archive_destination')
            .notNull()
            .default('local-volume'),
        baseIntervalSeconds: integer('base_interval_seconds')
            .notNull()
            .default(86_400),
        baseRetentionDays: integer('base_retention_days').notNull().default(7),
        walRetentionDays: integer('wal_retention_days').notNull().default(7),
        lastArchiveAt: timestamp('last_archive_at', { withTimezone: true }),
        /** A safe sentence naming the last archive failure; never a password. */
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
        uniqueIndex('platform_pitr_config_key_uidx').on(table.configKey),
    ]
)

export const platformBaseBackups = pgTable(
    'platform_base_backups',
    {
        id: uuid('id').primaryKey().defaultRandom(),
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
        /** SHA-256 (hex) of the base archive when recorded. */
        checksum: text('checksum'),
        sizeBytes: bigint('size_bytes', { mode: 'number' })
            .notNull()
            .default(0),
        firstWalSegment: text('first_wal_segment'),
        lastWalSegment: text('last_wal_segment'),
        /** A safe sentence; no credential is ever stored here. */
        error: text('error'),
        prunedAt: timestamp('pruned_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('platform_base_backups_storage_uidx').on(table.storageKey),
        index('platform_base_backups_started_idx').on(table.startedAt),
    ]
)

export const platformWalSegments = pgTable(
    'platform_wal_segments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        timeline: integer('timeline').notNull(),
        /** The 24-hex Postgres WAL file name; also its archive reference. */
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
        uniqueIndex('platform_wal_segments_timeline_segment_uidx').on(
            table.timeline,
            table.segment
        ),
        index('platform_wal_segments_archived_idx').on(table.archivedAt),
    ]
)

export const platformRestorePoints = pgTable(
    'platform_restore_points',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** planned | verified | completed | failed | rolled_back */
        status: text('status')
            .$type<
                'planned' | 'verified' | 'completed' | 'failed' | 'rolled_back'
            >()
            .notNull()
            .default('planned'),
        targetTime: timestamp('target_time', {
            withTimezone: true,
        }).notNull(),
        baseBackupId: uuid('base_backup_id').references(
            () => platformBaseBackups.id,
            { onDelete: 'set null' }
        ),
        /** Resolved dry-run plan, verification result and cutover result. */
        plan: jsonb('plan').$type<Record<string, unknown> | null>(),
        verification: jsonb('verification').$type<Record<
            string,
            unknown
        > | null>(),
        cutover: jsonb('cutover').$type<Record<string, unknown> | null>(),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalManualPath: text('refusal_manual_path'),
        refusalReason: text('refusal_reason'),
        recoveredVolume: text('recovered_volume'),
        previousVolume: text('previous_volume'),
        timeline: integer('timeline'),
        systemIdentifier: text('system_identifier'),
        actor: text('actor'),
        confirmedBy: text('confirmed_by'),
        requestedAt: timestamp('requested_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        verifiedAt: timestamp('verified_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        rolledBackAt: timestamp('rolled_back_at', { withTimezone: true }),
        error: text('error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('platform_restore_points_requested_idx').on(table.requestedAt),
        index('platform_restore_points_status_idx').on(table.status),
    ]
)

export const platformPitrEvents = pgTable(
    'platform_pitr_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** configure | archive_sync | retention | plan | verify | cutover */
        kind: text('kind')
            .$type<
                | 'configure'
                | 'archive_sync'
                | 'retention'
                | 'plan'
                | 'verify'
                | 'cutover'
            >()
            .notNull(),
        /** succeeded | refused | failed */
        outcome: text('outcome')
            .$type<'succeeded' | 'refused' | 'failed'>()
            .notNull(),
        actor: text('actor'),
        restorePointId: uuid('restore_point_id').references(
            () => platformRestorePoints.id,
            { onDelete: 'set null' }
        ),
        message: text('message').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('platform_pitr_events_created_idx').on(table.createdAt),
        index('platform_pitr_events_restore_idx').on(table.restorePointId),
    ]
)
