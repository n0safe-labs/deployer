-- 0141_billing_accounts_subscriptions.sql
-- B08: the tenant's commercial account, its payment methods, the plan prices,
-- the subscription it is on, checkout hand-offs, and raw provider webhooks.
--
-- ── WHY AN ACCOUNT IS SEPARATE FROM AN ORGANIZATION ────────────────────────
-- An organization is an identity/tenant fact; an account is a commercial one.
-- An installation may run with no billing provider at all, and an account may
-- be invoiced manually. Keeping the row optional (and the provider closed to
-- `manual`/`stripe`) is what lets those modes coexist without a null-riddled
-- organization row.
--
-- ── WHY NO CARD DATA IS STORED ────────────────────────────────────────────
-- `billing_payment_method` keeps the provider's payment-method id plus display
-- metadata (`brand`, `last4`, expiry). It never stores a PAN or a CVC. `last4`
-- is CHECKed as exactly four digits so a malformed provider payload cannot
-- smuggle a longer number into a field the console renders.
--
-- ── WHY THE PROVIDER IDS ARE UNIQUE ───────────────────────────────────────
-- Webhooks replay. `(provider, provider_customer_id)`, `(provider,
-- provider_subscription_id)`, `(provider, provider_session_id)` and
-- `(provider, provider_event_id)` are the idempotency keys that make a replay
-- find the existing row instead of applying a payment twice.
--
-- ── WHY AT MOST ONE CURRENT SUBSCRIPTION ──────────────────────────────────
-- The plan a tenant is on must have one answer. The partial unique index covers
-- every non-terminal state; `canceled` rows are excluded so the history stays
-- queryable.
--
-- Money is integer minor units: `bigint` here, never `numeric` or `float`.

CREATE TABLE IF NOT EXISTS "billing_account" (
    "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id"       text NOT NULL,
    "display_name"          text NOT NULL,
    "billing_email"         text,
    "currency"              text DEFAULT 'usd' NOT NULL,
    "status"                text DEFAULT 'active' NOT NULL,
    "provider"              text DEFAULT 'manual' NOT NULL,
    "provider_customer_id"  text,
    "tax_id"                text,
    "tax_rate_bps"          integer DEFAULT 0 NOT NULL,
    "tax_exempt"            boolean DEFAULT false NOT NULL,
    "address"               jsonb DEFAULT '{}'::jsonb NOT NULL,
    "metadata"              jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at"            timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"            timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_account_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_account_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$'),
    CONSTRAINT "billing_account_status_check"
        CHECK ("status" IN ('active', 'suspended', 'closed')),
    CONSTRAINT "billing_account_provider_check"
        CHECK ("provider" IN ('manual', 'stripe')),
    CONSTRAINT "billing_account_tax_rate_bps_check"
        CHECK ("tax_rate_bps" BETWEEN 0 AND 10000)
);
--> statement-breakpoint

