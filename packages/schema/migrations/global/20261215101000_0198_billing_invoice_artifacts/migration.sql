-- 0198_billing_invoice_artifacts.sql
-- D07: stored invoice PDF artifacts, one per invoice. The renderer writes
-- the bytes here (`bytea`) beside their SHA-256 and byte length, so a
-- downloaded invoice is reproducible evidence even after seller settings or
-- a price sheet change. Regeneration upserts the single row per invoice.
--
-- ── WHY THE TAX IDS ARE SNAPSHOTTED AND NON-BLANK ──────────────────────────
-- A PDF with a blank seller/buyer tax identity is worse than no PDF: the
-- renderer refuses with a typed error naming the exact missing setting, so
-- a persisted artifact always carries both ids. The CHECKs keep a future
-- writer from persisting the blank case the renderer exists to prevent.
--
-- ── WHY `bytea` AND NOT AN EXTERNAL OBJECT STORE ───────────────────────────
-- An invoice PDF is small (lines of text), must be addressable by invoice
-- id behind the tenant permission check, and has no other consumer. Keeping
-- the bytes with the document row makes backup/restore and the repository
-- transaction story identical to every other billing row; no new storage
-- dependency is introduced for one document kind.

CREATE TABLE IF NOT EXISTS "billing_invoice_artifact" (
    "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id"   text NOT NULL,
    "billing_account_id" uuid NOT NULL,
    "invoice_id"        uuid NOT NULL,
    "number"            text NOT NULL,
    "filename"          text NOT NULL,
    "media_type"        text DEFAULT 'application/pdf' NOT NULL,
    "byte_length"       integer NOT NULL,
    "sha256"            text NOT NULL,
    "content"           bytea NOT NULL,
    "seller_tax_id"     text NOT NULL,
    "buyer_tax_id"      text NOT NULL,
    "created_at"        timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"        timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_invoice_artifact_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_invoice_artifact_billing_account_id_billing_account_id_fk"
        FOREIGN KEY ("billing_account_id") REFERENCES "billing_account"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_invoice_artifact_invoice_id_billing_invoice_id_fk"
        FOREIGN KEY ("invoice_id") REFERENCES "billing_invoice"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_invoice_artifact_media_type_check"
        CHECK ("media_type" = 'application/pdf'),
    CONSTRAINT "billing_invoice_artifact_byte_length_check"
        CHECK ("byte_length" > 0),
    CONSTRAINT "billing_invoice_artifact_sha256_check"
        CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "billing_invoice_artifact_seller_tax_id_check"
        CHECK ("seller_tax_id" <> ''),
    CONSTRAINT "billing_invoice_artifact_buyer_tax_id_check"
        CHECK ("buyer_tax_id" <> '')
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_invoice_artifact_invoice_key"
    ON "billing_invoice_artifact" ("invoice_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_invoice_artifact_org_created_idx"
    ON "billing_invoice_artifact" ("organization_id", "created_at");
