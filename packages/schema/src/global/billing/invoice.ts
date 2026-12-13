import { sql } from 'drizzle-orm'
import {
    bigint,
    bigserial,
    boolean,
    check,
    index,
    integer,
    numeric,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { organization } from '../identity/organization'

import { billingAccount } from './account'
import { costCentre, priceSheet, priceSheetRate } from './cost-allocation'

/**
 * Invoicing: the invoice, its immutable line items, the status ledger a
 * collector reads, and the dunning attempts that chase a failed payment
 * (`B08`).
 *
 * ── WHY THE HEADER AND LINES ARE SEPARATE ─────────────────────────────────
 * A line is a priced fact (`quantity × unit_price` at a cited rate); the header
 * is the document that sums them and carries the tax decision. Recomputing the
 * header from the lines on every read would be fine for a draft, but an ISSUED
 * invoice must remain exactly as issued even after a rate sheet is archived or
 * a project is renamed. Lines therefore copy description, unit and price; the
 * foreign keys to the price sheet are attribution, not the source of truth.
 *
 * ── WHY TOTALS ARE CHECKED IN THE DATABASE ────────────────────────────────
 * `total = subtotal + tax` and `amount_due = total - amount_paid` are
 * arithmetic identities, not preferences. The CHECK refuses a row where a
 * partial write or a buggy handler produced a total that no line can explain.
 * A paid amount above the total is likewise invalid; a credit note is a
 * separate invoice, not a negative payment.
 *
 * ── WHY `void` IS EXCLUDED FROM THE PERIOD UNIQUENESS ─────────────────────
 * One live invoice per account and period is the rule, but a voided invoice is
 * a cancelled document that must keep its number. Excluding `void` lets the
 * period be re-issued without reusing the void row.
 *
 * ── WHY THE EVENT LEDGER USES bigserial ───────────────────────────────────
 * Status transitions are appended in order and read as a timeline; a bigserial
 * id gives that order without a timestamp tie-break. `from_status` is nullable
 * because the first event has no predecessor.
 *
 * Money is integer minor units (`bigint`); only the measured `quantity` is
 * fractional, and it is `numeric(30, 6)` so the multiplication can be replayed
 * exactly.
 */

/** The invoice lifecycle; mirrors the CHECK in migration 0142. */
export type BillingInvoiceStatus =
    'draft' | 'open' | 'past_due' | 'paid' | 'void' | 'uncollectible'

/** How tax is applied to the displayed subtotal; mirrors the CHECK. */
export type BillingTaxBehavior = 'exclusive' | 'inclusive'

/** Who caused a status transition; mirrors the CHECK. */
export type BillingInvoiceActor = 'manual' | 'webhook' | 'system'

/** A line is usage, the plan fee, a correction, or the tax line itself. */
export type BillingInvoiceLineKind =
    'usage' | 'subscription' | 'adjustment' | 'tax'

/** A dunning attempt's outcome; mirrors the CHECK. */
export type BillingDunningStatus =
    'scheduled' | 'attempted' | 'succeeded' | 'failed' | 'skipped'

/**
 * The invoice document.
 *
 * ── WHY period_start/period_end ARE REQUIRED ON A DRAFT ───────────────────
 * The period is the identity of the bill: preview, create-draft and the
 * one-live-invoice-per-period rule all key on it. A draft without a period
 * could not be regenerated or compared.
 *
 * `price_sheet_id` is the sheet the draft was priced with. It is nullable and
 * `ON DELETE SET NULL` because an archived sheet may eventually be removed;
 * the line rows keep the exact rates they used, so losing the pointer does not
 * change the amount.
 */
export const billingInvoice = pgTable(
    'billing_invoice',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        billingAccountId: uuid('billing_account_id')
            .notNull()
            .references(() => billingAccount.id, { onDelete: 'cascade' }),
        /** The human invoice number; unique and never reused. */
        number: text('number').notNull(),
        status: text('status')
            .$type<BillingInvoiceStatus>()
            .notNull()
            .default('draft'),
        currency: text('currency').notNull(),
        /** Sum of the non-tax lines, in minor units. */
        subtotalMinor: bigint('subtotal_minor', { mode: 'number' })
            .notNull()
            .default(0),
        /** The tax line's amount; 0 when the invoice is not taxed. */
        taxMinor: bigint('tax_minor', { mode: 'number' }).notNull().default(0),
        /** `subtotal + tax`, enforced by CHECK. */
        totalMinor: bigint('total_minor', { mode: 'number' })
            .notNull()
            .default(0),
        amountPaidMinor: bigint('amount_paid_minor', { mode: 'number' })
            .notNull()
            .default(0),
        /** `total - paid`, enforced by CHECK. */
        amountDueMinor: bigint('amount_due_minor', { mode: 'number' })
            .notNull()
            .default(0),
        /** Basis points actually applied to this invoice (0..10000). */
        taxRateBps: integer('tax_rate_bps').notNull().default(0),
        taxBehavior: text('tax_behavior')
            .$type<BillingTaxBehavior>()
            .notNull()
            .default('exclusive'),
        /** True when the buyer accounts for the tax (B2B reverse charge). */
        taxReverseCharge: boolean('tax_reverse_charge')
            .notNull()
            .default(false),
        periodStart: timestamp('period_start', {
            withTimezone: true,
        }).notNull(),
        periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
        issuedAt: timestamp('issued_at', { withTimezone: true }),
        dueAt: timestamp('due_at', { withTimezone: true }),
        paidAt: timestamp('paid_at', { withTimezone: true }),
        voidedAt: timestamp('voided_at', { withTimezone: true }),
        provider: text('provider')
            .$type<'manual' | 'stripe'>()
            .notNull()
            .default('manual'),
        /** The provider's invoice id; null in `manual` mode. */
        providerInvoiceId: text('provider_invoice_id'),
        /** Attribution only; lines carry the exact rates they were priced at. */
        priceSheetId: uuid('price_sheet_id').references(() => priceSheet.id, {
            onDelete: 'set null',
        }),
        notes: text('notes'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // An invoice number is unique for the installation.
        uniqueIndex('billing_invoice_number_key').on(table.number),
        // One LIVE invoice per account and period; a voided one keeps its number.
        uniqueIndex('billing_invoice_account_period_key')
            .on(table.billingAccountId, table.periodStart, table.periodEnd)
            .where(sql`${table.status} <> 'void'`),
        uniqueIndex('billing_invoice_provider_invoice_key')
            .on(table.provider, table.providerInvoiceId)
            .where(sql`${table.providerInvoiceId} IS NOT NULL`),
        // The tenant invoice list, newest first.
        index('billing_invoice_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        // The account screen filters invoices by status.
        index('billing_invoice_account_status_idx').on(
            table.billingAccountId,
            table.status
        ),
        check(
            'billing_invoice_status_check',
            sql`${table.status} IN ('draft', 'open', 'past_due', 'paid', 'void', 'uncollectible')`
        ),
        check(
            'billing_invoice_currency_check',
            sql`${table.currency} ~ '^[a-z]{3}$'`
        ),
        check(
            'billing_invoice_subtotal_minor_check',
            sql`${table.subtotalMinor} >= 0`
        ),
        check('billing_invoice_tax_minor_check', sql`${table.taxMinor} >= 0`),
        check(
            'billing_invoice_total_minor_check',
            sql`${table.totalMinor} >= 0`
        ),
        check(
            'billing_invoice_amount_paid_minor_check',
            sql`${table.amountPaidMinor} >= 0`
        ),
        check(
            'billing_invoice_amount_due_minor_check',
            sql`${table.amountDueMinor} >= 0`
        ),
        check(
            'billing_invoice_tax_rate_bps_check',
            sql`${table.taxRateBps} BETWEEN 0 AND 10000`
        ),
        check(
            'billing_invoice_tax_behavior_check',
            sql`${table.taxBehavior} IN ('exclusive', 'inclusive')`
        ),
        check(
            'billing_invoice_provider_check',
            sql`${table.provider} IN ('manual', 'stripe')`
        ),
        check(
            'billing_invoice_period_check',
            sql`${table.periodEnd} > ${table.periodStart}`
        ),
        // The arithmetic identities. They are checked here because an issued
        // invoice is evidence: a total no line can explain must never persist.
        check(
            'billing_invoice_total_identity_check',
            sql`${table.totalMinor} = ${table.subtotalMinor} + ${table.taxMinor}`
        ),
        check(
            'billing_invoice_paid_identity_check',
            sql`${table.amountPaidMinor} <= ${table.totalMinor} AND ${table.amountDueMinor} = ${table.totalMinor} - ${table.amountPaidMinor}`
        ),
    ]
)

/**
 * One priced line of an invoice.
 *
 * `quantity` is fractional because usage is measured, not counted in whole
 * units. `unit_size` is the same denominator the price sheet used, copied so
 * the line can be re-derived: `amount = quantity / unit_size × unit_price`
 * rounded once, at the line, to minor units. The CHECK allows a null price on a
 * tax or adjustment line, but an amount is always present and never negative.
 */
export const billingInvoiceLine = pgTable(
    'billing_invoice_line',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        invoiceId: uuid('invoice_id')
            .notNull()
            .references(() => billingInvoice.id, { onDelete: 'cascade' }),
        kind: text('kind').$type<BillingInvoiceLineKind>().notNull(),
        /** Frozen text: a later project/service rename must not rewrite history. */
        description: text('description').notNull(),
        /** One of the four metered dimensions; null for plan/adjustment/tax lines. */
        metric: text('metric').$type<
            | 'cpu_core_seconds'
            | 'memory_byte_seconds'
            | 'egress_bytes'
            | 'storage_byte_seconds'
        >(),
        quantity: numeric('quantity', {
            precision: 30,
            scale: 6,
            mode: 'number',
        })
            .notNull()
            .default(0),
        /** The price sheet's unit label, copied at issue time. */
        unit: text('unit'),
        /** The price sheet's denominator, copied at issue time. */
        unitSize: bigint('unit_size', { mode: 'number' }),
        /** The price of one unit, copied at issue time; null for a tax line. */
        unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }),
        amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
        currency: text('currency').notNull(),
        /** Projects belong to the project service; no local FK. */
        projectId: uuid('project_id'),
        environment: text('environment'),
        /** Attribution only; deleting a centre must not delete the invoice line. */
        costCentreId: uuid('cost_centre_id').references(() => costCentre.id, {
            onDelete: 'set null',
        }),
        priceSheetId: uuid('price_sheet_id').references(() => priceSheet.id, {
            onDelete: 'set null',
        }),
        /** The exact rate row, kept for replay; deleting it leaves the amount. */
        priceSheetRateId: uuid('price_sheet_rate_id').references(
            () => priceSheetRate.id,
            { onDelete: 'set null' }
        ),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // The detail screen reads every line of one invoice.
        index('billing_invoice_line_invoice_idx').on(table.invoiceId),
        check(
            'billing_invoice_line_kind_check',
            sql`${table.kind} IN ('usage', 'subscription', 'adjustment', 'tax')`
        ),
        check(
            'billing_invoice_line_metric_check',
            sql`${table.metric} IS NULL OR ${table.metric} IN ('cpu_core_seconds', 'memory_byte_seconds', 'egress_bytes', 'storage_byte_seconds')`
        ),
        check(
            'billing_invoice_line_quantity_check',
            sql`${table.quantity} >= 0`
        ),
        check(
            'billing_invoice_line_unit_size_check',
            sql`${table.unitSize} IS NULL OR ${table.unitSize} > 0`
        ),
        check(
            'billing_invoice_line_unit_price_check',
            sql`${table.unitPriceMinor} IS NULL OR ${table.unitPriceMinor} >= 0`
        ),
        check(
            'billing_invoice_line_amount_check',
            sql`${table.amountMinor} >= 0`
        ),
        check(
            'billing_invoice_line_currency_check',
            sql`${table.currency} ~ '^[a-z]{3}$'`
        ),
    ]
)

