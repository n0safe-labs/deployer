import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

import { projects } from './deployment'

/**
 * PROJECT OWNERSHIP-TRANSFER OFFERS (E02, migration 0213).
 *
 * A transfer is an OFFER, not an immediate hand-over: the owner proposes,
 * and the target must accept before `projects.owner_id` (and the matching
 * collaborator rows) move. The offer row freezes the preview the target
 * accepted — role/capability changes, quota and billing notes — in
 * `preview`, so acceptance applies what was shown even if memberships have
 * since shifted; the service re-checks the refusal conditions at accept
 * time and expires the offer instead of applying a stale preview.
 *
 * The partial unique index allows at most one `pending` offer per project:
 * a second proposal while one is live is a `TRANSFER_PENDING` refusal, not
 * a competing offer. Resolved rows (accepted, declined, cancelled,
 * expired) leave the index and stay as the audit trail of the hand-over.
 *
 * `status` is open text typed by {@link ProjectTransferOfferStatus} with a
 * DB check for the closed vocabulary — the same split as
 * `watch_subscriptions.resource_kind`. `from_user_id <> to_user_id` is
 * checked because an owner "transferring" to themselves is a caller bug,
 * not a no-op to paper over.
 *
 * Plain `timestamp` (no time zone) with a JS default on `created_at`, like
 * the neighbouring project tables (`projects`, `watch_subscriptions`).
 */

/** The offer lifecycle. Closed vocabulary; enforced by the DB check below. */
export const projectTransferOfferStatuses = [
    'pending',
    'accepted',
    'declined',
    'cancelled',
    'expired',
] as const
export type ProjectTransferOfferStatus =
    (typeof projectTransferOfferStatuses)[number]

export const projectTransferOffers = pgTable(
    'project_transfer_offer',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        fromUserId: text('from_user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        toUserId: text('to_user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        status: text('status')
            .$type<ProjectTransferOfferStatus>()
            .notNull()
            .default('pending'),
        /**
         * The preview frozen at offer time (`projectTransferPreviewSchema`
         * in project-contracts is the wire shape). JSONB only: the schema
         * package does not depend on the contracts package.
         */
        preview: jsonb('preview').$type<Record<string, unknown>>().notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        expiresAt: timestamp('expires_at').notNull(),
        resolvedAt: timestamp('resolved_at'),
        resolvedBy: text('resolved_by').references(() => user.id, {
            onDelete: 'set null',
        }),
    },
    (table) => [
        check(
            'project_transfer_offer_status_check',
            sql`${table.status} in ('pending', 'accepted', 'declined', 'cancelled', 'expired')`
        ),
        check(
            'project_transfer_offer_from_to_check',
            sql`${table.fromUserId} <> ${table.toUserId}`
        ),
        index('project_transfer_offer_project_idx').on(table.projectId),
        // "Offers awaiting me", per status.
        index('project_transfer_offer_to_idx').on(table.toUserId, table.status),
        // At most one live offer per project (see header).
        uniqueIndex('project_transfer_offer_pending_uidx')
            .on(table.projectId)
            .where(sql`${table.status} = 'pending'`),
    ]
)

/** Singular alias: the table name itself is singular (`project_transfer_offer`). */
export const projectTransferOffer = projectTransferOffers

export type ProjectTransferOfferRow = typeof projectTransferOffers.$inferSelect
export type NewProjectTransferOfferRow =
    typeof projectTransferOffers.$inferInsert
