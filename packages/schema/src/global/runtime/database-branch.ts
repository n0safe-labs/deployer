import { sql } from 'drizzle-orm'
import {
    bigint,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Managed-database branches (B06).
 *
 * A branch is a REAL logical database on its source managed Postgres instance.
 * `source_database_id` is a SEMANTIC reference to `managed_databases.id`: the
 * runtime owns both tables, but a branch's history must outlive a source row
 * that is being removed (its teardown then reports the missing source instead
 * of cascading the evidence away).
 *
 * No credential lives here. `database_name` is the generated name the runtime
 * derived from `name`; delete re-derives it and refuses to drop anything else.
 * `metadata` carries non-secret ownership (`owner` = preview run id, `preview`,
 * `cloneOfBranchId`) so a preview teardown can select only its own branches.
 */
export const databaseBranches = pgTable(
    'database_branches',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id').notNull(),
        /** Semantic reference to `managed_databases.id`; deliberately no FK. */
        sourceDatabaseId: uuid('source_database_id').notNull(),
        /** Display name: `<source>-<suffix>`, lowercase, ≤63 characters. */
        name: text('name').notNull(),
        /** The safe Postgres database name this row created. */
        databaseName: text('database_name').notNull(),
        /** live | backup | pitr */
        mode: text('mode').notNull(),
        /** The source engine the branch was created on (persisted evidence). */
        engine: text('engine')
            .$type<'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'>()
            .notNull()
            .default('postgres'),
        /**
         * creating | restoring | ready | failed | expiring | expired | deleting |
         * deleted. `ready` is only written after the restore exited 0 and the
         * target database was verified.
         */
        status: text('status').notNull().default('creating'),
        /** The completed backup execution a `backup` branch restored. */
        sourceBackupExecutionId: uuid('source_backup_execution_id'),
        /** The requested PITR instant; a PITR branch is refused today. */
        pitrTargetAt: timestamp('pitr_target_at', { withTimezone: true }),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        /** `pg_database_size` after a successful restore; null when unknown. */
        sizeBytes: bigint('size_bytes', { mode: 'number' }),
        /** A safe, bounded sentence; never a credential or dump content. */
        lastError: text('last_error'),
        createdBy: text('created_by'),
        /** Non-secret ownership and clone metadata. */
        metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
    },
    (table) => [
        // A name is unique per source until the row is deleted: a deleted branch's
        // name may be reused, while its history row stays visible.
        uniqueIndex('database_branches_source_name_uidx')
            .on(table.sourceDatabaseId, table.name)
            .where(sql`${table.deletedAt} is null`),
        index('database_branches_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        index('database_branches_project_source_idx').on(
            table.projectId,
            table.sourceDatabaseId
        ),
    ]
)
