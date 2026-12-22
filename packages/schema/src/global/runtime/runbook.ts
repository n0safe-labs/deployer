import { sql } from 'drizzle-orm'
import {
    bigserial,
    boolean,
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

import { services } from '../project/deployment'

/**
 * Executable runbooks.
 *
 * A runbook is CURATED configuration: a trigger and an ordered list of actions.
 * A run is the durable record of ONE execution, written BEFORE the first action
 * so a crash leaves a trace instead of a silently forgotten remediation. An
 * action run is one action's row inside that run; an approval is the gate a run
 * may have to pass first; an event is the append-only audit trail.
 *
 * ── WHY EVERY OUTCOME IS A ROW ──────────────────────────────────────────────
 * A runbook that claims success without evidence is worse than one that fails:
 * an operator acts on the claim. `runbook_action_runs.status` and `outcome` are
 * mandatory for every action the executor touches, including `unsupported`
 * (the adapter has no real path on this engine) and timeouts. The aggregate run
 * status is derived from those rows, never guessed.
 *
 * ── WHY TEXT + CHECK, NOT pgEnum ────────────────────────────────────────────
 * The action and status vocabularies are part of the wire contract and evolve
 * with it; a text column with a named CHECK constraint can be widened by a
 * migration without a type rewrite, and the constraint still refuses a typo.
 */

export const RUNBOOK_TRIGGER_KINDS = [
    'manual',
    'alert',
    'incident',
    'schedule',
    'webhook',
] as const
export type RunbookTriggerKind = (typeof RUNBOOK_TRIGGER_KINDS)[number]

export const RUNBOOK_ACTION_KINDS = [
    'restart',
    'redeploy',
    'scale',
    'rollback',
    'run_command',
    'webhook',
    'approval',
    'wait',
] as const
export type RunbookActionKind = (typeof RUNBOOK_ACTION_KINDS)[number]

export const RUNBOOK_RUN_STATUSES = [
    'pending_approval',
    'queued',
    'running',
    'succeeded',
    'partial',
    'failed',
    'cancelled',
    'dry_run',
] as const
export type RunbookRunStatus = (typeof RUNBOOK_RUN_STATUSES)[number]

export const RUNBOOK_ACTION_RUN_STATUSES = [
    'pending',
    'running',
    'succeeded',
    'failed',
    'skipped',
    'dry_run',
    'unsupported',
] as const
export type RunbookActionRunStatus =
    (typeof RUNBOOK_ACTION_RUN_STATUSES)[number]

export const RUNBOOK_APPROVAL_STATUSES = [
    'pending',
    'approved',
    'rejected',
    'expired',
] as const
export type RunbookApprovalStatus = (typeof RUNBOOK_APPROVAL_STATUSES)[number]

/**
 * The typed outcome every action records. `details` is action-specific and is
 * already redacted/bounded by the executor before it reaches this column.
 */
export type RunbookActionOutcome = {
    readonly status: 'succeeded' | 'failed' | 'unsupported' | 'dry_run'
    readonly kind: RunbookActionKind
    /** One sentence for the run timeline. */
    readonly summary: string
    readonly details: Record<string, unknown>
    readonly error: string | null
    readonly timedOut: boolean
    /** One entry per attempt, in execution order. */
    readonly attempts: readonly {
        readonly attempt: number
        readonly status: 'succeeded' | 'failed' | 'unsupported' | 'dry_run'
        readonly error: string | null
        readonly durationMs: number
    }[]
    readonly startedAt: string
    readonly finishedAt: string
    readonly durationMs: number
}

/** Who asked: a user, or a system component with its source. */
export type RunbookRunActor = {
    readonly userId?: string
    readonly systemActor?: string
    readonly source?: string
    readonly reason?: string
}

/** The schedule trigger's stored shape. Extra keys stay readable for future triggers. */
export type RunbookTriggerConfig = {
    readonly expression?: string
    readonly timezone?: string
    /** Alert/incident dispatchers match a runbook by this key. */
    readonly dedupeKey?: string
    /** Seconds a pending approval stays valid; defaults to one hour. */
    readonly approvalTtlSeconds?: number
    readonly [key: string]: unknown
}

export type RunbookRunSummary = {
    readonly total: number
    readonly succeeded: number
    readonly failed: number
    readonly skipped: number
    readonly unsupported: number
    readonly dryRun: number
    /** The schedule slot this run consumed, ISO-8601; absent for manual runs. */
    readonly scheduledFor?: string
    readonly dedupeKey?: string
}

export const runbooks = pgTable(
    'runbooks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. The repository always stamps and filters it. */
        organizationId: text('organization_id').notNull(),
        /** A project-level book has no service; a service book always has both. */
        projectId: text('project_id'),
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        name: text('name').notNull(),
        description: text('description').notNull().default(''),
        enabled: boolean('enabled').notNull().default(true),
        triggerKind: text('trigger_kind').notNull(),
        /** Schedule: `{ expression, timezone }`. Alert/incident: a match key. */
        triggerConfig: jsonb('trigger_config')
            .$type<RunbookTriggerConfig>()
            .notNull()
            .default({}),
        approvalRequired: boolean('approval_required').notNull().default(false),
        /** User ids allowed to decide a pending approval. Empty = unsatisfiable. */
        approverUserIds: jsonb('approver_user_ids')
            .$type<string[]>()
            .notNull()
            .default([]),
        dryRunDefault: boolean('dry_run_default').notNull().default(false),
        /** Cap on retries PER action; an action may ask for fewer. */
        retryLimit: integer('retry_limit').notNull().default(0),
        /** Default timeout of ONE action; an action may override it. */
        timeoutSeconds: integer('timeout_seconds').notNull().default(300),
        /** Optimistic concurrency for edits from two operators. */
        rowVersion: integer('row_version').notNull().default(1),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('runbooks_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        index('runbooks_project_idx').on(table.projectId),
        index('runbooks_service_idx').on(table.serviceId),
        // The schedule clock reads enabled schedule books only.
        index('runbooks_trigger_enabled_idx').on(
            table.triggerKind,
            table.enabled
        ),
        check(
            'runbooks_trigger_kind_check',
            sql`${table.triggerKind} in ('manual', 'alert', 'incident', 'schedule', 'webhook')`
        ),
        check(
            'runbooks_retry_limit_check',
            sql`${table.retryLimit} >= 0 and ${table.retryLimit} <= 20`
        ),
        check(
            'runbooks_timeout_seconds_check',
            sql`${table.timeoutSeconds} >= 1 and ${table.timeoutSeconds} <= 86400`
        ),
        check('runbooks_row_version_check', sql`${table.rowVersion} >= 1`),
    ]
)

export const runbookActions = pgTable(
    'runbook_actions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runbookId: uuid('runbook_id')
            .notNull()
            .references(() => runbooks.id, { onDelete: 'cascade' }),
        /** 0-based execution order; replaced atomically with the whole list. */
        position: integer('position').notNull(),
        kind: text('kind').notNull(),
        /** Kind-specific, validated before the row is written. May hold secrets. */
        config: jsonb('config')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        /** Continue with the next action when this one fails. */
        continueOnFailure: boolean('continue_on_failure')
            .notNull()
            .default(false),
        /** Retries AFTER the first attempt; capped by the runbook's `retry_limit`. */
        retries: integer('retries').notNull().default(0),
        /** Overrides the runbook's default timeout for this action. */
        timeoutSeconds: integer('timeout_seconds'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('runbook_actions_runbook_position_uq').on(
            table.runbookId,
            table.position
        ),
        check(
            'runbook_actions_kind_check',
            sql`${table.kind} in ('restart', 'redeploy', 'scale', 'rollback', 'run_command', 'webhook', 'approval', 'wait')`
        ),
        check(
            'runbook_actions_retries_check',
            sql`${table.retries} >= 0 and ${table.retries} <= 20`
        ),
        check(
            'runbook_actions_timeout_seconds_check',
            sql`${table.timeoutSeconds} is null or (${table.timeoutSeconds} >= 1 and ${table.timeoutSeconds} <= 86400)`
        ),
        check('runbook_actions_position_check', sql`${table.position} >= 0`),
    ]
)

export const runbookRuns = pgTable(
    'runbook_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runbookId: uuid('runbook_id')
            .notNull()
            .references(() => runbooks.id, { onDelete: 'cascade' }),
        /** Copied at trigger time so a run stays attributable after a move. */
        organizationId: text('organization_id').notNull(),
        status: text('status').notNull().default('queued'),
        trigger: text('trigger').notNull(),
        dryRun: boolean('dry_run').notNull().default(false),
        /** `{ userId }` or `{ systemActor, source, reason }`. */
        actor: jsonb('actor').$type<RunbookRunActor>(),
        /** The approval that released this run, when it needed one. */
        approvalId: uuid('approval_id'),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        error: text('error'),
        /** Aggregate counts and the schedule slot/dedupe key. */
        summary: jsonb('summary')
            .$type<RunbookRunSummary>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('runbook_runs_runbook_created_idx').on(
            table.runbookId,
            table.createdAt
        ),
        index('runbook_runs_status_created_idx').on(
            table.status,
            table.createdAt
        ),
        index('runbook_runs_organization_idx').on(table.organizationId),
        check(
            'runbook_runs_status_check',
            sql`${table.status} in ('pending_approval', 'queued', 'running', 'succeeded', 'partial', 'failed', 'cancelled', 'dry_run')`
        ),
        check(
            'runbook_runs_trigger_check',
            sql`${table.trigger} in ('manual', 'alert', 'incident', 'schedule', 'webhook')`
        ),
    ]
)

