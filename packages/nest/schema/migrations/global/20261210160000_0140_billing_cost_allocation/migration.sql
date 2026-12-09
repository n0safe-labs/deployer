-- 0140_billing_cost_allocation.sql
-- B08: the price list a usage figure is valued with, the cost centres a
-- project is attributed to, and the budgets watched over them.
--
-- ── WHY A PRICE SHEET IS VERSIONED ─────────────────────────────────────────
-- A showback report must be reproducible. If an operator edited the rate of an
-- active sheet, every past report would silently re-price. Versioning plus a
-- status lifecycle (`draft` → `active` → `archived`) means a report can cite
-- the exact sheet and window it used, and rotating a price creates a new row.
--
-- ── WHY ONE ACTIVE SHEET PER CURRENCY ─────────────────────────────────────
-- Two active `usd` sheets would make every lookup depend on row order. The
-- partial unique index below makes that ambiguity impossible: activation
-- archives the previous sheet in the same transaction.
--
-- ── WHY THE ENVIRONMENT SENTINEL IS '*' ───────────────────────────────────
-- An assignment may cover a whole project or one environment of it. `'*'` is
-- explicit; NULL would be indistinguishable from "not recorded", and the
-- unique key has to include the sentinel to prevent a duplicate assignment.
--
-- ── WHY BUDGETS AND ALERTS ARE SEPARATE ───────────────────────────────────
-- A budget is an intention (amount, period, thresholds, recipients). An alert
-- is the observed fact that a threshold was crossed. The unique key on
-- `(budget_id, period_start, threshold_percent)` is the idempotency of a
-- replayed evaluation: the same overspend never sends a second alert.
--
-- Money is integer minor units: `bigint` here, never `numeric` or `float`.

