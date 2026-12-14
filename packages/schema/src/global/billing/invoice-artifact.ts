import { sql } from 'drizzle-orm'
import {
    bytea,
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { organization } from '../identity/organization'

import { billingAccount } from './account'
import { billingInvoice } from './invoice'

/**
 * Stored invoice PDF artifacts (`D07`): the rendered document of one invoice.
 *
 * ── WHY THE BYTES ARE STORED, NOT RE-RENDERED ON EVERY READ ────────────────
 * A downloaded invoice is evidence: the bytes a customer received must be
 * reproducible even after the seller identity settings or a price sheet
 * change. Rendering stores one artifact per invoice (`invoice_id` unique);
 * regenerating replaces the row via upsert, and `sha256` says which bytes a
 * given download carried. The artifact is addressable by invoice id behind
 * the same tenant-scoped billing access as the invoice itself.
 *
 * ── WHY THE TAX IDS ARE SNAPSHOTTED ────────────────────────────────────────
 * The PDF carries the seller and buyer tax identities that were configured
 * at render time. Keeping `seller_tax_id` / `buyer_tax_id` beside the bytes
 * lets a later dispute be answered without trusting today's settings. The
 * renderer refuses (a typed error naming the exact missing setting) rather
 * than persisting a PDF with blank identity fields, so a row here always
 * has both.
 *
 * Money amounts stay on the invoice header/lines; this table stores only
 * the document and its provenance (`byte_length`, `sha256`, `filename`).
 */

/** The one media type this artifact kind renders. */
export type BillingInvoiceArtifactMediaType = 'application/pdf'

export const billingInvoiceArtifact = pgTable(
    'billing_invoice_artifact',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        billingAccountId: uuid('billing_account_id')
            .notNull()
            .references(() => billingAccount.id, { onDelete: 'cascade' }),
        /** One stored PDF per invoice; regeneration upserts this row. */
        invoiceId: uuid('invoice_id')
            .notNull()
            .references(() => billingInvoice.id, { onDelete: 'cascade' }),
        /** The invoice number at render time, snapshotted for the filename. */
        number: text('number').notNull(),
        filename: text('filename').notNull(),
        mediaType: text('media_type')
            .$type<BillingInvoiceArtifactMediaType>()
            .notNull()
            .default('application/pdf'),
        byteLength: integer('byte_length').notNull(),
        /** Hex SHA-256 of `content`, so a download can be verified. */
        sha256: text('sha256').notNull(),
        /** The rendered PDF bytes (Postgres `bytea`). */
        content: bytea('content').notNull(),
        /** Seller tax identity used at render time (never blank; see header). */
        sellerTaxId: text('seller_tax_id').notNull(),
        /** Buyer tax identity used at render time (never blank; see header). */
        buyerTaxId: text('buyer_tax_id').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // Addressable by invoice id: one artifact per invoice.
        uniqueIndex('billing_invoice_artifact_invoice_key').on(table.invoiceId),
        index('billing_invoice_artifact_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        check(
            'billing_invoice_artifact_media_type_check',
            sql`${table.mediaType} = 'application/pdf'`
        ),
        check(
            'billing_invoice_artifact_byte_length_check',
            sql`${table.byteLength} > 0`
        ),
        check(
            'billing_invoice_artifact_sha256_check',
            sql`${table.sha256} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'billing_invoice_artifact_seller_tax_id_check',
            sql`${table.sellerTaxId} <> ''`
        ),
        check(
            'billing_invoice_artifact_buyer_tax_id_check',
            sql`${table.buyerTaxId} <> ''`
        ),
    ]
)

export type BillingInvoiceArtifactRow =
    typeof billingInvoiceArtifact.$inferSelect
export type NewBillingInvoiceArtifactRow =
    typeof billingInvoiceArtifact.$inferInsert
