import { sql } from 'drizzle-orm'
import {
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

/** Threshold comparator applied to each real `service_metric_samples.value`. */
export type SloRollbackObjectiveComparator = 'lte' | 'gte' | 'lt' | 'gt'

export type SloRollbackObjectiveValue = {
    readonly metric: string
    readonly comparator: SloRollbackObjectiveComparator
    readonly threshold: number
    /** SLO target good ratio in (0, 1); 0.999 = 99.9%. */
    readonly target: number
}

export type SloRollbackWindowValue = {
    readonly windowSeconds: number
    readonly burnRateThreshold: number
}

/**
 * Per service/environment burn-rate auto-rollback policies (I05-1).
 *
 * The objective and windows are JSONB because the shape is the policy's own
 * configuration and is validated by the service/contract before write; the
 * relational fields (tenant, service, environment, enabled, cooldown,
 * minRequests, maxRollbacksPerDeployment = 1) stay columns so every query and
 * constraint can enforce them directly.
 *
 * One enabled or disabled policy exists per `(organization_id, service_id,
 * environment)`; the unique index makes a duplicate create a typed conflict.
 */
export const sloRollbackPolicies = pgTable(
    'slo_rollback_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        environment: text('environment').notNull(),
        enabled: boolean('enabled').notNull().default(true),
        objective: jsonb('objective')
            .$type<SloRollbackObjectiveValue>()
            .notNull(),
        windows: jsonb('windows')
            .$type<readonly SloRollbackWindowValue[]>()
            .notNull(),
        cooldownSeconds: integer('cooldown_seconds').notNull().default(1800),
        minRequests: integer('min_requests').notNull().default(50),
        maxRollbacksPerDeployment: integer('max_rollbacks_per_deployment')
            .notNull()
            .default(1),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('slo_rollback_policies_org_service_env_uidx').on(
            table.organizationId,
            table.serviceId,
            table.environment
        ),
        index('slo_rollback_policies_org_service_idx').on(
            table.organizationId,
            table.serviceId
        ),
        index('slo_rollback_policies_enabled_idx').on(
            table.enabled,
            table.updatedAt
        ),
        check(
            'slo_rollback_policies_environment_check',
            sql`char_length(${table.environment}) BETWEEN 1 AND 100`
        ),
        check(
            'slo_rollback_policies_cooldown_check',
            sql`${table.cooldownSeconds} >= 0 AND ${table.cooldownSeconds} <= 604800`
        ),
        check(
            'slo_rollback_policies_min_requests_check',
            sql`${table.minRequests} >= 1`
        ),
        check(
            'slo_rollback_policies_max_rollbacks_check',
            sql`${table.maxRollbacksPerDeployment} = 1`
        ),
        check(
            'slo_rollback_policies_objective_check',
            sql`jsonb_typeof(${table.objective}) = 'object'`
        ),
        check(
            'slo_rollback_policies_windows_check',
            sql`jsonb_typeof(${table.windows}) = 'array' AND jsonb_array_length(${table.windows}) BETWEEN 1 AND 4`
        ),
    ]
)

export const sloRollbackOutcomes = [
    'disabled',
    'insufficient_data',
    'min_requests_not_met',
    'no_breach',
    'cooldown_active',
    'max_rollbacks_reached',
    'no_rollback_target',
    'rollback_claimed',
    'rollback_queued',
    'rollback_refused',
    'rollback_failed',
] as const
export type SloRollbackOutcomeValue = (typeof sloRollbackOutcomes)[number]

export const sloRollbackTriggers = ['manual', 'scheduler'] as const
export type SloRollbackTriggerValue = (typeof sloRollbackTriggers)[number]

/**
 * Persisted action/audit ledger for every evaluation and rollback attempt.
 *
 * `rollback_attempt` marks a row that claimed a rollback for a concrete
 * source deployment (`from_deployment_id`). The partial unique index allows at
 * most ONE claimed rollback per source deployment, enforced by Postgres before
 * the runtime rollback path is called — two concurrent evaluators cannot both
 * replay a manifest. A row with `policy_id = NULL` remains after its policy is
 * deleted, so the audit trail is not erased by policy cleanup.
 */
export const sloRollbackActions = pgTable(
    'slo_rollback_actions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        policyId: uuid('policy_id').references(() => sloRollbackPolicies.id, {
            onDelete: 'set null',
        }),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        environment: text('environment').notNull(),
        triggerKind: text('trigger_kind')
            .$type<SloRollbackTriggerValue>()
            .notNull(),
        status: text('status').$type<SloRollbackOutcomeValue>().notNull(),
        rollbackAttempt: boolean('rollback_attempt').notNull().default(false),
        fromDeploymentId: uuid('from_deployment_id'),
        targetDeploymentId: uuid('target_deployment_id'),
        rollbackDeploymentId: uuid('rollback_deployment_id'),
        reason: text('reason'),
        actorId: text('actor_id'),
        details: jsonb('details')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('slo_rollback_actions_one_per_deployment_uidx')
            .on(table.organizationId, table.fromDeploymentId)
            .where(
                sql`"rollback_attempt" = true AND "from_deployment_id" IS NOT NULL`
            ),
        index('slo_rollback_actions_org_policy_created_idx').on(
            table.organizationId,
            table.policyId,
            table.createdAt
        ),
        index('slo_rollback_actions_org_service_env_created_idx').on(
            table.organizationId,
            table.serviceId,
            table.environment,
            table.createdAt
        ),
        check(
            'slo_rollback_actions_trigger_kind_check',
            sql`${table.triggerKind} IN ('manual', 'scheduler')`
        ),
        check(
            'slo_rollback_actions_status_check',
            sql`${table.status} IN ('disabled', 'insufficient_data', 'min_requests_not_met', 'no_breach', 'cooldown_active', 'max_rollbacks_reached', 'no_rollback_target', 'rollback_claimed', 'rollback_queued', 'rollback_refused', 'rollback_failed')`
        ),
        check(
            'slo_rollback_actions_environment_check',
            sql`char_length(${table.environment}) BETWEEN 1 AND 100`
        ),
        check(
            'slo_rollback_actions_claim_check',
            sql`NOT ${table.rollbackAttempt} OR ${table.fromDeploymentId} IS NOT NULL`
        ),
        check(
            'slo_rollback_actions_reason_check',
            sql`${table.reason} IS NULL OR char_length(${table.reason}) <= 1000`
        ),
        check(
            'slo_rollback_actions_details_check',
            sql`jsonb_typeof(${table.details}) = 'object'`
        ),
    ]
)

export type SloRollbackPolicyRow = typeof sloRollbackPolicies.$inferSelect
export type NewSloRollbackPolicyRow = typeof sloRollbackPolicies.$inferInsert
export type SloRollbackActionRow = typeof sloRollbackActions.$inferSelect
export type NewSloRollbackActionRow = typeof sloRollbackActions.$inferInsert
