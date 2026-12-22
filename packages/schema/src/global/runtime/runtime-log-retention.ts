import { sql } from 'drizzle-orm'
import {
    bigint,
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

/**
 * Runtime-log retention policies, enforcement runs and per-scope worker state.
 *
 * ── SCOPES ───────────────────────────────────────────────────────────────────
 * A policy names an organization and optionally a project and/or a service (app).
 * `scope_key` is the deterministic `${org}|${project ?? ''}|${service ?? ''}` key
 * so one row exists per target and a CHECK keeps the key and columns coherent.
 *
 * ── LIMITS ───────────────────────────────────────────────────────────────────
 * A policy must name at least one limit: days, bytes or entries. Values outside
 * the product bounds are refused by CHECK constraints and re-validated in the
 * BFF before enforcement. A disabled policy parks deletion for its scope.
 *
 * ── RUNS ─────────────────────────────────────────────────────────────────────
 * Every attempt is persisted. Refused runs (for example an archive sink that is
 * not configured) carry zero counts and the refusal code/dependency so a screen
 * never renders them as clean successes.
 *
 * ── STATE ────────────────────────────────────────────────────────────────────
 * One row per scope key holds the lease (`lease_owner`, `lease_expires_at`) and
 * the keyset checkpoint (`cursor_occurred_at`, `cursor_id`). Conditional updates
 * make lease claim an atomic compare-and-set with stale-expiry takeover.
 */

export type RuntimeLogRetentionTrigger = 'manual' | 'scheduled' | 'dry_run'

export type RuntimeLogRetentionRunStatus =
    'running' | 'succeeded' | 'partial' | 'failed' | 'refused'

export type RuntimeLogRetentionCheckpoint = {
    readonly cursorOccurredAt: string | null
    readonly cursorId: string | null
}

export const runtimeLogRetentionPolicies = pgTable(
    'runtime_log_retention_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id'),
        scopeKey: text('scope_key').notNull(),
        name: text('name').default('').notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        retentionDays: integer('retention_days'),
        maxBytes: bigint('max_bytes', { mode: 'number' }),
        maxEntries: bigint('max_entries', { mode: 'number' }),
        archiveBeforeDelete: boolean('archive_before_delete')
            .default(false)
            .notNull(),
        rowVersion: integer('row_version').default(1).notNull(),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_log_retention_policies_scope_key_uidx').on(
            table.scopeKey
        ),
        index('runtime_log_retention_policies_org_updated_idx').on(
            table.organizationId,
            table.updatedAt
        ),
        check(
            'runtime_log_retention_policies_scope_key_check',
            sql`${table.scopeKey} = ${table.organizationId} || '|' || COALESCE(${table.projectId}::text, '') || '|' || COALESCE(${table.serviceId}::text, '')`
        ),
        check(
            'runtime_log_retention_policies_retention_days_check',
            sql`${table.retentionDays} IS NULL OR (${table.retentionDays} >= 1 AND ${table.retentionDays} <= 3650)`
        ),
        check(
            'runtime_log_retention_policies_max_bytes_check',
            sql`${table.maxBytes} IS NULL OR (${table.maxBytes} >= 1 AND ${table.maxBytes} <= 9007199254740991)`
        ),
        check(
            'runtime_log_retention_policies_max_entries_check',
            sql`${table.maxEntries} IS NULL OR (${table.maxEntries} >= 1 AND ${table.maxEntries} <= 9007199254740991)`
        ),
        check(
            'runtime_log_retention_policies_limits_required_check',
            sql`${table.retentionDays} IS NOT NULL OR ${table.maxBytes} IS NOT NULL OR ${table.maxEntries} IS NOT NULL`
        ),
        check(
            'runtime_log_retention_policies_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const runtimeLogRetentionRuns = pgTable(
    'runtime_log_retention_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        policyId: uuid('policy_id').references(
            () => runtimeLogRetentionPolicies.id,
            { onDelete: 'set null' }
        ),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id'),
        scopeKey: text('scope_key').notNull(),
        trigger: text('trigger').$type<RuntimeLogRetentionTrigger>().notNull(),
        status: text('status').$type<RuntimeLogRetentionRunStatus>().notNull(),
        dryRun: boolean('dry_run').default(false).notNull(),
        cutoff: timestamp('cutoff', { withTimezone: true }),
        eligible: bigint('eligible', { mode: 'number' }).default(0).notNull(),
        eligibleBytes: bigint('eligible_bytes', { mode: 'number' })
            .default(0)
            .notNull(),
        deleted: bigint('deleted', { mode: 'number' }).default(0).notNull(),
        archived: bigint('archived', { mode: 'number' }).default(0).notNull(),
        batches: integer('batches').default(0).notNull(),
        checkpoint: jsonb('checkpoint').$type<RuntimeLogRetentionCheckpoint>(),
        error: text('error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        notChecked: jsonb('not_checked')
            .$type<string[]>()
            .default([])
            .notNull(),
        actorId: text('actor_id'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
    },
    (table) => [
        index('runtime_log_retention_runs_org_started_idx').on(
            table.organizationId,
            table.startedAt.desc()
        ),
        index('runtime_log_retention_runs_policy_started_idx').on(
            table.policyId,
            table.startedAt.desc()
        ),
        index('runtime_log_retention_runs_scope_started_idx').on(
            table.scopeKey,
            table.startedAt.desc()
        ),
        check(
            'runtime_log_retention_runs_trigger_check',
            sql`${table.trigger} IN ('manual', 'scheduled', 'dry_run')`
        ),
        check(
            'runtime_log_retention_runs_status_check',
            sql`${table.status} IN ('running', 'succeeded', 'partial', 'failed', 'refused')`
        ),
        check(
            'runtime_log_retention_runs_scope_key_check',
            sql`${table.scopeKey} = ${table.organizationId} || '|' || COALESCE(${table.projectId}::text, '') || '|' || COALESCE(${table.serviceId}::text, '')`
        ),
        check(
            'runtime_log_retention_runs_counts_check',
            sql`${table.eligible} >= 0 AND ${table.eligibleBytes} >= 0 AND ${table.deleted} >= 0 AND ${table.archived} >= 0 AND ${table.batches} >= 0`
        ),
        check(
            'runtime_log_retention_runs_not_checked_array_check',
            sql`jsonb_typeof(${table.notChecked}) = 'array'`
        ),
    ]
)