/**
 * The append-only status timeline of one invoice.
 *
 * ── WHY IT IS NOT DERIVED FROM `updated_at` ────────────────────────────────
 * An invoice can go draft → open → past_due → paid, and a webhook and a manual
 * action can race. The timeline records who moved it and why, so a disputed
 * payment has evidence rather than one mutable timestamp. `actor` is a closed
 * vocabulary; `reason` is free text because a manual void needs one.
 */
export const billingInvoiceEvent = pgTable(
    'billing_invoice_event',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        invoiceId: uuid('invoice_id')
            .notNull()
            .references(() => billingInvoice.id, { onDelete: 'cascade' }),
        /** Null on the first event, when the invoice was created. */
        fromStatus: text('from_status').$type<BillingInvoiceStatus>(),
        toStatus: text('to_status').$type<BillingInvoiceStatus>().notNull(),
        actor: text('actor').$type<BillingInvoiceActor>().notNull(),
        reason: text('reason'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // The detail screen reads one invoice's timeline in insertion order.
        index('billing_invoice_event_invoice_id_idx').on(
            table.invoiceId,
            table.id
        ),
        check(
            'billing_invoice_event_actor_check',
            sql`${table.actor} IN ('manual', 'webhook', 'system')`
        ),
    ]
)

/**
 * One dunning attempt against a past-due invoice.
 *
 * ── WHY attempt_number IS EXPLICIT ─────────────────────────────────────────
 * The retry schedule is policy (e.g. day 1, 3, 7). Storing the number makes the
 * schedule reconstructable and lets `(invoice_id, attempt_number)` be the
 * idempotency key: a retried scheduler tick updates the attempt it already
 * planned instead of sending a second charge. `provider_error_code` is kept
 * separate from the human `error` so a dashboard can group declines.
 */
