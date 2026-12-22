import { sql } from 'drizzle-orm'
import {
    type AnyPgColumn,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { organization } from '../identity/organization'

import { projects } from './deployment'

/**
 * Project-wide time machine (I05-5).
 *
 * Two project-owned tables:
 * - `project_config_snapshots` is the immutable, redacted whole-project capture;
 * - `project_config_restore_points` is the durable restore attempt ledger.
 *
 * Snapshots NEVER contain raw secrets: credential leaves and secret env values
 * are stored as `redacted:sha256:<hash>`. Restore keeps those leaves at their
 * live value and reports the skipped paths. Both tables are tenant-scoped by
 * `organization_id` and cascade with the project.
 */
export type ProjectSnapshotSource =
    'manual' | 'scheduled' | 'config_write' | 'restore' | 'pre_restore'

export type ProjectRestorePointStatus =
    'planned' | 'previewed' | 'running' | 'completed' | 'failed' | 'rolled_back'

export const projectConfigSnapshots = pgTable(
    'project_config_snapshots',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        capturedAt: timestamp('captured_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        source: text('source')
            .$type<ProjectSnapshotSource>()
            .notNull()
            .default('manual'),
        /** Canonical redacted whole-project snapshot (see project-snapshot.ts). */
        snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
        snapshotHash: text('snapshot_hash').notNull(),
        parentSnapshotId: uuid('parent_snapshot_id').references(
            (): AnyPgColumn => projectConfigSnapshots.id,
            { onDelete: 'set null' }
        ),
        actorId: text('actor_id'),
        note: text('note'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('project_config_snapshots_org_project_idx').on(
            table.organizationId,
            table.projectId,
            table.capturedAt
        ),
        index('project_config_snapshots_project_captured_idx').on(
            table.projectId,
            table.capturedAt
        ),
        check(
            'project_config_snapshots_source_check',
            sql`${table.source} IN ('manual', 'scheduled', 'config_write', 'restore', 'pre_restore')`
        ),
    ]
)

export const projectConfigRestorePoints = pgTable(
    'project_config_restore_points',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        snapshotId: uuid('snapshot_id')
            .notNull()
            .references(() => projectConfigSnapshots.id, {
                onDelete: 'restrict',
            }),
        preRestoreSnapshotId: uuid('pre_restore_snapshot_id').references(
            () => projectConfigSnapshots.id,
            { onDelete: 'set null' }
        ),
        targetTime: timestamp('target_time', { withTimezone: true }).notNull(),
        status: text('status')
            .$type<ProjectRestorePointStatus>()
            .notNull()
            .default('planned'),
        targetHash: text('target_hash'),
        plan: jsonb('plan').$type<Record<string, unknown> | null>(),
        preview: jsonb('preview').$type<Record<string, unknown> | null>(),
        applied: jsonb('applied').$type<Record<string, unknown> | null>(),
        verification: jsonb('verification').$type<Record<
            string,
            unknown
        > | null>(),
        refusalCode: text('refusal_code'),
        refusalReason: text('refusal_reason'),
        error: text('error'),
        requestedBy: text('requested_by').notNull(),
        confirmedBy: text('confirmed_by'),
        startedAt: timestamp('started_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('project_config_restore_points_org_project_idx').on(
            table.organizationId,
            table.projectId,
            table.createdAt
        ),
        index('project_config_restore_points_project_status_idx').on(
            table.projectId,
            table.status
        ),
        index('project_config_restore_points_snapshot_idx').on(
            table.snapshotId
        ),
        check(
            'project_config_restore_points_status_check',
            sql`${table.status} IN ('planned', 'previewed', 'running', 'completed', 'failed', 'rolled_back')`
        ),
    ]
)

export type ProjectConfigSnapshotRow =
    typeof projectConfigSnapshots.$inferSelect
export type ProjectConfigSnapshotInsert =
    typeof projectConfigSnapshots.$inferInsert
export type ProjectConfigRestorePointRow =
    typeof projectConfigRestorePoints.$inferSelect
export type ProjectConfigRestorePointInsert =
    typeof projectConfigRestorePoints.$inferInsert
