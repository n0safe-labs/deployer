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

import { user } from '../identity/auth'
import { organization } from '../identity/organization'

/**
 * The guided first project's durable progress (migration 0203).
 *
 * ── WHY ONE ROW PER (ORGANIZATION, USER) ────────────────────────────────────
 * The guide is a first-run experience for the operator who starts it, inside
 * the tenant they are acting in. The unique pair makes a retry an upsert
 * rather than a second, competing guide, and scopes every read by the two
 * facts the session already proved.
 *
 * ── WHY SOFT REFERENCES FOR PROJECT/SERVICE/ENVIRONMENT ─────────────────────
 * Those aggregates are owned by the project tier. This row records what the
 * guide created so a resume reuses it; if an operator deletes the project by
 * hand, the guide row must survive as evidence of what happened (and the
 * resume re-checks the id against the owner before reusing it), not cascade
 * away with the aggregate it merely names.
 *
 * ── WHY `steps` IS JSONB AND THE IDS ARE COLUMNS ────────────────────────────
 * The ids are queried and shown in the state payload's head fields; the
 * per-step states (pending/running/completed/failed/skipped plus the detail
 * sentence) change together with them and are only ever read as a whole, so
 * they travel as one ordered document. `sample_template_ref` is the resolved
 * catalogue reference (`key@version`) the service step installed from, kept
 * so the preview and the record name the same template.
 *
 * ── WHY `completed_at` IS ONLY SET WITH `completed` ─────────────────────────
 * The check in migration 0205 pins the pair: a completed guide carries its
 * completion time, and no other status may claim one. Dismissal is its own
 * timestamp so "never show again" is distinguishable from "finished".
 */

/** The guide lifecycle as the dashboard renders it. */
export type OnboardingProgressStatus =
    'not_started' | 'in_progress' | 'completed' | 'dismissed'

/** One guided step's persisted state, in firing order. */
export type OnboardingStepStatus =
    'pending' | 'running' | 'completed' | 'failed' | 'skipped'

export type OnboardingStepRecord = {
    readonly id: string
    readonly status: OnboardingStepStatus
    readonly detail: string | null
}

export const onboardingProgress = pgTable(
    'onboarding_progress',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary; cascade so a deleted tenant leaves no orphan guide. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        /** The operator whose first run this is. */
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        status: text('status')
            .$type<OnboardingProgressStatus>()
            .notNull()
            .default('not_started'),
        /** Soft reference to the project-tier project this guide created. */
        projectId: uuid('project_id'),
        /** Soft reference to the service the sample step installed. */
        serviceId: uuid('service_id'),
        /** Soft reference to the environment the guide ensured. */
        environmentId: uuid('environment_id'),
        /** The resolved sample template reference, `key@version`. */
        sampleTemplateRef: text('sample_template_ref'),
        /** Ordered per-step states; read and written as one document. */
        steps: jsonb('steps')
            .$type<readonly OnboardingStepRecord[]>()
            .notNull()
            .default([]),
        /** The last typed failure sentence; cleared by the next completed step. */
        lastError: text('last_error'),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
        /** Optimistic concurrency: a write names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('onboarding_progress_org_user_uidx').on(
            table.organizationId,
            table.userId
        ),
        index('onboarding_progress_org_idx').on(table.organizationId),
        index('onboarding_progress_status_updated_idx').on(
            table.status,
            table.updatedAt.desc()
        ),
        index('onboarding_progress_project_idx')
            .on(table.projectId)
            .where(sql`${table.projectId} IS NOT NULL`),
        check(
            'onboarding_progress_status_check',
            sql`${table.status} IN ('not_started', 'in_progress', 'completed', 'dismissed')`
        ),
        check(
            'onboarding_progress_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        check(
            'onboarding_progress_completed_at_check',
            sql`(${table.status} = 'completed' AND ${table.completedAt} IS NOT NULL) OR (${table.status} <> 'completed' AND ${table.completedAt} IS NULL)`
        ),
    ]
)

export type OnboardingProgressRow = typeof onboardingProgress.$inferSelect
export type OnboardingProgressInsert = typeof onboardingProgress.$inferInsert
