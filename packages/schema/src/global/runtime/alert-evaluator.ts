import { sql } from 'drizzle-orm'
import {
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { alertRules, notificationDigestQueue } from '../platform/notifications'

/**
 * G09 alert evaluator extensions, kept in the runtime schema file so the
 * platform-owned `notifications.ts`/`alert-evaluator.ts` tables stay untouched.
 *
 * ── SUBJECT KIND ─────────────────────────────────────────────────────────────
 * A rule's subject vocabulary is service / service_environment / project /
 * platform, plus the legacy `platform_alert` normalization for old
 * `platform.alert.<code>` metric rules. Old rule rows without an extension row
 * are read compatibly by deriving the kind from scope/environment/metric.
 *
 * ── CONDITION KIND EXTENSION ────────────────────────────────────────────────
 * The migration widens the existing `alert_rules.condition_kind` and
 * `alert_rule_conditions.kind` CHECK constraints to accept `database` and
 * `node`; condition rows stay in `alert_rule_conditions` (one source of truth).
 *
 * ── DIGEST RETRIES ──────────────────────────────────────────────────────────
 * The shared digest worker currently uses a fixed retry delay and does not
 * persist next-attempt/backoff caps. These rows persist per-queue-row attempt
 * count, next attempt, terminal dead-letter state and the last error so the BFF
 * alert digest retry wrapper can cap attempts, apply exponential backoff and
 * never mark a failed delivery as delivered. Unique `(channel_id, event_id)`
 * plus the deterministic digest event id prevents duplicate sends.
 *
 * ── CREDENTIAL STATUS ───────────────────────────────────────────────────────
 * `OBSERVABILITY_BACKGROUND_API_KEY` presence is persisted honestly as
 * `notChecked` when missing; the evaluator status never claims checked/healthy
 * for an unprovisioned background credential.
 */
export const alertRuleSubjects = pgTable(
    'alert_rule_subjects',
    {
        ruleId: uuid('rule_id')
            .primaryKey()
            .references(() => alertRules.id, { onDelete: 'cascade' }),
        subjectKind: text('subject_kind').notNull(),
        /** Legacy platform.alert.<code> code when subjectKind = platform_alert. */
        platformAlertCode: text('platform_alert_code'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('alert_rule_subjects_kind_idx').on(table.subjectKind),
        index('alert_rule_subjects_platform_alert_code_idx').on(
            table.platformAlertCode
        ),
    ]
)

export const alertEvaluatorCredentialStatus = pgTable(
    'alert_evaluator_credential_status',
    {
        id: text('id').primaryKey().default('default'),
        envVar: text('env_var').notNull(),
        status: text('status').notNull(),
        checked: integer('checked').notNull().default(0),
        reason: text('reason'),
        manualPath: text('manual_path').notNull(),
        checkedAt: timestamp('checked_at', { withTimezone: true }),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    }
)

export const alertDigestRetries = pgTable(
    'alert_digest_retries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        digestQueueId: uuid('digest_queue_id')
            .notNull()
            .references(() => notificationDigestQueue.id, {
                onDelete: 'cascade',
            }),
        userId: text('user_id').notNull(),
        channelId: uuid('channel_id').notNull(),
        eventId: uuid('event_id').notNull(),
        attempts: integer('attempts').notNull().default(0),
        maxAttempts: integer('max_attempts').notNull().default(5),
        status: text('status').notNull().default('retrying'),
        nextAttemptAt: timestamp('next_attempt_at', {
            withTimezone: true,
        }).notNull(),
        lastError: text('last_error'),
        deadLetteredAt: timestamp('dead_lettered_at', { withTimezone: true }),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('alert_digest_retries_queue_row_uniq').on(
            table.digestQueueId
        ),
        index('alert_digest_retries_due_idx').on(
            table.status,
            table.nextAttemptAt
        ),
        index('alert_digest_retries_channel_event_idx').on(
            table.channelId,
            table.eventId
        ),
    ]
)

export const alertRuleSubjectKinds = [
    'service',
    'service_environment',
    'project',
    'platform',
    'platform_alert',
] as const
export type AlertRuleSubjectKind = (typeof alertRuleSubjectKinds)[number]

export const alertExtendedConditionKinds = [
    'metric',
    'health',
    'slo',
    'budget',
    'engine',
    'database',
    'node',
] as const

export type AlertRuleSubjectRow = typeof alertRuleSubjects.$inferSelect
export type AlertEvaluatorCredentialStatusRow =
    typeof alertEvaluatorCredentialStatus.$inferSelect
export type AlertDigestRetryRow = typeof alertDigestRetries.$inferSelect
export type NewAlertDigestRetryRow = typeof alertDigestRetries.$inferInsert

/** SQL default used by migration/constraint parity checks. */
export const ALERT_RULE_SUBJECT_KIND_CHECK = sql`subject_kind IN ('service', 'service_environment', 'project', 'platform', 'platform_alert')`
