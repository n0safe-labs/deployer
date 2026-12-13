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

import { organization } from '../identity/organization'
import { platformPlans } from '../platform/app-config'

/**
 * Monetization: the tenant's billing account, its payment methods, the
 * subscription the organization is on, checkout hand-offs, and the raw
 * provider events that make them trustworthy (`B08`).
 *
 * ── WHY AN ACCOUNT IS SEPARATE FROM AN ORGANIZATION ────────────────────────
 * An organization is an identity/tenant fact; an account is a commercial one.
 * An installation may run without billing at all, an organization may be
 * invoiced manually, and a payment provider customer id belongs to the account
 * rather than to the tenant. Keeping the account optional is what lets the
 * platform operate in `manual` mode with no provider configured.
 *
 * ── WHY `provider` IS A CLOSED VOCABULARY ──────────────────────────────────
 * `manual` is a real provider: an operator marks an invoice paid or a
 * subscription active without a network call. `stripe` is the only external
 * integration implemented today. The CHECK keeps a typo from creating a third
 * mode that no adapter handles.
 *
 * ── WHY THE PROVIDER IDS ARE STORED, NOT THE CARD ──────────────────────────
 * `billing_payment_method` stores the provider's payment-method id plus display
 * metadata (`brand`, `last4`, expiry). It never stores a PAN or a CVC. The
 * partial unique indexes make a webhook replay idempotent instead of creating a
 * duplicate subscription or checkout.
 *
 * ── WHY WEBHOOK EVENTS ARE PERSISTED ───────────────────────────────────────
 * A provider retries a delivery it believes failed. `(provider,
 * provider_event_id)` is the idempotency key: the handler looks up the event,
 * and a replay returns the stored outcome instead of applying a payment twice.
 * `payload` is retained because it is the evidence of what the provider said.
 *
 * Money is integer minor units (`bigint`), never `numeric`/`float`.
 */

/** The account lifecycle; mirrors the CHECK in migration 0141. */
export type BillingAccountStatus = 'active' | 'suspended' | 'closed'

/** The closed provider vocabulary; `manual` needs no network. */
export type BillingProvider = 'manual' | 'stripe'

/** The stored payment-method kinds; only `manual` has no provider id. */
export type BillingPaymentMethodType = 'card' | 'bank_transfer' | 'manual'

/** A recurring price interval; mirrors the CHECK. */
export type BillingPlanInterval = 'month' | 'year'

/**
 * The subscription lifecycle. It mirrors the provider's states closely enough
 * to map without guessing: `incomplete` has not paid, `trialing` has not been
 * charged yet, `past_due` is retrying, `unpaid` exhausted retries, `paused` is
 * suspended by the provider, and `canceled` is terminal.
 */
export type BillingSubscriptionStatus =
    | 'incomplete'
    | 'trialing'
    | 'active'
    | 'past_due'
    | 'unpaid'
    | 'paused'
    | 'canceled'

/** A checkout hand-off that may still be open in the provider's browser flow. */
export type BillingCheckoutStatus =
    'open' | 'completed' | 'expired' | 'canceled' | 'failed'

/** The webhook pipeline's own state, separate from the provider's delivery. */
export type BillingWebhookStatus =
    'received' | 'processed' | 'ignored' | 'failed'

/**
 * The commercial account of one organization.
 *
 * One account per organization: the unique index on `organization_id` is the
 * rule. A second row would make "which currency is this tenant billed in?"
 * depend on query order. `provider_customer_id` is unique per provider so a
 * provider customer cannot be claimed by two accounts.
 *
 * `tax_rate_bps` is basis points (0 = 0%, 10000 = 100%) because a percentage
 * that must multiply minor units cannot be a float. `tax_exempt` and
 * `tax_reverse_charge` live on the invoice instead: exemption is a property of
 * the account, but whether reverse charge applied is a property of the sale.
 */