export const runbookActionRuns = pgTable(
    'runbook_action_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runId: uuid('run_id')
            .notNull()
            .references(() => runbookRuns.id, { onDelete: 'cascade' }),
        /** Null once the action definition itself was deleted (the run keeps history). */
        actionId: uuid('action_id'),
        position: integer('position').notNull(),
        /** Copied so a later edit cannot rewrite what this run actually did. */
        kind: text('kind').notNull(),
        status: text('status').notNull().default('pending'),
        /** Number of attempts started, including the first. */
        attempts: integer('attempts').notNull().default(0),
        outcome: jsonb('outcome').$type<RunbookActionOutcome>(),
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('runbook_action_runs_run_position_idx').on(
            table.runId,
            table.position
        ),
        index('runbook_action_runs_status_idx').on(table.status),
        check(
            'runbook_action_runs_status_check',
            sql`${table.status} in ('pending', 'running', 'succeeded', 'failed', 'skipped', 'dry_run', 'unsupported')`
        ),
        check(
            'runbook_action_runs_attempts_check',
            sql`${table.attempts} >= 0`
        ),
    ]
)

export const runbookApprovals = pgTable(
    'runbook_approvals',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runbookId: uuid('runbook_id')
            .notNull()
            .references(() => runbooks.id, { onDelete: 'cascade' }),
        runId: uuid('run_id')
            .notNull()
            .references(() => runbookRuns.id, { onDelete: 'cascade' }),
        /** Set for a step-level `approval` action gate; null for the run-level gate. */
        actionRunId: uuid('action_run_id').references(
            () => runbookActionRuns.id,
            { onDelete: 'cascade' }
        ),
        requestedBy: text('requested_by'),
        approverUserIds: jsonb('approver_user_ids')
            .$type<string[]>()
            .notNull()
            .default([]),
        status: text('status').notNull().default('pending'),
        decidedBy: text('decided_by'),
        decidedAt: timestamp('decided_at', { withTimezone: true }),
        comment: text('comment'),
        /** Expiry is evaluated, never merely displayed. */
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        // One run-level gate per run: a retrigger creates a new run, not a second approval.
        uniqueIndex('runbook_approvals_run_uq')
            .on(table.runId)
            .where(sql`${table.actionRunId} is null`),
        // A step gate is unique per action run.
        uniqueIndex('runbook_action_approvals_action_run_uq')
            .on(table.actionRunId)
            .where(sql`${table.actionRunId} is not null`),
        index('runbook_approvals_action_run_idx')
            .on(table.actionRunId)
            .where(sql`${table.actionRunId} is not null`),
        index('runbook_approvals_runbook_created_idx').on(
            table.runbookId,
            table.createdAt
        ),
        index('runbook_approvals_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        check(
            'runbook_approvals_status_check',
            sql`${table.status} in ('pending', 'approved', 'rejected', 'expired')`
        ),
    ]
)

