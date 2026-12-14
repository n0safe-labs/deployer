import { sql } from 'drizzle-orm'
import {
    bigint,
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { organization } from '../identity/organization'

import { billingAccount } from './account'

/**
 * Self-serve plan changes (`D07`): the applied-change ledger a billing
 * history screen reads.
 *
 * ── WHY A SEPARATE LEDGER WHEN `billing_subscription` EXISTS ───────────────
 * The subscription row is the CURRENT state (one live row per account); it
 * cannot answer "what did the last three changes cost and when did they take
 * effect?" without rewriting history on every change. A plan change therefore
 * updates the subscription through the existing account/Stripe path AND
 * appends one row here. The row is evidence, not authority: it snapshots the
 * plan ids, seat counts and prorated amount at apply time, so a later price
 * edit cannot rewrite what the operator confirmed.
 *
 * ── WHY THE PLAN IDS ARE PLAIN TEXT, NOT FOREIGN KEYS ──────────────────────
 * `platform_plans` rows can be retired by an operator. A foreign key with
 * `ON DELETE SET NULL` / `RESTRICT` would either erase or block on a past
 * change; the ledger keeps the id the operator actually picked (`to_plan_id`)
 * as a snapshot. `billing_subscription.plan_id` remains the FK-guarded
 * current-state pointer.
 *
 * `audit_ref` is the platform-audit event id (as text) of the
 * `billing.plan_change.applied` row written beside this one; null only when
 * the audit append itself failed after the provider applied the change (the
 * audited attempt is logged by the recorder's quiet path either way).
 *
 * Money is integer minor units (`bigint`), signed here because a downgrade
 * proration is a credit (negative), unlike invoice amounts which are
 * non-negative documents.
 */

/** The closed provider vocabulary; mirrors `billing_account.provider`. */
export type BillingPlanChangeProvider = 'manual' | 'stripe'

export const billingPlanChange = pgTable(
    'billing_plan_change',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        billingAccountId: uuid('billing_account_id')
            .notNull()
            .references(() => billingAccount.id, { onDelete: 'cascade' }),
        /** Plan before the change; null when there was no subscription. */
        fromPlanId: text('from_plan_id'),
        /** Plan picked from the stored price sheet; a snapshot, not an FK. */
        toPlanId: text('to_plan_id').notNull(),
        /** Seats billed before; 0 when there was no subscription. */
        fromSeats: integer('from_seats').notNull().default(0),
        /** Seats billed after the change; the subscription `quantity`. */
        toSeats: integer('to_seats').notNull(),
        /**
         * Prorated charge (positive) or credit (negative) for the remainder
         * of the period at apply time, in minor units of `currency`.
         */
        proratedChargeMinor: bigint('prorated_charge_minor', {
            mode: 'number',
        }).notNull(),
        currency: text('currency').notNull(),
        /** When the change took effect; the preview's `effectiveAt`. */
        effectiveAt: timestamp('effective_at', {
            withTimezone: true,
        }).notNull(),
        provider: text('provider').$type<BillingPlanChangeProvider>().notNull(),
        /** Platform-audit event id as text; null only if that append failed. */
        auditRef: text('audit_ref'),
        /** Who applied it (user id / display label), snapshotted at apply time. */
        actorUserId: text('actor_user_id'),
        actorLabel: text('actor_label'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // The billing history screen lists one tenant's changes newest first.
        index('billing_plan_change_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        index('billing_plan_change_account_created_idx').on(
            table.billingAccountId,
            table.createdAt
        ),
        check(
            'billing_plan_change_currency_check',
            sql`${table.currency} ~ '^[a-z]{3}$'`
        ),
        check(
            'billing_plan_change_from_seats_check',
            sql`${table.fromSeats} >= 0`
        ),
        check('billing_plan_change_to_seats_check', sql`${table.toSeats} > 0`),
        check(
            'billing_plan_change_provider_check',
            sql`${table.provider} IN ('manual', 'stripe')`
        ),
    ]
)

export type BillingPlanChangeRow = typeof billingPlanChange.$inferSelect
export type NewBillingPlanChangeRow = typeof billingPlanChange.$inferInsert