export const billingDunningAttempt = pgTable(
    'billing_dunning_attempt',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        invoiceId: uuid('invoice_id')
            .notNull()
            .references(() => billingInvoice.id, { onDelete: 'cascade' }),
        /** 1-based position in the retry schedule. */
        attemptNumber: integer('attempt_number').notNull(),
        status: text('status').$type<BillingDunningStatus>().notNull(),
        scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
        attemptedAt: timestamp('attempted_at', { withTimezone: true }),
        /** When the next attempt is due; null on success or a terminal failure. */
        nextRetryAt: timestamp('next_retry_at', { withTimezone: true }),
        /** Human-readable failure, bounded. */
        error: text('error'),
        /** The provider's machine-readable decline code, when it gave one. */
        providerErrorCode: text('provider_error_code'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('billing_dunning_attempt_invoice_attempt_key').on(
            table.invoiceId,
            table.attemptNumber
        ),
        // The detail screen reads the attempts in schedule order.
        index('billing_dunning_attempt_invoice_attempt_idx').on(
            table.invoiceId,
            table.attemptNumber
        ),
        check(
            'billing_dunning_attempt_number_check',
            sql`${table.attemptNumber} > 0`
        ),
        check(
            'billing_dunning_attempt_status_check',
            sql`${table.status} IN ('scheduled', 'attempted', 'succeeded', 'failed', 'skipped')`
        ),
    ]
)

export type BillingInvoiceRow = typeof billingInvoice.$inferSelect
export type NewBillingInvoiceRow = typeof billingInvoice.$inferInsert
export type BillingInvoiceLineRow = typeof billingInvoiceLine.$inferSelect
export type NewBillingInvoiceLineRow = typeof billingInvoiceLine.$inferInsert
export type BillingInvoiceEventRow = typeof billingInvoiceEvent.$inferSelect
export type NewBillingInvoiceEventRow = typeof billingInvoiceEvent.$inferInsert
export type BillingDunningAttemptRow = typeof billingDunningAttempt.$inferSelect
export type NewBillingDunningAttemptRow =
    typeof billingDunningAttempt.$inferInsert
