import { sql } from 'drizzle-orm'
import {
    bigint,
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

import { organization } from '../identity/organization'

/**
 * The stored trails and stores a retention policy may govern.
 *
 * Kept as a literal union so a new trail is a compile error everywhere that
 * switches on a scope (the enforcement ledger, the policy upsert, the hold
 * predicate). The database CHECK lists the same values.
 */
export type RetentionScope =
    | 'platform_audit'
    | 'auth_audit'
    | 'runtime_logs'
    | 'metric_samples'
    | 'metric_rollups'
    | 'docker_activity'
    | 'request_events'
    | 'log_drain_deliveries'

/** A legal hold can only name one of the two audit trails: runtime logs are not evidence. */
export type LegalHoldScope = Extract<
    RetentionScope,
    'platform_audit' | 'auth_audit'
>

/** A legal hold moves through request, approval/rejection and release. */
export type AuditLegalHoldStatus =
    'pending' | 'active' | 'rejected' | 'released'

/** A scheduled tick, an operator pressing "enforce now" and a dry run are recorded differently. */
export type RetentionEnforcementTrigger = 'scheduled' | 'manual' | 'dry_run'

/**
 * `partial` means the run stopped on purpose: a legal hold covers part of the
 * eligible prefix, or the batch cap was reached. `degraded` means a BFF-owned
 * target table (or its dependency) is missing, so the scope was not checked;
 * `failed` is reserved for a run that could not complete.
 */
export type RetentionEnforcementStatus =
    'succeeded' | 'failed' | 'partial' | 'degraded'

/**
 * ONE retention policy per scope.
 *
 * ── WHY THE ROW WINS OVER THE ENVIRONMENT ──────────────────────────────────
 * The environment variable was the first switch because there was one trail and
 * one process. An operator changing a window must not need a deploy, and a row
 * is the only place a second replica can agree on. The environment remains a
 * fallback only when no row exists (see each service's resolver).
 *
 * `retentionDays` has a database CHECK only for "positive": the real 7..3650
 * bound is a product rule that may be revised, so it lives in the services that
 * read the row. A stored value outside it is reported as a configuration error
 * rather than silently clamped.
 *
 * `maxRows` is NULL for the audit scopes: a row cap is a bounded prune batch,
 * not an evidence-retention policy. Runtime logs use it as a hard store bound.
 */
export const retentionPolicies = pgTable(
    'retention_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Which trail this row governs. Unique. */
        scope: text('scope').$type<RetentionScope>().notNull(),
        /** False parks the policy without deleting the configured window. */
        enabled: boolean('enabled').notNull().default(true),
        /** How many days of the trail to keep; bounds live in the services. */
        retentionDays: integer('retention_days').notNull(),
        /** Metric raw samples only: exact hours; takes precedence over days*24. */
        retentionHours: integer('retention_hours'),
        /** Runtime logs only: the hard store bound. NULL means "no row cap". */
        maxRows: integer('max_rows'),
        /** The actor id that last wrote the row; a label, not a foreign key. */
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('retention_policies_scope_key').on(table.scope),
        check(
            'retention_policies_scope_check',
            sql`${table.scope} IN ('platform_audit', 'auth_audit', 'runtime_logs', 'metric_samples', 'metric_rollups', 'docker_activity', 'request_events', 'log_drain_deliveries')`
        ),
        check(
            'retention_policies_retention_days_check',
            sql`${table.retentionDays} > 0`
        ),
        check(
            'retention_policies_retention_hours_check',
            sql`${table.retentionHours} IS NULL OR ${table.retentionHours} > 0`
        ),
        check(
            'retention_policies_max_rows_check',
            sql`${table.maxRows} IS NULL OR ${table.maxRows} > 0`
        ),
    ]
)

/**
 * A legal hold: a promise that matching events must not be pruned, until it is
 * released.
 *
 * ── WHY EVERY SELECTOR IS NULLABLE ─────────────────────────────────────────
 * Each field narrows the hold; NULL means "any". An actor hold covers every
 * event that actor caused; a resource hold covers every event about that
 * resource; the window narrows either to a time range. The CHECK requires at
 * least one of actor/resource/project so a hold cannot accidentally freeze a
 * whole trail by leaving every field blank — a blanket hold is expressible, but
 * only by naming a subject.
 *
 * `releasedAt` and `releasedBy` are separate so a release always names who
 * decided it. A released hold is kept forever: the evidence must show that the
 * promise existed and when it ended, not just that no hold is active now.
 *
 * `resourceType` is stored but is not enough on its own: the CHECK still needs
 * a resource id, project id or actor.
 */
