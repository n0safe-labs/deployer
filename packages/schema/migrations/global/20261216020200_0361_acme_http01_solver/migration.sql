-- 0361_acme_http01_solver.sql
-- H09 feature 4: persisted ACME HTTP-01 solver accounts, resumable orders,
-- public challenge tokens served at /.well-known/acme-challenge/<token>, and an
-- append-only attempt/refusal ledger. See
-- packages/schema/src/global/fleet/acme-http01.ts (`acmeHttp01Accounts`,
-- `acmeHttp01Orders`, `acmeHttp01Challenges`, `acmeHttp01OrderAttempts`).
--
-- ── WHY TWO ENCRYPTED COLUMNS ────────────────────────────────────────────────
-- `account_key_sealed` and `certificate_private_key_sealed` are sealed through
-- the schema `encryptedText` codec (stored as text ciphertext at rest). No raw
-- private key, PEM secret or token secret column exists. `certificate_pem` is
-- the public certificate chain only and is written after validation.
--
-- ── WHY CHALLENGE TOKENS ARE SEPARATE ROWS ───────────────────────────────────
-- The HTTP-01 handler answers an unauthenticated GET
-- /.well-known/acme-challenge/<token> and needs a bounded lookup by token and
-- hostname with an active/expiry check. Tokens are public by protocol; status
-- (`active|consumed|revoked`) and `expires_at` stop service after the order moves
-- on. `token` is globally unique; a token conflict is refused by the unique index.
--
-- ── WHY IDEMPOTENCY AND ACTIVE HOST UNIQUENESS ARE INDEXES ───────────────────
-- `(organization_id, idempotency_key)` makes retried start calls return the
-- stored order (the service compares the request fingerprint and returns a
-- conflict on a different request). The partial unique index on
-- `(organization_id, hostname)` for pending/ready/processing orders prevents two
-- concurrent issuances for the same host before a remote order is created.
--
-- ── IDEMPOTENCY OF THE DDL ───────────────────────────────────────────────────
-- Every statement is conditional (`IF NOT EXISTS`); constraints live inside the
-- CREATE TABLE so re-running on an existing volume is safe.

