import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * The control plane's durable mirror of an upgrade run (C04).
 *
 * ── WHY A SECOND JOURNAL WHEN THE ORCHESTRATOR HAS ONE ──────────────────────
 * The orchestrator's journal lives in the node's SQLite on the machine it was
 * started from. It is the executor's memory: it survives the container swap and
 * is what `apply`/`rollback` validate against. It is not historical evidence —
 * it keeps one row per plan and overwrites its single status column as the run
 * advances.
 *
 * This table is the control plane's record across plans: one row per plan, the
 * observed step states, the preflight that allowed it, and the terminal state.
 * The orchestrator platform host writes it through its platform-table internal
 * contract, so the console can answer "what happened last time" after the
 * orchestrator journal has moved on, and a failed run cannot silently look
 * like an idle node.
 *
 * ── WHAT IT MUST NOT DO ─────────────────────────────────────────────────────
 * It never decides that an upgrade succeeded. The status stored here is copied
 * from the orchestrator's answer; when the orchestrator reports a failure the
 * row says `failed` even if an earlier step looked healthy.
 */

export type UpgradeRunStatus =
    | 'planned'
    | 'backup_verified'
    | 'orchestrator_replaced'
    | 'tier_rolling'
    | 'agent_rolling'
    | 'succeeded'
    | 'rolled_back'
    | 'failed'

export type UpgradeRunChannel = 'stable' | 'canary'
export type UpgradeRunImageSource = 'registry' | 'local-build'
export type UpgradeRunStepId =
    | 'planned'
    | 'backup_verified'
    | 'orchestrator_replaced'
    | 'tier_rolling'
    | 'agent_rolling'
    | 'succeeded'
export type UpgradeRunPreflightCheckId =
    | 'version'
    | 'migrations'
    | 'images'
    | 'disk'

/** One ordered step, as the BFF observed it. */
export type UpgradeRunStepRecord = {
    readonly id: UpgradeRunStepId
    readonly label: string
    readonly state:
        'pending' | 'active' | 'done' | 'failed' | 'skipped' | 'unknown'
    readonly detail: string | null
    readonly startedAt: string | null
    readonly finishedAt: string | null
}

/** One preflight check, persisted so the screen can show what was known. */
export type UpgradeRunPreflightCheckRecord = {
    readonly id: UpgradeRunPreflightCheckId
    readonly label: string
    readonly outcome: 'ok' | 'failed' | 'unknown'
    readonly detail: string
    readonly fix: string | null
}

export type UpgradeRunPreflightRecord = {
    readonly ready: boolean
    readonly currentVersion: string | null
    readonly targetVersion: string | null
    readonly checks: readonly UpgradeRunPreflightCheckRecord[]
    readonly checkedAt: string
}

export const upgradeRuns = pgTable(
    'upgrade_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The orchestrator plan id; one row per plan. */
        planId: text('plan_id').notNull().unique(),
        /** The operation id issued by begin; null until begin. */
        operationId: text('operation_id').unique(),
        status: text('status').$type<UpgradeRunStatus>().notNull(),
        /**
         * Null when the run was started outside the console (the CLI's
         * orchestrator path) and no channel was recorded. Unknown is a real
         * answer; naming `stable` would be an invention.
         */
        channel: text('channel').$type<UpgradeRunChannel>(),
        currentVersion: text('current_version'),
        targetVersion: text('target_version').notNull(),
        /** Null for a run observed through status rather than planned here. */
        imageSource: text('image_source').$type<UpgradeRunImageSource>(),
        /** The preflight computed before the plan was accepted. */
        preflight: jsonb('preflight')
            .$type<UpgradeRunPreflightRecord>()
            .notNull(),
        /** Ordered progress, written after every observed transition. */
        steps: jsonb('steps')
            .$type<readonly UpgradeRunStepRecord[]>()
            .notNull(),
        /**
         * The platform backup taken before begin, once it completed. Null means
         * no verified pre-upgrade backup is recorded for this run; the console
         * must not present the run as backup-protected.
         */
        backupId: uuid('backup_id'),
        backupVerifiedAt: timestamp('backup_verified_at', {
            withTimezone: true,
        }),
        /** What begin/apply this plan has had; a retry increments it. */
        attempts: integer('attempts').notNull().default(1),
        /** The orchestrator's detail sentence, copied verbatim. */
        detail: text('detail'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        check(
            'upgrade_runs_status_check',
            sql`${table.status} IN ('planned','backup_verified','orchestrator_replaced','tier_rolling','agent_rolling','succeeded','rolled_back','failed')`
        ),
        check(
            'upgrade_runs_channel_check',
            sql`${table.channel} IS NULL OR ${table.channel} IN ('stable','canary')`
        ),
        check(
            'upgrade_runs_image_source_check',
            sql`${table.imageSource} IS NULL OR ${table.imageSource} IN ('registry','local-build')`
        ),
        index('upgrade_runs_status_updated_idx').on(
            table.status,
            table.updatedAt.desc()
        ),
        index('upgrade_runs_target_idx').on(
            table.targetVersion,
            table.createdAt.desc()
        ),
    ]
)

export type UpgradeRunRow = typeof upgradeRuns.$inferSelect
export type UpgradeRunInsert = typeof upgradeRuns.$inferInsert
