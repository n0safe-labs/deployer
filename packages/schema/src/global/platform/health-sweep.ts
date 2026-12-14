import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'
import { organization } from '../identity/organization'

/**
 * Post-setup health sweep runs (migration 0204).
 *
 * ── WHY EVERY RUN IS A ROW ──────────────────────────────────────────────────
 * A sweep is evidence about a moment: what was probed, what answered, and
 * what fix was offered. Persisting each run lets the onboarding state show
 * the LATEST run without re-probing on every page load, and lets an operator
 * compare "failed at first sign-in, pass after the fix" without trusting
 * either claim from memory.
 *
 * ── WHY `items` IS JSONB ────────────────────────────────────────────────────
 * The five probe verdicts are only ever read as the whole report, and each
 * item carries its own evidence and fix. One document per run keeps the
 * report atomic: a reader never sees three fresh items and two stale ones
 * from the previous run. `overall` is denormalized (and indexed in
 * migration 0205) because "the last failing sweep" is a question asked
 * without reading every report.
 *
 * ── WHY `initiated_by` IS SET NULL ──────────────────────────────────────────
 * The run is audit evidence, not a child of the operator: deleting the
 * account must not delete the record that the sweep ran and what it found.
 */

/** One probe verdict inside a sweep report. */
export type HealthSweepItemStatus = 'pass' | 'fail' | 'unknown'

export type HealthSweepOverall = 'pass' | 'fail' | 'unknown'

export type HealthSweepItemRecord = {
    readonly id: string
    readonly title: string
    readonly status: HealthSweepItemStatus
    readonly evidence: string | null
    readonly fix: {
        readonly label: string
        readonly href: string | null
        readonly command: string | null
    }
}

export const healthSweepRuns = pgTable(
    'health_sweep_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant the sweep was run for; cascade with the tenant. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        /** Who started the run; kept as evidence when the account is deleted. */
        initiatedBy: text('initiated_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        overall: text('overall').$type<HealthSweepOverall>().notNull(),
        /** The five probe items, in probe order; the report is read whole. */
        items: jsonb('items')
            .$type<readonly HealthSweepItemRecord[]>()
            .notNull()
            .default([]),
        startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('health_sweep_runs_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        index('health_sweep_runs_overall_created_idx').on(
            table.overall,
            table.createdAt.desc()
        ),
        index('health_sweep_runs_items_gin_idx').using('gin', table.items),
        check(
            'health_sweep_runs_overall_check',
            sql`${table.overall} IN ('pass', 'fail', 'unknown')`
        ),
        check(
            'health_sweep_runs_finished_check',
            sql`${table.finishedAt} IS NULL OR ${table.finishedAt} >= ${table.startedAt}`
        ),
    ]
)

export type HealthSweepRunRow = typeof healthSweepRuns.$inferSelect
export type HealthSweepRunInsert = typeof healthSweepRuns.$inferInsert