export const billingAccount = pgTable(
    'billing_account',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        displayName: text('display_name').notNull(),
        billingEmail: text('billing_email'),
        /** The currency new invoices are issued in; lowercase ISO-4217. */
        currency: text('currency').notNull().default('usd'),
        status: text('status')
            .$type<BillingAccountStatus>()
            .notNull()
            .default('active'),
        provider: text('provider')
            .$type<BillingProvider>()
            .notNull()
            .default('manual'),
        /** The provider's customer id; null in `manual` mode. */
        providerCustomerId: text('provider_customer_id'),
        taxId: text('tax_id'),
        /** Basis points applied to a taxable subtotal (0..10000). */
        taxRateBps: integer('tax_rate_bps').notNull().default(0),
        taxExempt: boolean('tax_exempt').notNull().default(false),
        /** Billing address as the provider expects it; empty until entered. */
        address: jsonb('address')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        /** Provider-specific annotations; never authorization input. */
        metadata: jsonb('metadata')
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
        // One commercial account per tenant.
        uniqueIndex('billing_account_org_key').on(table.organizationId),
        uniqueIndex('billing_account_provider_customer_key')
            .on(table.provider, table.providerCustomerId)
            .where(sql`${table.providerCustomerId} IS NOT NULL`),
        check(
            'billing_account_currency_check',
            sql`${table.currency} ~ '^[a-z]{3}$'`
        ),
        check(
            'billing_account_status_check',
            sql`${table.status} IN ('active', 'suspended', 'closed')`
        ),
        check(
            'billing_account_provider_check',
            sql`${table.provider} IN ('manual', 'stripe')`
        ),
        check(
            'billing_account_tax_rate_bps_check',
            sql`${table.taxRateBps} BETWEEN 0 AND 10000`
        ),
    ]
)

/**
 * A payment method the provider holds.
 *
 * ── WHY NOTHING SENSITIVE IS STORED ────────────────────────────────────────
 * The row is a pointer plus display metadata. `last4` is checked as exactly
 * four digits so a malformed provider payload cannot smuggle a longer number
 * into a field the console renders. A `manual` method legitimately has neither
 * a provider id nor a card display.
 */
export const billingPaymentMethod = pgTable(
    'billing_payment_method',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        billingAccountId: uuid('billing_account_id')
            .notNull()
            .references(() => billingAccount.id, { onDelete: 'cascade' }),
        provider: text('provider').$type<BillingProvider>().notNull(),
        /** The provider's pm_… id; null for a manual method. */
        providerPaymentMethodId: text('provider_payment_method_id'),
        type: text('type').$type<BillingPaymentMethodType>().notNull(),
        /** Card brand as the provider labels it (`visa`, `mastercard`, …). */
        brand: text('brand'),
        /** Last four digits only; never the full number. */
        last4: text('last4'),
        expMonth: integer('exp_month'),
        expYear: integer('exp_year'),
        isDefault: boolean('is_default').notNull().default(false),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('billing_payment_method_provider_ref_key')
            .on(table.provider, table.providerPaymentMethodId)
            .where(sql`${table.providerPaymentMethodId} IS NOT NULL`),
        // The account screen lists the methods of one account.
        index('billing_payment_method_account_idx').on(table.billingAccountId),
        check(
            'billing_payment_method_provider_check',
            sql`${table.provider} IN ('manual', 'stripe')`
        ),
        check(
            'billing_payment_method_type_check',
            sql`${table.type} IN ('card', 'bank_transfer', 'manual')`
        ),
        check(
            'billing_payment_method_last4_check',
            sql`${table.last4} IS NULL OR ${table.last4} ~ '^[0-9]{4}$'`
        ),
        check(
            'billing_payment_method_exp_month_check',
            sql`${table.expMonth} IS NULL OR ${table.expMonth} BETWEEN 1 AND 12`
        ),
    ]
)

/**
 * What a plan costs in a currency for a billing interval.
 *
 * ── WHY PRICES ARE ROWS, NOT COLUMNS ON THE PLAN ───────────────────────────
 * `platform_plans` is the capacity catalogue; it is intentionally free of
 * billing state. A plan can be sold monthly in USD and annually in EUR, and an
 * installation can enable or retire a currency without editing the catalogue.
 * `active` parks a price without losing its history; the unique key keeps one
 * price per plan/currency/interval.
 */