export const runtimeLogRetentionState = pgTable(
    'runtime_log_retention_state',
    {
        scopeKey: text('scope_key').primaryKey(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id'),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        cursorOccurredAt: timestamp('cursor_occurred_at', {
            withTimezone: true,
        }),
        cursorId: uuid('cursor_id'),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_log_retention_state_lease_expires_idx').on(
            table.leaseExpiresAt
        ),
        index('runtime_log_retention_state_org_idx').on(table.organizationId),
        check(
            'runtime_log_retention_state_scope_key_check',
            sql`${table.scopeKey} = ${table.organizationId} || '|' || COALESCE(${table.projectId}::text, '') || '|' || COALESCE(${table.serviceId}::text, '')`
        ),
        check(
            'runtime_log_retention_state_lease_check',
            sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`
        ),
        check(
            'runtime_log_retention_state_cursor_check',
            sql`(${table.cursorOccurredAt} IS NULL AND ${table.cursorId} IS NULL) OR (${table.cursorOccurredAt} IS NOT NULL AND ${table.cursorId} IS NOT NULL)`
        ),
    ]
)

export type RuntimeLogRetentionPolicyRow =
    typeof runtimeLogRetentionPolicies.$inferSelect
export type NewRuntimeLogRetentionPolicyRow =
    typeof runtimeLogRetentionPolicies.$inferInsert
export type RuntimeLogRetentionRunRow =
    typeof runtimeLogRetentionRuns.$inferSelect
export type NewRuntimeLogRetentionRunRow =
    typeof runtimeLogRetentionRuns.$inferInsert
export type RuntimeLogRetentionStateRow =
    typeof runtimeLogRetentionState.$inferSelect
export type NewRuntimeLogRetentionStateRow =
    typeof runtimeLogRetentionState.$inferInsert