export const auditLegalHolds = pgTable(
    'audit_legal_holds',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The tenant the hold belongs to; null for a platform-wide hold. */
        organizationId: text('organization_id').references(
            () => organization.id,
            { onDelete: 'cascade' }
        ),
        /** The trail the hold applies to. A platform hold never blocks auth pruning. */
        scope: text('scope').$type<LegalHoldScope>().notNull(),
        /** The actor whose events are held; NULL means any actor. */
        actorUserId: text('actor_user_id'),
        /** The resource kind the hold narrows to; NULL means any kind. */
        resourceType: text('resource_type'),
        /** The resource id the hold narrows to; NULL means any id. */
        resourceId: text('resource_id'),
        /** The project the held resources belonged to; NULL means any project. */
        projectId: text('project_id'),
        /** Inclusive start of the held window; NULL means "from the beginning". */
        windowFrom: timestamp('window_from', { withTimezone: true }),
        /** Inclusive end of the held window; NULL means "through now". */
        windowTo: timestamp('window_to', { withTimezone: true }),
        /** Why the hold exists. Required: an unexplained legal hold is unreviewable. */
        reason: text('reason').notNull(),
        /** The actor id that created the hold. */
        createdBy: text('created_by').notNull(),
        /** The actor id that requested the hold; backfilled from created_by. */
        requestedBy: text('requested_by').notNull(),
        /** The actor id that approved the hold; null until active. */
        approvedBy: text('approved_by'),
        /** When the hold was approved; null until active. */
        approvedAt: timestamp('approved_at', { withTimezone: true }),
        /** The actor id that rejected the hold; null unless rejected. */
        rejectedBy: text('rejected_by'),
        /** When the hold was rejected; null unless rejected. */
        rejectedAt: timestamp('rejected_at', { withTimezone: true }),
        /** Why the hold was rejected; required for rejected holds. */
        rejectionReason: text('rejection_reason'),
        /** Workflow state: pending, active, rejected or released. */
        status: text('status')
            .$type<AuditLegalHoldStatus>()
            .notNull()
            .default('active'),
        /** The actor id that released it; null while active. */
        releasedBy: text('released_by'),
        /** When it was released; null while active. */
        releasedAt: timestamp('released_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('audit_legal_holds_scope_released_idx').on(
            table.scope,
            table.releasedAt
        ),
        index('audit_legal_holds_actor_idx').on(table.actorUserId),
        index('audit_legal_holds_resource_idx').on(
            table.resourceType,
            table.resourceId
        ),
        index('audit_legal_holds_org_scope_status_idx').on(
            table.organizationId,
            table.scope,
            table.status
        ),
        check(
            'audit_legal_holds_scope_check',
            sql`${table.scope} IN ('platform_audit', 'auth_audit')`
        ),
        check(
            'audit_legal_holds_status_check',
            sql`${table.status} IN ('pending', 'active', 'rejected', 'released')`
        ),
        check(
            'audit_legal_holds_governance_check',
            sql`(${table.status} = 'pending' AND ${table.releasedAt} IS NULL AND ${table.releasedBy} IS NULL AND ${table.approvedBy} IS NULL AND ${table.approvedAt} IS NULL AND ${table.rejectedBy} IS NULL AND ${table.rejectedAt} IS NULL AND ${table.rejectionReason} IS NULL) OR (${table.status} = 'active' AND ${table.approvedBy} IS NOT NULL AND ${table.approvedAt} IS NOT NULL AND ${table.rejectedBy} IS NULL AND ${table.rejectedAt} IS NULL AND ${table.rejectionReason} IS NULL AND ${table.releasedBy} IS NULL AND ${table.releasedAt} IS NULL) OR (${table.status} = 'released' AND ${table.approvedBy} IS NOT NULL AND ${table.approvedAt} IS NOT NULL AND ${table.releasedBy} IS NOT NULL AND ${table.releasedAt} IS NOT NULL AND ${table.rejectedBy} IS NULL AND ${table.rejectedAt} IS NULL AND ${table.rejectionReason} IS NULL) OR (${table.status} = 'rejected' AND ${table.rejectedBy} IS NOT NULL AND ${table.rejectedAt} IS NOT NULL AND ${table.rejectionReason} IS NOT NULL AND length(btrim(${table.rejectionReason})) > 0 AND ${table.approvedBy} IS NULL AND ${table.approvedAt} IS NULL AND ${table.releasedBy} IS NULL AND ${table.releasedAt} IS NULL)`
        ),
        check(
            'audit_legal_holds_subject_check',
            sql`${table.actorUserId} IS NOT NULL OR ${table.resourceId} IS NOT NULL OR ${table.projectId} IS NOT NULL`
        ),
        check(
            'audit_legal_holds_window_check',
            sql`${table.windowFrom} IS NULL OR ${table.windowTo} IS NULL OR ${table.windowTo} >= ${table.windowFrom}`
        ),
        check(
            'audit_legal_holds_release_check',
            sql`${table.releasedAt} IS NULL OR ${table.releasedBy} IS NOT NULL`
        ),
        check(
            'audit_legal_holds_reason_check',
            sql`length(btrim(${table.reason})) > 0`
        ),
    ]
)