export const billingPlanPrice = pgTable(
    'billing_plan_price',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        planId: text('plan_id')
            .notNull()
            .references(() => platformPlans.id, { onDelete: 'restrict' }),
        currency: text('currency').notNull(),
        /** Price of one interval in the plan's currency, in minor units. */
        amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
        interval: text('interval')
            .$type<BillingPlanInterval>()
            .notNull()
            .default('month'),
        /** False retires the price without deleting the history. */
        active: boolean('active').notNull().default(true),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('billing_plan_price_plan_currency_interval_key').on(
            table.planId,
            table.currency,
            table.interval
        ),
        // The plan screen reads the active prices of one currency.
        index('billing_plan_price_currency_active_idx').on(
            table.currency,
            table.active
        ),
        check(
            'billing_plan_price_currency_check',
            sql`${table.currency} ~ '^[a-z]{3}$'`
        ),
        check(
            'billing_plan_price_amount_minor_check',
            sql`${table.amountMinor} >= 0`
        ),
        check(
            'billing_plan_price_interval_check',
            sql`${table.interval} IN ('month', 'year')`
        ),
    ]
)

/**
 * The organization's current subscription.
 *
 * ── WHY AT MOST ONE CURRENT SUBSCRIPTION ───────────────────────────────────
 * The plan a tenant is on must have one answer. The partial unique index on
 * `billing_account_id` covers every non-terminal state; canceled rows are
 * excluded so the history remains queryable. Changing a plan therefore updates
 * the current row (or cancels and inserts in one transaction), never adds a
 * second live one.
 *
 * `quantity` is the seat count billed for; it is an integer because a
 * fractional seat cannot be invoiced. The period timestamps are the provider's
 * reported window, not a locally computed one.
 */
export const billingSubscription = pgTable(
    'billing_subscription',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        billingAccountId: uuid('billing_account_id')
            .notNull()
            .references(() => billingAccount.id, { onDelete: 'cascade' }),
        /** Denormalised for tenant-scoped reads; the account owns the same org. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        planId: text('plan_id')
            .notNull()
            .references(() => platformPlans.id, { onDelete: 'restrict' }),
        status: text('status').$type<BillingSubscriptionStatus>().notNull(),
        provider: text('provider')
            .$type<BillingProvider>()
            .notNull()
            .default('manual'),
        /** The provider's sub_… id; null in `manual` mode. */
        providerSubscriptionId: text('provider_subscription_id'),
        /** Seats billed for; a fractional seat cannot be invoiced. */
        quantity: integer('quantity').notNull().default(1),
        currentPeriodStart: timestamp('current_period_start', {
            withTimezone: true,
        }),
        currentPeriodEnd: timestamp('current_period_end', {
            withTimezone: true,
        }),
        cancelAtPeriodEnd: boolean('cancel_at_period_end')
            .notNull()
            .default(false),
        canceledAt: timestamp('canceled_at', { withTimezone: true }),
        trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // One non-terminal subscription per account; canceled rows keep history.
        uniqueIndex('billing_subscription_account_current_key')
            .on(table.billingAccountId)
            .where(
                sql`${table.status} IN ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused')`
            ),
        uniqueIndex('billing_subscription_provider_ref_key')
            .on(table.provider, table.providerSubscriptionId)
            .where(sql`${table.providerSubscriptionId} IS NOT NULL`),
        // The tenant billing screen lists this organization's current state.
        index('billing_subscription_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'billing_subscription_status_check',
            sql`${table.status} IN ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused', 'canceled')`
        ),
        check(
            'billing_subscription_provider_check',
            sql`${table.provider} IN ('manual', 'stripe')`
        ),
        check(
            'billing_subscription_quantity_check',
            sql`${table.quantity} > 0`
        ),
    ]
)

/**
 * A checkout hand-off, keyed by the caller's idempotency key.
 *
 * ── WHY THE IDEMPOTENCY KEY IS IN THE DATABASE ─────────────────────────────
 * A double-clicked "Upgrade" must not open two provider sessions. The unique
 * key on `(organization_id, idempotency_key)` makes the second request return
 * the first session. `provider_session_id` is separately unique so a webhook
 * that names a session can find its row without scanning metadata.
 */