-- One commercial account per tenant: a second row would make "which currency
-- is this tenant billed in?" depend on query order.
CREATE UNIQUE INDEX IF NOT EXISTS "billing_account_org_key"
    ON "billing_account" ("organization_id");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_account_provider_customer_key"
    ON "billing_account" ("provider", "provider_customer_id")
    WHERE "provider_customer_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "billing_payment_method" (
    "id"                         uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "billing_account_id"         uuid NOT NULL,
    "provider"                   text NOT NULL,
    "provider_payment_method_id" text,
    "type"                       text NOT NULL,
    "brand"                      text,
    "last4"                      text,
    "exp_month"                  integer,
    "exp_year"                   integer,
    "is_default"                 boolean DEFAULT false NOT NULL,
    "created_at"                 timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"                 timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_payment_method_billing_account_id_billing_account_id_fk"
        FOREIGN KEY ("billing_account_id") REFERENCES "billing_account"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_payment_method_provider_check"
        CHECK ("provider" IN ('manual', 'stripe')),
    CONSTRAINT "billing_payment_method_type_check"
        CHECK ("type" IN ('card', 'bank_transfer', 'manual')),
    CONSTRAINT "billing_payment_method_last4_check"
        CHECK ("last4" IS NULL OR "last4" ~ '^[0-9]{4}$'),
    CONSTRAINT "billing_payment_method_exp_month_check"
        CHECK ("exp_month" IS NULL OR "exp_month" BETWEEN 1 AND 12)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_payment_method_provider_ref_key"
    ON "billing_payment_method" ("provider", "provider_payment_method_id")
    WHERE "provider_payment_method_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_payment_method_account_idx"
    ON "billing_payment_method" ("billing_account_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "billing_plan_price" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "plan_id"       text NOT NULL,
    "currency"      text NOT NULL,
    "amount_minor"  bigint NOT NULL,
    "interval"      text DEFAULT 'month' NOT NULL,
    "active"        boolean DEFAULT true NOT NULL,
    "created_at"    timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"    timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_plan_price_plan_id_platform_plans_id_fk"
        FOREIGN KEY ("plan_id") REFERENCES "platform_plans"("id")
        ON DELETE RESTRICT,
    CONSTRAINT "billing_plan_price_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$'),
    CONSTRAINT "billing_plan_price_amount_minor_check"
        CHECK ("amount_minor" >= 0),
    CONSTRAINT "billing_plan_price_interval_check"
        CHECK ("interval" IN ('month', 'year'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_plan_price_plan_currency_interval_key"
    ON "billing_plan_price" ("plan_id", "currency", "interval");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_plan_price_currency_active_idx"
    ON "billing_plan_price" ("currency", "active");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "billing_subscription" (
    "id"                       uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "billing_account_id"       uuid NOT NULL,
    "organization_id"          text NOT NULL,
    "plan_id"                  text NOT NULL,
    "status"                   text NOT NULL,
    "provider"                 text DEFAULT 'manual' NOT NULL,
    "provider_subscription_id" text,
    "quantity"                 integer DEFAULT 1 NOT NULL,
    "current_period_start"     timestamp with time zone,
    "current_period_end"       timestamp with time zone,
    "cancel_at_period_end"     boolean DEFAULT false NOT NULL,
    "canceled_at"              timestamp with time zone,
    "trial_ends_at"            timestamp with time zone,
    "created_at"               timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"               timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_subscription_billing_account_id_billing_account_id_fk"
        FOREIGN KEY ("billing_account_id") REFERENCES "billing_account"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_subscription_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_subscription_plan_id_platform_plans_id_fk"
        FOREIGN KEY ("plan_id") REFERENCES "platform_plans"("id")
        ON DELETE RESTRICT,
    CONSTRAINT "billing_subscription_status_check"
        CHECK ("status" IN ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused', 'canceled')),
    CONSTRAINT "billing_subscription_provider_check"
        CHECK ("provider" IN ('manual', 'stripe')),
    CONSTRAINT "billing_subscription_quantity_check"
        CHECK ("quantity" > 0)
);
--> statement-breakpoint

-- One non-terminal subscription per account; canceled rows keep history.
CREATE UNIQUE INDEX IF NOT EXISTS "billing_subscription_account_current_key"
    ON "billing_subscription" ("billing_account_id")
    WHERE "status" IN ('incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused');
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_subscription_provider_ref_key"
    ON "billing_subscription" ("provider", "provider_subscription_id")
    WHERE "provider_subscription_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_subscription_org_status_idx"
    ON "billing_subscription" ("organization_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "billing_checkout_session" (
    "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "billing_account_id"    uuid NOT NULL,
    "organization_id"       text NOT NULL,
    "plan_id"               text NOT NULL,
    "provider"              text NOT NULL,
    "provider_session_id"   text,
    "status"                text DEFAULT 'open' NOT NULL,
    "url"                   text,
    "amount_minor"          bigint,
    "currency"              text NOT NULL,
    "idempotency_key"       text NOT NULL,
    "expires_at"            timestamp with time zone,
    "completed_at"          timestamp with time zone,
    "metadata"              jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at"            timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"            timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_checkout_session_billing_account_id_billing_account_id_fk"
        FOREIGN KEY ("billing_account_id") REFERENCES "billing_account"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_checkout_session_plan_id_platform_plans_id_fk"
        FOREIGN KEY ("plan_id") REFERENCES "platform_plans"("id")
        ON DELETE RESTRICT,
    CONSTRAINT "billing_checkout_session_provider_check"
        CHECK ("provider" IN ('manual', 'stripe')),
    CONSTRAINT "billing_checkout_session_status_check"
        CHECK ("status" IN ('open', 'completed', 'expired', 'canceled', 'failed')),
    CONSTRAINT "billing_checkout_session_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$')
);
--> statement-breakpoint

-- A double-clicked "Upgrade" must return the first session, not open a second.
CREATE UNIQUE INDEX IF NOT EXISTS "billing_checkout_session_org_idempotency_key"
    ON "billing_checkout_session" ("organization_id", "idempotency_key");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "billing_checkout_session_provider_session_key"
    ON "billing_checkout_session" ("provider", "provider_session_id")
    WHERE "provider_session_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_checkout_session_account_created_idx"
    ON "billing_checkout_session" ("billing_account_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "billing_webhook_event" (
    "id"                 uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "provider"           text NOT NULL,
    "provider_event_id"  text NOT NULL,
    "event_type"         text NOT NULL,
    "payload"            jsonb NOT NULL,
    "signature_verified" boolean DEFAULT false NOT NULL,
    "status"             text DEFAULT 'received' NOT NULL,
    "error"              text,
    "received_at"        timestamp with time zone DEFAULT now() NOT NULL,
    "processed_at"       timestamp with time zone,
    CONSTRAINT "billing_webhook_event_provider_check"
        CHECK ("provider" IN ('stripe')),
    CONSTRAINT "billing_webhook_event_status_check"
        CHECK ("status" IN ('received', 'processed', 'ignored', 'failed'))
);
--> statement-breakpoint

-- The provider's idempotency: a replay finds the row instead of applying twice.
CREATE UNIQUE INDEX IF NOT EXISTS "billing_webhook_event_provider_event_key"
    ON "billing_webhook_event" ("provider", "provider_event_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_webhook_event_provider_received_idx"
    ON "billing_webhook_event" ("provider", "received_at");