export const runbookEvents = pgTable(
    'runbook_events',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** Null for a book-level event (created/updated) that has no run yet. */
        runId: uuid('run_id').references(() => runbookRuns.id, {
            onDelete: 'cascade',
        }),
        runbookId: uuid('runbook_id')
            .notNull()
            .references(() => runbooks.id, { onDelete: 'cascade' }),
        /** `runbook.created`, `runbook.action-finished`, … */
        kind: text('kind').notNull(),
        /** A user id or `system:<source>`; null for an unattributed clock event. */
        actor: text('actor'),
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('runbook_events_runbook_id_idx').on(table.runbookId, table.id),
        index('runbook_events_run_id_idx').on(table.runId, table.id),
    ]
)

export type RunbookRow = typeof runbooks.$inferSelect
export type NewRunbookRow = typeof runbooks.$inferInsert
export type RunbookActionRow = typeof runbookActions.$inferSelect
export type NewRunbookActionRow = typeof runbookActions.$inferInsert
export type RunbookRunRow = typeof runbookRuns.$inferSelect
export type NewRunbookRunRow = typeof runbookRuns.$inferInsert
export type RunbookActionRunRow = typeof runbookActionRuns.$inferSelect
export type NewRunbookActionRunRow = typeof runbookActionRuns.$inferInsert
export type RunbookApprovalRow = typeof runbookApprovals.$inferSelect
export type NewRunbookApprovalRow = typeof runbookApprovals.$inferInsert
export type RunbookEventRow = typeof runbookEvents.$inferSelect
export type NewRunbookEventRow = typeof runbookEvents.$inferInsert