export const billingCheckoutSession = pgTable(
    'billing_checkout_session',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        billingAccountId: uuid('billing_account_id')
            .notNull()
            .references(() => billingAccount.id, { onDelete: 'cascade' }),
        /** Copied for the tenant-scoped read; no FK because the account owns it. */
        organizationId: text('organization_id').notNull(),
        planId: text('plan_id')
            .notNull()
            .references(() => platformPlans.id, { onDelete: 'restrict' }),
        provider: text('provider').$type<BillingProvider>().notNull(),
        /** The provider's checkout session id; null while not created. */
        providerSessionId: text('provider_session_id'),
        status: text('status')
            .$type<BillingCheckoutStatus>()
            .notNull()
            .default('open'),
        /** The hosted checkout URL, when the provider returned one. */
        url: text('url'),
        amountMinor: bigint('amount_minor', { mode: 'number' }),
        currency: text('currency').notNull(),
        /** The caller-supplied key that makes a retried create idempotent. */
        idempotencyKey: text('idempotency_key').notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        /** Provider-specific annotations; never authorization input. */
        metadata: jsonb('metadata')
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
        uniqueIndex('billing_checkout_session_org_idempotency_key').on(
            table.organizationId,
            table.idempotencyKey
        ),
        uniqueIndex('billing_checkout_session_provider_session_key')
            .on(table.provider, table.providerSessionId)
            .where(sql`${table.providerSessionId} IS NOT NULL`),
        index('billing_checkout_session_account_created_idx').on(
            table.billingAccountId,
            table.createdAt
        ),
        check(
            'billing_checkout_session_provider_check',
            sql`${table.provider} IN ('manual', 'stripe')`
        ),
        check(
            'billing_checkout_session_status_check',
            sql`${table.status} IN ('open', 'completed', 'expired', 'canceled', 'failed')`
        ),
        check(
            'billing_checkout_session_currency_check',
            sql`${table.currency} ~ '^[a-z]{3}$'`
        ),
    ]
)

/**
 * Every provider webhook delivery, including ignored and failed ones.
 *
 * ── WHY THE ROW IS WRITTEN BEFORE THE HANDLER RUNS ─────────────────────────
 * If the handler fails, the delivery must still be visible: `status = 'failed'`
 * with `error` is how an operator replays it. `signature_verified` records the
 * decision separately from the outcome, because an unsigned payload must be
 * rejected even when its shape is valid. The unique key is the provider's
 * idempotency, so a retry updates one row instead of applying twice.
 */
export const billingWebhookEvent = pgTable(
    'billing_webhook_event',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        provider: text('provider').$type<'stripe'>().notNull(),
        /** The provider's event id; the idempotency key. */
        providerEventId: text('provider_event_id').notNull(),
        eventType: text('event_type').notNull(),
        /** The raw event, retained as evidence of what the provider said. */
        payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
        /** False for a delivery that failed verification and was not applied. */
        signatureVerified: boolean('signature_verified')
            .notNull()
            .default(false),
        status: text('status')
            .$type<BillingWebhookStatus>()
            .notNull()
            .default('received'),
        /** The failure message, bounded; null when processed or ignored. */
        error: text('error'),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        processedAt: timestamp('processed_at', { withTimezone: true }),
    },
    (table) => [
        // A provider replay finds the existing row instead of applying twice.
        uniqueIndex('billing_webhook_event_provider_event_key').on(
            table.provider,
            table.providerEventId
        ),
        // The operator queue reads newest-first deliveries per provider.
        index('billing_webhook_event_provider_received_idx').on(
            table.provider,
            table.receivedAt
        ),
        check(
            'billing_webhook_event_provider_check',
            sql`${table.provider} IN ('stripe')`
        ),
        check(
            'billing_webhook_event_status_check',
            sql`${table.status} IN ('received', 'processed', 'ignored', 'failed')`
        ),
    ]
)

export type BillingAccountRow = typeof billingAccount.$inferSelect
export type NewBillingAccountRow = typeof billingAccount.$inferInsert
export type BillingPaymentMethodRow = typeof billingPaymentMethod.$inferSelect
export type NewBillingPaymentMethodRow =
    typeof billingPaymentMethod.$inferInsert
export type BillingPlanPriceRow = typeof billingPlanPrice.$inferSelect
export type NewBillingPlanPriceRow = typeof billingPlanPrice.$inferInsert
export type BillingSubscriptionRow = typeof billingSubscription.$inferSelect
export type NewBillingSubscriptionRow = typeof billingSubscription.$inferInsert
export type BillingCheckoutSessionRow =
    typeof billingCheckoutSession.$inferSelect
export type NewBillingCheckoutSessionRow =
    typeof billingCheckoutSession.$inferInsert
export type BillingWebhookEventRow = typeof billingWebhookEvent.$inferSelect
export type NewBillingWebhookEventRow = typeof billingWebhookEvent.$inferInsert
