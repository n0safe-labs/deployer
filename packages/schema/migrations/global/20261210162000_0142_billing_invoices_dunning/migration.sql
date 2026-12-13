-- 0142_billing_invoices_dunning.sql
-- B08: invoices, their immutable line items, the status timeline, and the
-- dunning attempts that chase a failed payment.
--
-- ── WHY THE HEADER AND LINES ARE SEPARATE ─────────────────────────────────
-- A line is a priced fact; the header is the document that sums it and carries
-- the tax decision. An ISSUED invoice must stay exactly as issued even after a
-- rate sheet is archived or a project is renamed, so lines copy description,
-- unit and price. The foreign keys to the price sheet are attribution, not the
-- source of truth.
--
-- ── WHY THE TOTALS ARE CHECKED IN THE DATABASE ────────────────────────────
-- `total = subtotal + tax` and `amount_due = total - amount_paid` are
-- arithmetic identities, not preferences. A row where a partial write produced
-- a total no line can explain must never persist. A paid amount above the total
-- is likewise invalid; a credit note is a separate invoice, not a negative
-- payment.
--
-- ── WHY `void` IS EXCLUDED FROM THE PERIOD UNIQUENESS ─────────────────────
-- One live invoice per account and period is the rule, but a voided invoice is
-- a cancelled document that must keep its number. Excluding `void` lets the
-- period be re-issued without reusing the void row.
--
-- ── WHY THE EVENT LEDGER USES bigserial ───────────────────────────────────
-- Status transitions are appended in order and read as a timeline; a bigserial
-- id gives that order without a timestamp tie-break. `from_status` is nullable
-- because the first event has no predecessor.
--
-- ── WHY DUNNING HAS AN EXPLICIT attempt_number ────────────────────────────
-- The retry schedule is policy. `(invoice_id, attempt_number)` is the
-- idempotency key, so a retried scheduler tick updates the attempt it already
-- planned instead of charging twice.
--
-- Money is integer minor units (`bigint`); only the measured `quantity` is
-- fractional, and it is `numeric(30, 6)` so the multiplication can be replayed
-- exactly.

