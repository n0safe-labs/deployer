import {
    index,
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
 * THE CONFIG REVISION LEDGER (FEAT-160, PROJ-029).
 *
 * One row per config change: a git commit that was applied (`source: 'git'`),
 * or a dashboard mutation recorded by svc-project (`source: 'dashboard'`, PROJ-029).
 * A dashboard row carries the resource it belongs to and a REDACTED canonical
 * snapshot of its config, which is what `diff` compares and `rollback` restores.
 * Append-only — a rollback writes a NEW row naming the revision it re-applied,
 * so the history never rewrites itself.
 *
 * ── WHY GIT COLUMNS ARE NULLABLE ────────────────────────────────────────────
 * A dashboard edit has no commit, no author signature and no plan; those columns
 * describe the git path only. `snapshot_hash` is the dashboard path's identity:
 * hash of the redacted snapshot, so an unchanged config yields an unchanged hash.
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

/** Which writer produced the row: a git apply, or a dashboard mutation. */
export const configRevisionSourceEnum = pgEnum('config_revision_source', [
    'git',
    'dashboard',
])

/** The aggregate a dashboard revision snapshots. */
export const configRevisionResourceTypeEnum = pgEnum(
    'config_revision_resource_type',
    ['project', 'service', 'environment']
)

export const configRevisions = pgTable(
    'config_revisions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** `git` for FEAT-160 applies, `dashboard` for PROJ-029 mutations. */
        source: configRevisionSourceEnum('source').notNull().default('git'),
        /** Null on a git row (a commit spans many resources). */
        resourceType: configRevisionResourceTypeEnum('resource_type'),
        resourceId: uuid('resource_id'),
        /**
         * The dashboard revision's canonical, REDACTED config snapshot. A secret
         * value is stored as `redacted:sha256:<hash>` so the diff can say "this
         * changed" and the rollback can leave the live secret alone.
         */
        snapshot: jsonb('snapshot').$type<Record<string, unknown>>(),
        /** Hash of {@link snapshot}: a cheap "did anything move" fingerprint. */
        snapshotHash: text('snapshot_hash'),
        /** The revision this one was recorded from (diff/rollback chain). */
        parentRevisionId: uuid('parent_revision_id'),
        /** The applied commit (git rows only). */
        commitSha: text('commit_sha'),
        /** Parent shas at apply time (merge commits have more than one). */
        parents: jsonb('parents').$type<string[]>().notNull().default([]),
        authorName: text('author_name'),
        authorEmail: text('author_email'),
        /**
         * The trust decision taken at apply time: which rule accepted the
         * commit and, for a signature, the signer. Recorded because the
         * trusted-signer list can change later; the refusal must stay explainable.
         */
        signature: jsonb('signature').$type<{
            status: 'trusted' | 'untrusted'
            via: 'signature' | 'author' | 'open' | null
            signerFingerprint: string | null
        }>(),
        operation: configRevisionOperationEnum('operation')
            .notNull()
            .default('apply'),
        /** For a rollback: the commit (or revision id) rolled back TO. */
        rollbackOf: text('rollback_of'),
        expectedPlanHash: text('expected_plan_hash'),
        actualPlanHash: text('actual_plan_hash'),
        /** The plan itself, so history can explain a revision without git. */
        plan: jsonb('plan').$type<Record<string, unknown>>(),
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
         * no-op and must not add a second history entry. Dashboard rows have a
         * null `commit_sha`, and Postgres keeps NULLs distinct, so they never
         * collide here.
         */
        uniqueIndex('config_revisions_commit_plan_idx').on(
            table.commitSha,
            table.actualPlanHash
        ),
        /** The history of one resource, newest first. */
        index('config_revisions_resource_idx').on(
            table.resourceType,
            table.resourceId,
            table.appliedAt
        ),
    ]
)

export type ConfigRevisionRow = typeof configRevisions.$inferSelect
export type ConfigRevisionInsert = typeof configRevisions.$inferInsert
