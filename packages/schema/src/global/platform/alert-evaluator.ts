import { sql } from 'drizzle-orm'
import {
    boolean,
    doublePrecision,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { alertRules, notificationEscalationPolicies } from './notifications'

import type { AlertRuleComparator } from './notifications'

/** The signal kinds the multi-condition evaluator knows how to read. */
export type AlertConditionKind = 'metric' | 'health' | 'slo'

/**
 * The conditions of one rule, ANDed in `position` order.
 *
 * ── WHY THIS IS ADDITIVE, NOT A REWRITE ───────────────────────────────────
 * `alert_rules` already stores one condition in flat columns (`condition_kind`,
 * `metric`, `comparator`, `threshold`, `duration_seconds`) and both the
 * dispatcher and the screen read them. A rule with NO row here keeps using
 * exactly that path, so existing rules and existing readers are untouched. A
 * rule with rows here is a conjunction: every enabled row must hold before the
 * rule fires.
 *
 * `position` is the evaluation order and is unique per rule, so a UI can reorder
 * conditions without ambiguity. `enabled: false` parks one condition without
 * deleting it; a rule whose rows are all parked falls back to the legacy path.
 *
 * The migration also adds a CHECK on `comparator`; the TypeScript union is
 * imported from `notifications.ts` rather than restated, because a second
 * literal list is how a stored comparator starts meaning something different
 * from the comparator that is evaluated.
 */
export const alertRuleConditions = pgTable(
    'alert_rule_conditions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        ruleId: uuid('rule_id')
            .notNull()
            .references(() => alertRules.id, { onDelete: 'cascade' }),
        /** 0-based AND order. */
        position: integer('position').notNull().default(0),
        /** Which signal namespace `metric` names. */
        kind: text('kind')
            .$type<AlertConditionKind>()
            .notNull()
            .default('metric'),
        /** The metric/signal key, in `kind`'s namespace. */
        metric: text('metric').notNull(),
        /** How `value` is compared to `threshold`. */
        comparator: text('comparator').$type<AlertRuleComparator>().notNull(),
        threshold: doublePrecision('threshold').notNull(),
        /** How long this condition must hold before it counts (0 = now). */
        durationSeconds: integer('duration_seconds').notNull().default(0),
        /** A parked condition is skipped, not deleted. */
        enabled: boolean('enabled').notNull().default(true),
        createdAt: timestamp('created_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // The evaluator reads one rule's conditions in order; unique so a
        // reorder cannot leave two rows claiming the same slot.
        uniqueIndex('alert_rule_conditions_rule_position_key').on(
            table.ruleId,
            table.position
        ),
        // The cascade from a deleted rule and the per-rule read.
        index('alert_rule_conditions_rule_idx').on(table.ruleId),
    ]
)

/**
 * How long ONE condition of a multi-condition rule has held.
 *
 * A multi-condition rule needs two clocks: this row is the instant one condition
 * first held, while the rule's own `alertRuleStates` row stays the GROUP clock
 * (the instant the whole conjunction first held). A rule-level duration must not
 * be computed from the newest condition or a newly added condition would fire
 * the rule at once.
 *
 * `conditionId` cascades with its condition and `ruleId` with the rule, so a
 * deleted condition never leaves a state row behind. When a condition stops
 * holding, its state row is DELETED — not marked false — so the next hold starts
 * a fresh duration clock instead of resuming the old one.
 */
export const alertRuleConditionStates = pgTable(
    'alert_rule_condition_states',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Kept redundant with `conditionId` so the group clock can scan one rule. */
        ruleId: uuid('rule_id')
            .notNull()
            .references(() => alertRules.id, { onDelete: 'cascade' }),
        conditionId: uuid('condition_id')
            .notNull()
            .references(() => alertRuleConditions.id, { onDelete: 'cascade' }),
        /** When this condition was first observed to hold. */
        conditionSince: timestamp('condition_since', {
            withTimezone: true,
        }).notNull(),
        /** Last measured value, when the signal carries one. */
        lastValue: doublePrecision('last_value'),
        /** Last read that still saw the condition. */
        lastSeenAt: timestamp('last_seen_at', {
            withTimezone: true,
        }).notNull(),
        updatedAt: timestamp('updated_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // One row per (rule, condition) is the dedupe guarantee.
        uniqueIndex('alert_rule_condition_states_rule_condition_uniq').on(
            table.ruleId,
            table.conditionId
        ),
        index('alert_rule_condition_states_rule_idx').on(table.ruleId),
    ]
)

/**
 * Which escalation policy a rule pages through.
 *
 * The rule id IS the key: a rule either escalates through one policy or keeps
 * the platform default, so a second row would be a contradiction. `onDelete`
 * cascade on both sides means a deleted rule or policy leaves no dangling
 * binding.
 *
 * The binding is stored here now, but the existing escalation worker still
 * pages the default policy: the identity-side join that reads this table has not
 * landed yet. Writing the row early is benign — the worker ignores it — and it
 * lets the settings screen save the operator's choice before the worker catches
 * up.
 */
export const alertRuleEscalationBindings = pgTable(
    'alert_rule_escalation_bindings',
    {
        ruleId: uuid('rule_id')
            .primaryKey()
            .references(() => alertRules.id, { onDelete: 'cascade' }),
        escalationPolicyId: uuid('escalation_policy_id')
            .notNull()
            .references(() => notificationEscalationPolicies.id, {
                onDelete: 'cascade',
            }),
        createdAt: timestamp('created_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // A deleted policy must find its bindings without a table scan.
        index('alert_rule_escalation_bindings_policy_idx').on(
            table.escalationPolicyId
        ),
    ]
)

/**
 * The alert evaluator's heartbeat and lease — exactly one row, id `default`.
 *
 * ── WHY A LEASE, NOT A CRON EXPRESSION ────────────────────────────────────
 * The evaluator runs in `svc-bff`, and more than one replica may be alive. A
 * replica acquires the lease by writing `lease_owner` and `lease_expires_at`
 * and only evaluates while it still holds an unexpired lease; a peer that finds
 * a live lease waits. When the holder dies, the lease simply expires and the
 * next replica takes over without an operator action.
 *
 * ── WHY A STALE LEASE MEANS DOWN ──────────────────────────────────────────
 * A healthy evaluator renews `lease_expires_at` on every tick. Therefore
 * `lease_expires_at < now()` does NOT mean "another replica will pick it up
 * soon" for a health read: it means nobody currently holds the lease, so
 * rules are not being evaluated and the evaluator is DOWN, not healthy. The
 * screen must render that state, not a green dot.
 *
 * `last_finished_at` is the last completed tick whatever its outcome;
 * `last_success_at` is the last tick that completed without an error and is the
 * only field a freshness check may treat as proof of work. `last_error` is kept
 * until a success clears it.
 *
 * The row is inserted by the migration, so a fresh database has the singleton
 * before the first tick.
 */
export const alertEvaluatorState = pgTable('alert_evaluator_state', {
    /** The singleton key; the CHECK in the migration keeps it `default`. */
    id: text('id').primaryKey().default('default'),
    lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
    lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
    /** Last tick that completed without an error; the only freshness proof. */
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastError: text('last_error'),
    /** Rules visited by the last tick. */
    evaluatedRules: integer('evaluated_rules').notNull().default(0),
    /** Conditions currently firing, as of the last tick. */
    activeMatches: integer('active_matches').notNull().default(0),
    /**
     * Bounded snapshot (at most 100) of the matches the last tick fired, so the
     * alerts screen can show them without running an evaluation. It is a
     * snapshot, not a history: `[]` means "the last run fired none", and a run
     * that never finished is `lastFinishedAt === null`, never an empty array
     * pretending the evaluator ran.
     */
    lastMatches: jsonb('last_matches')
        .$type<readonly unknown[]>()
        .default(sql`'[]'::jsonb`)
        .notNull(),
    /** The replica that holds (or last held) the lease. */
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', {
        withTimezone: true,
    })
        .defaultNow()
        .notNull(),
})