CREATE TABLE IF NOT EXISTS "billing_invoice" (
    "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id"     text NOT NULL,
    "billing_account_id"  uuid NOT NULL,
    "number"              text NOT NULL,
    "status"              text DEFAULT 'draft' NOT NULL,
    "currency"            text NOT NULL,
    "subtotal_minor"      bigint DEFAULT 0 NOT NULL,
    "tax_minor"           bigint DEFAULT 0 NOT NULL,
    "total_minor"         bigint DEFAULT 0 NOT NULL,
    "amount_paid_minor"   bigint DEFAULT 0 NOT NULL,
    "amount_due_minor"    bigint DEFAULT 0 NOT NULL,
    "tax_rate_bps"        integer DEFAULT 0 NOT NULL,
    "tax_behavior"        text DEFAULT 'exclusive' NOT NULL,
    "tax_reverse_charge"  boolean DEFAULT false NOT NULL,
    "period_start"        timestamp with time zone NOT NULL,
    "period_end"          timestamp with time zone NOT NULL,
    "issued_at"           timestamp with time zone,
    "due_at"              timestamp with time zone,
    "paid_at"             timestamp with time zone,
    "voided_at"           timestamp with time zone,
    "provider"            text DEFAULT 'manual' NOT NULL,
    "provider_invoice_id" text,
    "price_sheet_id"      uuid,
    "notes"               text,
    "created_at"          timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"          timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_invoice_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_invoice_billing_account_id_billing_account_id_fk"
        FOREIGN KEY ("billing_account_id") REFERENCES "billing_account"("id")
        ON DELETE CASCADE,
    -- Attribution only: the lines carry the exact rates they used, so losing
    -- the sheet pointer does not change the amount.
    CONSTRAINT "billing_invoice_price_sheet_id_price_sheet_id_fk"
        FOREIGN KEY ("price_sheet_id") REFERENCES "price_sheet"("id")
        ON DELETE SET NULL,
    CONSTRAINT "billing_invoice_status_check"
        CHECK ("status" IN ('draft', 'open', 'past_due', 'paid', 'void', 'uncollectible')),
    CONSTRAINT "billing_invoice_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$'),
    CONSTRAINT "billing_invoice_subtotal_minor_check"
        CHECK ("subtotal_minor" >= 0),
    CONSTRAINT "billing_invoice_tax_minor_check"
        CHECK ("tax_minor" >= 0),
    CONSTRAINT "billing_invoice_total_minor_check"
        CHECK ("total_minor" >= 0),
    CONSTRAINT "billing_invoice_amount_paid_minor_check"
        CHECK ("amount_paid_minor" >= 0),
    CONSTRAINT "billing_invoice_amount_due_minor_check"
        CHECK ("amount_due_minor" >= 0),
    CONSTRAINT "billing_invoice_tax_rate_bps_check"
        CHECK ("tax_rate_bps" BETWEEN 0 AND 10000),
    CONSTRAINT "billing_invoice_tax_behavior_check"
        CHECK ("tax_behavior" IN ('exclusive', 'inclusive')),
    CONSTRAINT "billing_invoice_provider_check"
        CHECK ("provider" IN ('manual', 'stripe')),
    CONSTRAINT "billing_invoice_period_check"
        CHECK ("period_end" > "period_start"),
    CONSTRAINT "billing_invoice_total_identity_check"
        CHECK ("total_minor" = "subtotal_minor" + "tax_minor"),
    CONSTRAINT "billing_invoice_paid_identity_check"
        CHECK ("amount_paid_minor" <= "total_minor"
            AND "amount_due_minor" = "total_minor" - "amount_paid_minor")
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_invoice_number_key"
    ON "billing_invoice" ("number");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_invoice_account_period_key"
    ON "billing_invoice" ("billing_account_id", "period_start", "period_end")
    WHERE "status" <> 'void';
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_invoice_provider_invoice_key"
    ON "billing_invoice" ("provider", "provider_invoice_id")
    WHERE "provider_invoice_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_invoice_org_created_idx"
    ON "billing_invoice" ("organization_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_invoice_account_status_idx"
    ON "billing_invoice" ("billing_account_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "billing_invoice_line" (
    "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "invoice_id"          uuid NOT NULL,
    "kind"                text NOT NULL,
    "description"         text NOT NULL,
    "metric"              text,
    "quantity"            numeric(30, 6) DEFAULT 0 NOT NULL,
    "unit"                text,
    "unit_size"           bigint,
    "unit_price_minor"    bigint,
    "amount_minor"        bigint NOT NULL,
    "currency"            text NOT NULL,
    "project_id"          uuid,
    "environment"         text,
    "cost_centre_id"      uuid,
    "price_sheet_id"      uuid,
    "price_sheet_rate_id" uuid,
    "created_at"          timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_invoice_line_invoice_id_billing_invoice_id_fk"
        FOREIGN KEY ("invoice_id") REFERENCES "billing_invoice"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_invoice_line_cost_centre_id_cost_centre_id_fk"
        FOREIGN KEY ("cost_centre_id") REFERENCES "cost_centre"("id")
        ON DELETE SET NULL,
    CONSTRAINT "billing_invoice_line_price_sheet_id_price_sheet_id_fk"
        FOREIGN KEY ("price_sheet_id") REFERENCES "price_sheet"("id")
        ON DELETE SET NULL,
    CONSTRAINT "billing_invoice_line_price_sheet_rate_id_price_sheet_rate_id_fk"
        FOREIGN KEY ("price_sheet_rate_id") REFERENCES "price_sheet_rate"("id")
        ON DELETE SET NULL,
    CONSTRAINT "billing_invoice_line_kind_check"
        CHECK ("kind" IN ('usage', 'subscription', 'adjustment', 'tax')),
    CONSTRAINT "billing_invoice_line_metric_check"
        CHECK ("metric" IS NULL OR "metric" IN ('cpu_core_seconds', 'memory_byte_seconds', 'egress_bytes', 'storage_byte_seconds')),
    CONSTRAINT "billing_invoice_line_quantity_check"
        CHECK ("quantity" >= 0),
    CONSTRAINT "billing_invoice_line_unit_size_check"
        CHECK ("unit_size" IS NULL OR "unit_size" > 0),
    CONSTRAINT "billing_invoice_line_unit_price_check"
        CHECK ("unit_price_minor" IS NULL OR "unit_price_minor" >= 0),
    CONSTRAINT "billing_invoice_line_amount_check"
        CHECK ("amount_minor" >= 0),
    CONSTRAINT "billing_invoice_line_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$')
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_invoice_line_invoice_idx"
    ON "billing_invoice_line" ("invoice_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "billing_invoice_event" (
    "id"          bigserial PRIMARY KEY NOT NULL,
    "invoice_id"  uuid NOT NULL,
    "from_status" text,
    "to_status"   text NOT NULL,
    "actor"       text NOT NULL,
    "reason"      text,
    "created_at"  timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_invoice_event_invoice_id_billing_invoice_id_fk"
        FOREIGN KEY ("invoice_id") REFERENCES "billing_invoice"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_invoice_event_actor_check"
        CHECK ("actor" IN ('manual', 'webhook', 'system'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_invoice_event_invoice_id_idx"
    ON "billing_invoice_event" ("invoice_id", "id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "billing_dunning_attempt" (
    "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "invoice_id"          uuid NOT NULL,
    "attempt_number"      integer NOT NULL,
    "status"              text NOT NULL,
    "scheduled_for"       timestamp with time zone,
    "attempted_at"        timestamp with time zone,
    "next_retry_at"       timestamp with time zone,
    "error"               text,
    "provider_error_code" text,
    "created_at"          timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_dunning_attempt_invoice_id_billing_invoice_id_fk"
        FOREIGN KEY ("invoice_id") REFERENCES "billing_invoice"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_dunning_attempt_number_check"
        CHECK ("attempt_number" > 0),
    CONSTRAINT "billing_dunning_attempt_status_check"
        CHECK ("status" IN ('scheduled', 'attempted', 'succeeded', 'failed', 'skipped'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_dunning_attempt_invoice_attempt_key"
    ON "billing_dunning_attempt" ("invoice_id", "attempt_number");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_dunning_attempt_invoice_attempt_idx"
    ON "billing_dunning_attempt" ("invoice_id", "attempt_number");