CREATE TABLE IF NOT EXISTS "acme_http01_accounts" (
    "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "scope"               text DEFAULT 'organization' NOT NULL,
    "organization_id"     text,
    "scope_key"           text NOT NULL,
    "directory_url"       text NOT NULL,
    "account_url"         text,
    "contact_email"       text NOT NULL,
    "account_key_sealed"  text NOT NULL,
    "jwk_thumbprint"      text NOT NULL,
    "status"              text DEFAULT 'active' NOT NULL,
    "last_used_at"        timestamp with time zone,
    "created_at"          timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"          timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "acme_http01_accounts_scope_check"
        CHECK ("scope" IN ('organization', 'platform')),
    CONSTRAINT "acme_http01_accounts_scope_tenant_check"
        CHECK ((
            ("scope" = 'platform' AND "organization_id" IS NULL AND "scope_key" = 'platform')
            OR ("scope" = 'organization' AND "organization_id" IS NOT NULL AND "scope_key" = "organization_id")
        )),
    CONSTRAINT "acme_http01_accounts_directory_url_check"
        CHECK (char_length("directory_url") BETWEEN 8 AND 2048 AND "directory_url" LIKE 'https://%'),
    CONSTRAINT "acme_http01_accounts_account_url_check"
        CHECK ("account_url" IS NULL OR (char_length("account_url") BETWEEN 8 AND 2048 AND "account_url" LIKE 'https://%')),
    CONSTRAINT "acme_http01_accounts_contact_email_check"
        CHECK (char_length("contact_email") BETWEEN 3 AND 320),
    CONSTRAINT "acme_http01_accounts_thumbprint_check"
        CHECK ("jwk_thumbprint" ~ '^[A-Za-z0-9_-]{20,128}$'),
    CONSTRAINT "acme_http01_accounts_status_check"
        CHECK ("status" IN ('active', 'disabled'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "acme_http01_accounts_scope_directory_uidx"
    ON "acme_http01_accounts" ("scope_key", "directory_url");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_accounts_org_idx"
    ON "acme_http01_accounts" ("organization_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "acme_http01_orders" (
    "id"                              uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id"                 text NOT NULL,
    "owner_kind"                      text,
    "owner_id"                        text,
    "idempotency_key"                 text NOT NULL,
    "request_fingerprint"             text NOT NULL,
    "hostname"                        varchar(255) NOT NULL,
    "domains"                         jsonb DEFAULT '[]'::jsonb NOT NULL,
    "account_id"                      uuid NOT NULL,
    "order_url"                       text,
    "authz_url"                       text,
    "challenge_url"                   text,
    "finalize_url"                    text,
    "certificate_url"                 text,
    "authorizations"                  jsonb DEFAULT '[]'::jsonb NOT NULL,
    "status"                          text DEFAULT 'pending' NOT NULL,
    "checkpoint"                      text DEFAULT 'created' NOT NULL,
    "attempt_count"                   integer DEFAULT 0 NOT NULL,
    "retry_after"                     timestamp with time zone,
    "backoff_until"                   timestamp with time zone,
    "expires_at"                      timestamp with time zone,
    "refusal_code"                    text,
    "refusal_dependency"              text,
    "refusal_detail"                  text,
    "error"                           text,
    "certificate_subject"             text,
    "certificate_issuer"              text,
    "certificate_serial"              text,
    "certificate_fingerprint_sha256"  text,
    "certificate_not_before"          timestamp with time zone,
    "certificate_not_after"           timestamp with time zone,
    "certificate_sans"                jsonb DEFAULT '[]'::jsonb NOT NULL,
    "certificate_pem"                 text,
    "certificate_private_key_sealed"  text,
    "certificate_issued_at"           timestamp with time zone,
    "run_metadata"                    jsonb DEFAULT '{}'::jsonb NOT NULL,
    "started_at"                      timestamp with time zone DEFAULT now() NOT NULL,
    "completed_at"                    timestamp with time zone,
    "created_at"                      timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"                      timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "acme_http01_orders_account_id_acme_http01_accounts_id_fk"
        FOREIGN KEY ("account_id") REFERENCES "acme_http01_accounts"("id")
        ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "acme_http01_orders_organization_id_check"
        CHECK (char_length("organization_id") BETWEEN 1 AND 64),
    CONSTRAINT "acme_http01_orders_owner_check"
        CHECK ((
            ("owner_kind" IS NULL AND "owner_id" IS NULL)
            OR ("owner_kind" IN ('status_page_custom_domain', 'custom_certificate')
                AND "owner_id" IS NOT NULL
                AND char_length("owner_id") BETWEEN 1 AND 200)
        )),
    CONSTRAINT "acme_http01_orders_idempotency_key_check"
        CHECK (char_length("idempotency_key") BETWEEN 1 AND 200),
    CONSTRAINT "acme_http01_orders_request_fingerprint_check"
        CHECK ("request_fingerprint" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "acme_http01_orders_hostname_check"
        CHECK ("hostname" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' AND char_length("hostname") <= 253),
    CONSTRAINT "acme_http01_orders_domains_check"
        CHECK (jsonb_typeof("domains") = 'array' AND jsonb_array_length("domains") BETWEEN 1 AND 100 AND octet_length("domains"::text) <= 8192),
    CONSTRAINT "acme_http01_orders_status_check"
        CHECK ("status" IN ('pending', 'ready', 'processing', 'valid', 'invalid', 'refused', 'failed', 'expired')),
    CONSTRAINT "acme_http01_orders_checkpoint_check"
        CHECK ("checkpoint" IN ('created', 'account_ready', 'order_created', 'authorization_fetched', 'challenge_ready', 'challenge_responded', 'authorized', 'finalized', 'certificate_downloaded', 'completed')),
    CONSTRAINT "acme_http01_orders_attempt_count_check"
        CHECK ("attempt_count" >= 0),
    CONSTRAINT "acme_http01_orders_authorizations_check"
        CHECK (jsonb_typeof("authorizations") = 'array' AND octet_length("authorizations"::text) <= 16384),
    CONSTRAINT "acme_http01_orders_refusal_code_check"
        CHECK ("refusal_code" IS NULL OR char_length("refusal_code") BETWEEN 1 AND 120),
    CONSTRAINT "acme_http01_orders_refusal_dependency_check"
        CHECK ("refusal_dependency" IS NULL OR char_length("refusal_dependency") BETWEEN 1 AND 200),
    CONSTRAINT "acme_http01_orders_refusal_detail_check"
        CHECK ("refusal_detail" IS NULL OR char_length("refusal_detail") <= 1000),
    CONSTRAINT "acme_http01_orders_error_check"
        CHECK ("error" IS NULL OR char_length("error") <= 1000),
    CONSTRAINT "acme_http01_orders_certificate_text_check"
        CHECK ((
            ("certificate_subject" IS NULL OR char_length("certificate_subject") <= 1000)
            AND ("certificate_issuer" IS NULL OR char_length("certificate_issuer") <= 1000)
            AND ("certificate_serial" IS NULL OR char_length("certificate_serial") <= 200)
        )),
    CONSTRAINT "acme_http01_orders_certificate_fingerprint_check"
        CHECK ("certificate_fingerprint_sha256" IS NULL OR "certificate_fingerprint_sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "acme_http01_orders_certificate_sans_check"
        CHECK (jsonb_typeof("certificate_sans") = 'array' AND octet_length("certificate_sans"::text) <= 4096),
    CONSTRAINT "acme_http01_orders_certificate_pem_check"
        CHECK ("certificate_pem" IS NULL OR (char_length("certificate_pem") BETWEEN 1 AND 65536 AND "certificate_pem" LIKE '-----BEGIN CERTIFICATE-----%')),
    CONSTRAINT "acme_http01_orders_certificate_validity_check"
        CHECK ("certificate_not_before" IS NULL OR "certificate_not_after" IS NULL OR "certificate_not_after" > "certificate_not_before"),
    CONSTRAINT "acme_http01_orders_run_metadata_check"
        CHECK (jsonb_typeof("run_metadata") = 'object' AND octet_length("run_metadata"::text) <= 8192)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "acme_http01_orders_org_idempotency_uidx"
    ON "acme_http01_orders" ("organization_id", "idempotency_key");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "acme_http01_orders_org_host_active_uidx"
    ON "acme_http01_orders" ("organization_id", "hostname")
    WHERE "status" IN ('pending', 'ready', 'processing');
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_orders_org_status_idx"
    ON "acme_http01_orders" ("organization_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_orders_account_idx"
    ON "acme_http01_orders" ("account_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_orders_expires_idx"
    ON "acme_http01_orders" ("expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "acme_http01_challenges" (
    "id"                 uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id"    text NOT NULL,
    "order_id"           uuid NOT NULL,
    "domain"             varchar(255) NOT NULL,
    "token"              varchar(255) NOT NULL,
    "key_authorization"  varchar(1024) NOT NULL,
    "account_thumbprint" varchar(128) NOT NULL,
    "status"             text DEFAULT 'active' NOT NULL,
    "expires_at"         timestamp with time zone NOT NULL,
    "consumed_at"        timestamp with time zone,
    "revoked_at"         timestamp with time zone,
    "created_at"         timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "acme_http01_challenges_order_id_acme_http01_orders_id_fk"
        FOREIGN KEY ("order_id") REFERENCES "acme_http01_orders"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "acme_http01_challenges_organization_id_check"
        CHECK (char_length("organization_id") BETWEEN 1 AND 64),
    CONSTRAINT "acme_http01_challenges_domain_check"
        CHECK ("domain" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' AND char_length("domain") <= 253),
    CONSTRAINT "acme_http01_challenges_token_check"
        CHECK ("token" ~ '^[A-Za-z0-9_-]{1,255}$'),
    CONSTRAINT "acme_http01_challenges_key_authorization_check"
        CHECK (char_length("key_authorization") BETWEEN 1 AND 1024 AND "key_authorization" LIKE "token" || '.%'),
    CONSTRAINT "acme_http01_challenges_account_thumbprint_check"
        CHECK ("account_thumbprint" ~ '^[A-Za-z0-9_-]{20,128}$'),
    CONSTRAINT "acme_http01_challenges_status_check"
        CHECK ("status" IN ('active', 'consumed', 'revoked'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "acme_http01_challenges_token_uidx"
    ON "acme_http01_challenges" ("token");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_challenges_order_idx"
    ON "acme_http01_challenges" ("order_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_challenges_token_domain_status_idx"
    ON "acme_http01_challenges" ("token", "domain", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_challenges_expires_idx"
    ON "acme_http01_challenges" ("expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "acme_http01_order_attempts" (
    "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "order_id"            uuid NOT NULL,
    "organization_id"     text NOT NULL,
    "attempt_number"      integer NOT NULL,
    "kind"                text NOT NULL,
    "step"                text NOT NULL,
    "order_status"        text,
    "refusal_code"        text,
    "refusal_dependency"  text,
    "refusal_detail"      text,
    "error"               text,
    "metadata"            jsonb DEFAULT '{}'::jsonb NOT NULL,
    "actor_id"            text,
    "occurred_at"         timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "acme_http01_order_attempts_order_id_acme_http01_orders_id_fk"
        FOREIGN KEY ("order_id") REFERENCES "acme_http01_orders"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "acme_http01_order_attempts_organization_id_check"
        CHECK (char_length("organization_id") BETWEEN 1 AND 64),
    CONSTRAINT "acme_http01_order_attempts_attempt_number_check"
        CHECK ("attempt_number" >= 0),
    CONSTRAINT "acme_http01_order_attempts_kind_check"
        CHECK ("kind" IN ('attempt', 'transition', 'refusal', 'retry', 'rate_limited', 'poll', 'cancel')),
    CONSTRAINT "acme_http01_order_attempts_step_check"
        CHECK (char_length("step") BETWEEN 1 AND 64),
    CONSTRAINT "acme_http01_order_attempts_order_status_check"
        CHECK ("order_status" IS NULL OR "order_status" IN ('pending', 'ready', 'processing', 'valid', 'invalid', 'refused', 'failed', 'expired')),
    CONSTRAINT "acme_http01_order_attempts_refusal_code_check"
        CHECK ("refusal_code" IS NULL OR char_length("refusal_code") BETWEEN 1 AND 120),
    CONSTRAINT "acme_http01_order_attempts_refusal_dependency_check"
        CHECK ("refusal_dependency" IS NULL OR char_length("refusal_dependency") BETWEEN 1 AND 200),
    CONSTRAINT "acme_http01_order_attempts_refusal_detail_check"
        CHECK ("refusal_detail" IS NULL OR char_length("refusal_detail") <= 1000),
    CONSTRAINT "acme_http01_order_attempts_error_check"
        CHECK ("error" IS NULL OR char_length("error") <= 1000),
    CONSTRAINT "acme_http01_order_attempts_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object' AND octet_length("metadata"::text) <= 8192),
    CONSTRAINT "acme_http01_order_attempts_actor_id_check"
        CHECK ("actor_id" IS NULL OR char_length("actor_id") BETWEEN 1 AND 200)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_order_attempts_order_occurred_idx"
    ON "acme_http01_order_attempts" ("order_id", "occurred_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "acme_http01_order_attempts_org_occurred_idx"
    ON "acme_http01_order_attempts" ("organization_id", "occurred_at" DESC);