CREATE TABLE IF NOT EXISTS "price_sheet" (
    "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "version"        integer NOT NULL,
    "name"           text NOT NULL,
    "currency"       text NOT NULL,
    "status"         text DEFAULT 'draft' NOT NULL,
    "effective_from" timestamp with time zone DEFAULT now() NOT NULL,
    "effective_to"   timestamp with time zone,
    "created_by"     text,
    "created_at"     timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"     timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "price_sheet_version_check"
        CHECK ("version" > 0),
    CONSTRAINT "price_sheet_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$'),
    CONSTRAINT "price_sheet_status_check"
        CHECK ("status" IN ('draft', 'active', 'archived'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "price_sheet_version_key"
    ON "price_sheet" ("version");
--> statement-breakpoint

-- At most one ACTIVE sheet per currency. Drafts and archives are excluded, so
-- a planned version can coexist with the live one.
CREATE UNIQUE INDEX IF NOT EXISTS "price_sheet_active_currency_key"
    ON "price_sheet" ("currency")
    WHERE "status" = 'active';
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "price_sheet_rate" (
    "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "price_sheet_id"  uuid NOT NULL,
    "metric"          text NOT NULL,
    "unit"            text NOT NULL,
    "unit_size"       bigint NOT NULL,
    "price_minor"     bigint NOT NULL,
    "created_at"      timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"      timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "price_sheet_rate_price_sheet_id_price_sheet_id_fk"
        FOREIGN KEY ("price_sheet_id") REFERENCES "price_sheet"("id")
        ON DELETE CASCADE,
    CONSTRAINT "price_sheet_rate_metric_check"
        CHECK ("metric" IN ('cpu_core_seconds', 'memory_byte_seconds', 'egress_bytes', 'storage_byte_seconds')),
    CONSTRAINT "price_sheet_rate_unit_size_check"
        CHECK ("unit_size" > 0),
    CONSTRAINT "price_sheet_rate_price_minor_check"
        CHECK ("price_minor" >= 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "price_sheet_rate_sheet_metric_key"
    ON "price_sheet_rate" ("price_sheet_id", "metric");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cost_centre" (
    "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "name"            text NOT NULL,
    "code"            text NOT NULL,
    "description"     text,
    "created_at"      timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"      timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "cost_centre_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "cost_centre_org_code_key"
    ON "cost_centre" ("organization_id", "code");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cost_centre_org_idx"
    ON "cost_centre" ("organization_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cost_centre_assignment" (
    "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "cost_centre_id"  uuid NOT NULL,
    "project_id"      uuid NOT NULL,
    "environment"     text DEFAULT '*' NOT NULL,
    "created_at"      timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"      timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "cost_centre_assignment_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "cost_centre_assignment_cost_centre_id_cost_centre_id_fk"
        FOREIGN KEY ("cost_centre_id") REFERENCES "cost_centre"("id")
        ON DELETE CASCADE
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "cost_centre_assignment_org_project_environment_key"
    ON "cost_centre_assignment" ("organization_id", "project_id", "environment");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cost_centre_assignment_cost_centre_idx"
    ON "cost_centre_assignment" ("cost_centre_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "budget" (
    "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "name"            text NOT NULL,
    "scope"           text NOT NULL,
    "project_id"      uuid,
    "cost_centre_id"  uuid,
    "environment"     text,
    "amount_minor"    bigint NOT NULL,
    "currency"        text NOT NULL,
    "period"          text DEFAULT 'monthly' NOT NULL,
    "thresholds"      integer[] DEFAULT ARRAY[50, 80, 100] NOT NULL,
    "notify_emails"   text[] DEFAULT '{}'::text[] NOT NULL,
    "enabled"         boolean DEFAULT true NOT NULL,
    "created_at"      timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"      timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "budget_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    -- A budget naming a cost centre must not outlive it; the centre is a
    -- reporting key and deleting it silently would orphan the ceiling.
    CONSTRAINT "budget_cost_centre_id_cost_centre_id_fk"
        FOREIGN KEY ("cost_centre_id") REFERENCES "cost_centre"("id")
        ON DELETE RESTRICT,
    CONSTRAINT "budget_scope_check"
        CHECK ("scope" IN ('organization', 'project', 'cost_centre')),
    CONSTRAINT "budget_amount_minor_check"
        CHECK ("amount_minor" >= 0),
    CONSTRAINT "budget_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$'),
    CONSTRAINT "budget_period_check"
        CHECK ("period" IN ('monthly', 'quarterly', 'annual')),
    -- `scope` decides which subject column is meaningful. A mismatched row
    -- would be a budget the evaluator silently ignores, so it is refused.
    CONSTRAINT "budget_scope_subject_check" CHECK (
        ("scope" = 'organization'
            AND "project_id" IS NULL
            AND "cost_centre_id" IS NULL)
        OR ("scope" = 'project'
            AND "project_id" IS NOT NULL
            AND "cost_centre_id" IS NULL)
        OR ("scope" = 'cost_centre'
            AND "cost_centre_id" IS NOT NULL
            AND "project_id" IS NULL)
    )
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "budget_org_name_key"
    ON "budget" ("organization_id", "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "budget_org_enabled_idx"
    ON "budget" ("organization_id", "enabled");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "budget_alert" (
    "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "budget_id"             uuid NOT NULL,
    "organization_id"       text NOT NULL,
    "period_start"          timestamp with time zone NOT NULL,
    "period_end"            timestamp with time zone NOT NULL,
    "threshold_percent"     integer NOT NULL,
    "observed_amount_minor" bigint NOT NULL,
    "currency"              text NOT NULL,
    "status"                text DEFAULT 'recorded' NOT NULL,
    "acknowledged_by"       text,
    "acknowledged_at"       timestamp with time zone,
    "created_at"            timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "budget_alert_budget_id_budget_id_fk"
        FOREIGN KEY ("budget_id") REFERENCES "budget"("id")
        ON DELETE CASCADE,
    CONSTRAINT "budget_alert_threshold_percent_check"
        CHECK ("threshold_percent" BETWEEN 1 AND 100),
    CONSTRAINT "budget_alert_observed_amount_minor_check"
        CHECK ("observed_amount_minor" >= 0),
    CONSTRAINT "budget_alert_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$'),
    CONSTRAINT "budget_alert_status_check"
        CHECK ("status" IN ('recorded', 'acknowledged'))
);
--> statement-breakpoint

-- One alert per budget, period and threshold: a replayed evaluation is a
-- no-op instead of a second notification.
CREATE UNIQUE INDEX IF NOT EXISTS "budget_alert_budget_period_threshold_key"
    ON "budget_alert" ("budget_id", "period_start", "threshold_percent");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "budget_alert_org_created_idx"
    ON "budget_alert" ("organization_id", "created_at");
