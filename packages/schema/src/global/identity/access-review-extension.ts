import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { accessReviewCampaign } from './access-review'
import { organization } from './organization'

/**
 * H10 F2 — access-review reminder delivery and reviewer access.
 *
 * These tables extend the G08 access-review evidence tables without changing
 * their shape:
 *
 * - `access_review_reminder_settings`: one persisted reminder cadence per
 *   organization (disabled by default until an admin enables it).
 * - `access_review_reminder_state`: one row per campaign holding the lease,
 *   cadence/dedupe timestamps and sent/attempt counters so the scheduler is
 *   safe across replicas and never double-sends inside the cadence window.
 * - `access_review_reviewer_assignments`: scoped reviewer credentials. Only the
 *   SHA-256 hex digest of the bearer token is stored; the plaintext is returned
 *   once on create and never listed.
 *
 * All three are BFF-owned (`bff` in `table-ownership.ts`).
 */

export const ACCESS_REVIEW_REMINDER_CADENCE_HOURS_MIN = 1
export const ACCESS_REVIEW_REMINDER_CADENCE_HOURS_MAX = 168
export const ACCESS_REVIEW_REMINDER_MAX_PER_CAMPAIGN_MIN = 1
export const ACCESS_REVIEW_REMINDER_MAX_PER_CAMPAIGN_MAX = 20

export const accessReviewReminderSettings = pgTable(
    'access_review_reminder_settings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        enabled: boolean('enabled').notNull().default(false),
        cadenceHours: integer('cadence_hours').notNull().default(24),
        maxRemindersPerCampaign: integer('max_reminders_per_campaign')
            .notNull()
            .default(5),
        updatedBy: text('updated_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('access_review_reminder_settings_org_uidx').on(
            table.organizationId
        ),
        check(
            'access_review_reminder_settings_cadence_check',
            sql`${table.cadenceHours} between 1 and 168`
        ),
        check(
            'access_review_reminder_settings_max_check',
            sql`${table.maxRemindersPerCampaign} between 1 and 20`
        ),
        check(
            'access_review_reminder_settings_updated_by_check',
            sql`length(btrim(${table.updatedBy})) > 0`
        ),
    ]
)

export const accessReviewReminderState = pgTable(
    'access_review_reminder_state',
    {
        campaignId: uuid('campaign_id')
            .primaryKey()
            .references(() => accessReviewCampaign.id, {
                onDelete: 'cascade',
            }),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
        lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
        lastStatus: text('last_status').$type<'sent' | 'refused'>(),
        lastDependency: text('last_dependency'),
        attemptCount: integer('attempt_count').notNull().default(0),
        sentCount: integer('sent_count').notNull().default(0),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('access_review_reminder_state_org_lease_idx').on(
            table.organizationId,
            table.leaseExpiresAt
        ),
        check(
            'access_review_reminder_state_last_status_check',
            sql`${table.lastStatus} is null or ${table.lastStatus} in ('sent', 'refused')`
        ),
        check(
            'access_review_reminder_state_attempt_count_check',
            sql`${table.attemptCount} >= 0`
        ),
        check(
            'access_review_reminder_state_sent_count_check',
            sql`${table.sentCount} >= 0`
        ),
        check(
            'access_review_reminder_state_lease_check',
            sql`(${table.leaseOwner} is null and ${table.leaseExpiresAt} is null) or (${table.leaseOwner} is not null and ${table.leaseExpiresAt} is not null)`
        ),
    ]
)

export const accessReviewReviewerAssignments = pgTable(
    'access_review_reviewer_assignments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        campaignId: uuid('campaign_id')
            .notNull()
            .references(() => accessReviewCampaign.id, {
                onDelete: 'cascade',
            }),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        reviewerUserId: text('reviewer_user_id').notNull(),
        /** SHA-256 hex digest of the bearer token; plaintext never stored. */
        tokenHash: text('token_hash').notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        revokedBy: text('revoked_by'),
        createdBy: text('created_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('access_review_reviewer_assignments_token_hash_uidx').on(
            table.tokenHash
        ),
        index('access_review_reviewer_assignments_campaign_created_idx').on(
            table.campaignId,
            table.createdAt
        ),
        index('access_review_reviewer_assignments_org_reviewer_idx').on(
            table.organizationId,
            table.reviewerUserId
        ),
        check(
            'access_review_reviewer_assignments_token_hash_check',
            sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'access_review_reviewer_assignments_reviewer_user_check',
            sql`length(btrim(${table.reviewerUserId})) > 0`
        ),
        check(
            'access_review_reviewer_assignments_created_by_check',
            sql`length(btrim(${table.createdBy})) > 0`
        ),
        check(
            'access_review_reviewer_assignments_revoke_coherence_check',
            sql`(${table.revokedAt} is null and ${table.revokedBy} is null) or (${table.revokedAt} is not null and ${table.revokedBy} is not null)`
        ),
    ]
)

export type AccessReviewReminderSettingsRow =
    typeof accessReviewReminderSettings.$inferSelect
export type AccessReviewReminderSettingsInsert =
    typeof accessReviewReminderSettings.$inferInsert
export type AccessReviewReminderStateRow =
    typeof accessReviewReminderState.$inferSelect
export type AccessReviewReminderStateInsert =
    typeof accessReviewReminderState.$inferInsert
export type AccessReviewReviewerAssignmentRow =
    typeof accessReviewReviewerAssignments.$inferSelect
export type AccessReviewReviewerAssignmentInsert =
    typeof accessReviewReviewerAssignments.$inferInsert
