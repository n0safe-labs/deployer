import {
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '@deployer/nest-schema/global/identity/auth'

/**
 * THE CONFIG REVISION LEDGER (FEAT-160).
 *
 * One row per APPLIED git commit: what was applied, who applied it, the plan
 * the caller approved, and the plan recomputed at apply time. Append-only —
 * a rollback writes a NEW row naming the commit it re-applied, so the history
 * never rewrites itself.
 *
 * ── WHY BOTH HASHES ─────────────────────────────────────────────────────────
 * `expected_plan_hash` is what the caller approved; `actual_plan_hash` is what
 * `apply` recomputed. They differ exactly when the plan went stale (HEAD moved,
 * a concurrent write changed live state). Refusing that difference is the
 * "apply with a dirty plan" rule; keeping both makes the refusal auditable
 * afterwards instead of only at request time.
 *
 * ── WHY NO FK TO A COMMIT TABLE ─────────────────────────────────────────────
 * The commit lives in git, not in Postgres. A row whose commit was garbage-
 * collected is still a true record of what this platform did; a foreign key
 * would either forbid that or demand a mirror of git history in SQL.
 */
export const configRevisionOperationEnum = pgEnum('config_revision_operation', [
    'apply',
    'rollback',
])

export const configRevisions = pgTable(
    'config_revisions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The applied commit. */
        commitSha: text('commit_sha').notNull(),
        /** Parent shas at apply time (merge commits have more than one). */
        parents: jsonb('parents').$type<string[]>().notNull().default([]),
        authorName: text('author_name').notNull(),
        authorEmail: text('author_email').notNull(),
        /**
         * The trust decision taken at apply time: which rule accepted the
         * commit and, for a signature, the signer. Recorded because the
         * trusted-signer list can change later; the refusal must stay explainable.
         */
        signature: jsonb('signature')
            .$type<{
                status: 'trusted' | 'untrusted'
                via: 'signature' | 'author' | 'open' | null
                signerFingerprint: string | null
            }>()
            .notNull(),
        operation: configRevisionOperationEnum('operation')
            .notNull()
            .default('apply'),
        /** For a rollback: the commit that is being rolled back TO. */
        rollbackOf: text('rollback_of'),
        expectedPlanHash: text('expected_plan_hash').notNull(),
        actualPlanHash: text('actual_plan_hash').notNull(),
        /** The plan itself, so history can explain a revision without git. */
        plan: jsonb('plan').$type<Record<string, unknown>>().notNull(),
        appliedBy: text('applied_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        appliedAt: timestamp('applied_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        /**
         * Idempotency key: re-applying the same commit with the same plan is a
         * no-op and must not add a second history entry.
         */
        uniqueIndex('config_revisions_commit_plan_idx').on(
            table.commitSha,
            table.actualPlanHash
        ),
    ]
)

export type ConfigRevisionRow = typeof configRevisions.$inferSelect
export type ConfigRevisionInsert = typeof configRevisions.$inferInsert
