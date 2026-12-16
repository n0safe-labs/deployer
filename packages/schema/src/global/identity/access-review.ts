import { sql } from 'drizzle-orm'
import {
    bigserial,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { organization } from './organization'

/**
 * Access recertification (`B07`): campaigns, their frozen grant snapshot, and an
 * append-only history.
 *
 * ── WHY THESE TABLES ARE SEPARATE FROM THE GRANTS ───────────────────────────
 * A review is evidence: it records what access existed at one instant, who
 * decided to keep or revoke each grant, and what the platform actually did. A
 * live `authz_grants` row changes (a role is edited, a grant expires), so it
 * cannot also be the ledger of what was reviewed. The campaign freezes the
 * grant into `access_review_item.grant_snapshot`; `grant_ref` holds only the
 * identifiers needed to revoke it later.
 *
 * ── WHY `grant_key` IS A COLUMN ────────────────────────────────────────────
 * The idempotency we need is "one item per grant per campaign". Postgres can
 * express that as a unique index over a deterministic text key, but not over
 * `md5(grant_ref::text)` inside a table declaration. `grant_key` is computed by
 * the BFF from the kind and the exact ref (SHA-256 of canonical JSON), so a
 * re-run of the snapshot inserts nothing twice.
 *
 * ── WHY STATUS/RECURRENCE/DECISION ARE TEXT + CHECK ───────────────────────
 * The same reason as `organization_member.role`: adding a state is a normal
 * migration, not an enum swap that locks every reader. An unknown string fails
 * at the row, which is where the writer that invented it can be found.
 *
 * ── WHY THE ITEM IS NOT DELETED ON A FAILED REVOKE ────────────────────────
 * `apply_error` is the honest record that the platform decided to revoke and
 * the identity service refused. A silent skip would let a campaign claim
 * "completed" while the access still exists; the item stays, the campaign
 * stays active, and the error is visible in the auditor export.
 *
 * Identity remains the only writer of the underlying grant tables. The BFF
 * writes these three tables (its own screens) and calls identity for the
 * revocation.
 */

export const accessReviewCampaign = pgTable(
    'access_review_campaign',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The tenant the snapshot belongs to. Text matches `organization.id`. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        /** A human name for the cycle ("Q1 2027 owners"). */
        name: text('name').notNull(),
        /**
         * `organization` = everyone in the tenant; `project` = grants on one project;
         * `role` = the holders of one role (its assignments, plus its platform-role accounts
         * when the role is a system one).
         */
        scope: text('scope')
            .$type<'organization' | 'project' | 'role'>()
            .notNull(),
        /** The project a `project` campaign reviews; null for an organization/role one. */
        projectId: text('project_id'),
        /** The role a `role` campaign reviews; null unless `scope` is `role`. */
        roleId: text('role_id'),
        /** The role's slug, copied at create so the campaign still reads if the role is deleted. */
        roleName: text('role_name'),
        status: text('status')
            .$type<'draft' | 'active' | 'completed' | 'cancelled'>()
            .notNull()
            .default('draft'),
        /** When the next cycle should open; `none` creates no successor. */
        recurrence: text('recurrence')
            .$type<'none' | 'monthly' | 'quarterly' | 'annual'>()
            .notNull()
            .default('none'),
        /** The deadline the reviewers work against. Null = no deadline. */
        dueAt: timestamp('due_at', { withTimezone: true }),
        /** Accounts asked to review. Stored as strings because identity ids are text. */
        reviewerUserIds: jsonb('reviewer_user_ids')
            .$type<readonly string[]>()
            .notNull()
            .default([]),
        /** The account that composed the campaign; never the only reviewer of itself. */
        createdBy: text('created_by').notNull(),
        /** When the snapshot was taken and the campaign opened. */
        startedAt: timestamp('started_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        /**
         * The campaign this one was generated from. The partial unique index below
         * makes a recurrence create exactly one successor, even if completion is
         * retried after a network failure.
         */
        previousCampaignId: uuid('previous_campaign_id'),
        /** The deadline computed for the NEXT cycle, kept on the campaign that produced it. */
        nextDueAt: timestamp('next_due_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('access_review_campaign_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        index('access_review_campaign_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        index('access_review_campaign_project_idx').on(table.projectId),
        index('access_review_campaign_role_idx').on(table.roleId),
        // A campaign may have at most one direct successor. NULLs are excluded so the
        // first campaign of every chain (and every `none` recurrence) is unaffected.
        uniqueIndex('access_review_campaign_previous_uidx')
            .on(table.previousCampaignId)
            .where(sql`${table.previousCampaignId} is not null`),
        check(
            'access_review_campaign_scope_check',
            sql`${table.scope} in ('organization', 'project', 'role')`
        ),
        check(
            'access_review_campaign_scope_project_check',
            sql`(${table.scope} = 'organization' and ${table.projectId} is null and ${table.roleId} is null) or (${table.scope} = 'project' and ${table.projectId} is not null and ${table.roleId} is null) or (${table.scope} = 'role' and ${table.roleId} is not null and ${table.projectId} is null)`
        ),
        check(
            'access_review_campaign_status_check',
            sql`${table.status} in ('draft', 'active', 'completed', 'cancelled')`
        ),
        check(
            'access_review_campaign_recurrence_check',
            sql`${table.recurrence} in ('none', 'monthly', 'quarterly', 'annual')`
        ),
    ]
)

/**
 * One grant inside one campaign, frozen at snapshot time.
 *
 * `subject_label` is a display copy, never an authority: identity ids are the
 * keys. The snapshot carries the name and email the reviewer saw, because a
 * deleted account would otherwise turn a past review into a list of ids.
 */
export const accessReviewItem = pgTable(
    'access_review_item',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        campaignId: uuid('campaign_id')
            .notNull()
            .references(() => accessReviewCampaign.id, {
                onDelete: 'cascade',
            }),
        /** The account the grant belongs to. */
        subjectUserId: text('subject_user_id').notNull(),
        /** Name (and, when known, email) captured at snapshot time. */
        subjectLabel: text('subject_label').notNull(),
        /** Which identity write removes it. `platform_role` has no grant row to remove. */
        grantKind: text('grant_kind')
            .$type<
                | 'organization_member'
                | 'role_grant'
                | 'platform_role'
                | 'project_collaborator'
                | 'group_grant'
            >()
            .notNull(),
        /**
         * The exact identifiers the apply step needs: organizationId, role,
         * scopeType/scopeId and the grant id (null for a membership row, which
         * identity removes by organization + user).
         */
        grantRef: jsonb('grant_ref').$type<Record<string, unknown>>().notNull(),
        /** What the reviewer sees: role, scope, effect, source, name and email. */
        grantSnapshot: jsonb('grant_snapshot')
            .$type<Record<string, unknown>>()
            .notNull(),
        /** SHA-256 over the canonical (kind, grantRef). UNIQUE per campaign. */
        grantKey: text('grant_key').notNull(),
        /** Null until a reviewer decides. */
        decision: text('decision').$type<'keep' | 'revoke' | 'flag'>(),
        decidedBy: text('decided_by'),
        decidedAt: timestamp('decided_at', { withTimezone: true }),
        /** The reviewer's optional sentence. Never used for authorization. */
        note: text('note'),
        /** Set only after identity confirmed the revoke. */
        appliedAt: timestamp('applied_at', { withTimezone: true }),
        /** The identity refusal, verbatim enough to diagnose; null after a successful apply. */
        applyError: text('apply_error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('access_review_item_campaign_grant_uidx').on(
            table.campaignId,
            table.grantKey
        ),
        // The deterministic export and the item list read in this order.
        index('access_review_item_campaign_subject_idx').on(
            table.campaignId,
            table.subjectLabel,
            table.grantKey
        ),
        check(
            'access_review_item_grant_kind_check',
            sql`${table.grantKind} in ('organization_member', 'role_grant', 'platform_role', 'project_collaborator', 'group_grant')`
        ),
        check(
            'access_review_item_decision_check',
            sql`${table.decision} is null or ${table.decision} in ('keep', 'revoke', 'flag')`
        ),
    ]
)

/**
 * Append-only campaign history.
 *
 * `id` is a bigserial and the read index is `(campaign_id, id)`: history is a
 * chronological scan, not a state reconstruction. There is no update path.
 * `detail` is deliberately free-form JSON so a new event kind (a future
 * "reminder-sent") does not need a table change; it must never hold a secret.
 */
export const accessReviewEvent = pgTable(
    'access_review_event',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        campaignId: uuid('campaign_id')
            .notNull()
            .references(() => accessReviewCampaign.id, {
                onDelete: 'cascade',
            }),
        /** The item a decision/apply event is about; null for campaign-level events. */
        itemId: uuid('item_id'),
        kind: text('kind')
            .$type<
                | 'campaign-created'
                | 'campaign-started'
                | 'decision-recorded'
                | 'applied'
                | 'apply-failed'
                | 'completed'
                | 'cancelled'
                | 'recurred'
            >()
            .notNull(),
        /** Who acted; null for a system-computed recurrence. */
        actorUserId: text('actor_user_id'),
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('access_review_event_campaign_idx').on(
            table.campaignId,
            table.id
        ),
        check(
            'access_review_event_kind_check',
            sql`${table.kind} in ('campaign-created', 'campaign-started', 'decision-recorded', 'applied', 'apply-failed', 'completed', 'cancelled', 'recurred')`
        ),
    ]
)

/**
 * One reminder attempt for a campaign. A refusal records why no reminder was
 * sent (`dependency` names the missing channel or configuration, `reason` the
 * operator-facing sentence).
 */
export const accessReviewReminder = pgTable(
    'access_review_reminder',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        campaignId: uuid('campaign_id')
            .notNull()
            .references(() => accessReviewCampaign.id, {
                onDelete: 'cascade',
            }),
        requestedBy: text('requested_by').notNull(),
        status: text('status').$type<'sent' | 'refused'>().notNull(),
        dependency: text('dependency'),
        reason: text('reason').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('access_review_reminder_campaign_created_idx').on(
            table.campaignId,
            table.createdAt
        ),
        check(
            'access_review_reminder_status_check',
            sql`${table.status} in ('sent', 'refused')`
        ),
        check(
            'access_review_reminder_reason_check',
            sql`length(btrim(${table.reason})) > 0`
        ),
        check(
            'access_review_reminder_refused_dependency_check',
            sql`${table.status} <> 'refused' or ${table.dependency} is not null`
        ),
    ]
)

export type AccessReviewCampaignRow = typeof accessReviewCampaign.$inferSelect
export type AccessReviewItemRow = typeof accessReviewItem.$inferSelect
export type AccessReviewEventRow = typeof accessReviewEvent.$inferSelect
export type AccessReviewReminderRow = typeof accessReviewReminder.$inferSelect
export type AccessReviewReminderInsert =
    typeof accessReviewReminder.$inferInsert