/**
 * The ledger of every enforcement attempt.
 *
 * ── WHY EVERY ATTEMPT IS A ROW ─────────────────────────────────────────────
 * "Configured" and "ran" are different facts. A failed prune that only logged a
 * line is invisible to the status endpoint; a success that deleted nothing is
 * indistinguishable from a scheduler that never ticked. The newest row and the
 * newest `failed` row are what `GET /audit/retention` reports.
 *
 * `blockedByHold` counts eligible rows the walk skipped because it stopped at
 * the first held row. It is separate from `deleted` so a partial run is not
 * reported as a smaller success.
 *
 * `checkpointId` names the checkpoint the run wrote, when it wrote one. It is a
 * plain bigint, not a foreign key: the checkpoint row is the evidence and a
 * retention run's ledger must not cascade it away.
 */
export const retentionEnforcementRuns = pgTable(
    'retention_enforcement_runs',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** The trail whose policy this run enforced. */
        scope: text('scope').$type<RetentionScope>().notNull(),
        /** Scheduled tick or an explicit operator request. */
        trigger: text('trigger').$type<RetentionEnforcementTrigger>().notNull(),
        /** `partial` when a hold or batch cap stopped the run; `degraded` when a target was unavailable. */
        status: text('status').$type<RetentionEnforcementStatus>().notNull(),
        /** The age boundary the run used; null when the policy was disabled. */
        cutoff: timestamp('cutoff', { withTimezone: true }),
        /** Rows older than the cutoff in the contiguous deletable prefix. */
        eligible: bigint('eligible', { mode: 'number' }),
        /** Rows actually deleted by this run. */
        deleted: bigint('deleted', { mode: 'number' }),
        /** Eligible rows skipped because the walk stopped at a held row. */
        blockedByHold: bigint('blocked_by_hold', { mode: 'number' }),
        /** The checkpoint written by this run, when it wrote one. */
        checkpointId: bigint('checkpoint_id', { mode: 'number' }),
        /** The failure message, truncated; null on success/partial. */
        error: text('error'),
        /** Scopes/tables this run could not check (currently `scope:table` entries). */
        notChecked: jsonb('not_checked')
            .$type<string[]>()
            .notNull()
            .default([]),
        startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
    },
    (table) => [
        index('retention_enforcement_runs_scope_started_idx').on(
            table.scope,
            table.startedAt
        ),
        check(
            'retention_enforcement_runs_scope_check',
            sql`${table.scope} IN ('platform_audit', 'auth_audit', 'runtime_logs', 'metric_samples', 'metric_rollups', 'docker_activity', 'request_events', 'log_drain_deliveries')`
        ),
        check(
            'retention_enforcement_runs_trigger_check',
            sql`${table.trigger} IN ('scheduled', 'manual', 'dry_run')`
        ),
        check(
            'retention_enforcement_runs_status_check',
            sql`${table.status} IN ('succeeded', 'failed', 'partial', 'degraded')`
        ),
    ]
)

export type RetentionPolicyRow = typeof retentionPolicies.$inferSelect
export type RetentionPolicyInsert = typeof retentionPolicies.$inferInsert
export type AuditLegalHoldRow = typeof auditLegalHolds.$inferSelect
export type AuditLegalHoldInsert = typeof auditLegalHolds.$inferInsert
export type RetentionEnforcementRunRow =
    typeof retentionEnforcementRuns.$inferSelect
export type RetentionEnforcementRunInsert =
    typeof retentionEnforcementRuns.$inferInsert
