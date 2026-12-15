-- 0246_tls_settings.sql
-- F03: the singleton TLS policy and ACME settings row applied to Traefik.
-- See packages/schema/src/global/project/domain.ts (`tlsSettings`).
--
-- ── WHY ONE ROW WITH A TEXT KEY ─────────────────────────────────────────────
-- TLS policy and ACME configuration are stack-wide settings, not per-project or
-- per-host rows. The `id = 'default'` primary key makes the singleton explicit
-- and lets the writer perform compare-and-set updates with `row_version`.
--
-- ── WHY THE CHECKS ARE HERE ─────────────────────────────────────────────────
-- The service already validates the contract, but a persisted settings row is
-- what Traefik consumes on boot, so the DB keeps an invalid range or a
-- non-HTTPS custom CA directory from becoming active configuration. In
-- particular a custom CA must still use an https:// directory URL; the
-- built-in Let's Encrypt default satisfies the condition because the check is
-- written as an implication (`acme_ca <> 'custom' OR url LIKE 'https://%'`).
--
-- ── WHY THE ACME ACCOUNT KEY IS SEALED ──────────────────────────────────────
-- `acme_account_key_sealed` goes through the `encryptedText` codec so the ACME
-- account key never sits in plaintext even while the row is updated.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- The table is created conditionally and all constraints live inside it, so a
-- restored volume that already has the DDL can re-run this migration safely.

CREATE TABLE IF NOT EXISTS "tls_settings" (
    "id"                       text PRIMARY KEY DEFAULT 'default' NOT NULL,
    "acme_email"               text DEFAULT '' NOT NULL,
    "acme_ca"                  text DEFAULT 'letsencrypt' NOT NULL,
    "acme_ca_directory_url"    text DEFAULT 'https://acme-v02.api.letsencrypt.org/directory' NOT NULL,
    "acme_challenge"           text DEFAULT 'http-01' NOT NULL,
    "acme_dns_provider_id"     text,
    "acme_auto_renew_enabled"  boolean DEFAULT true NOT NULL,
    "acme_renew_before_days"   integer DEFAULT 30 NOT NULL,
    "tls_min_version"          text DEFAULT '1.2' NOT NULL,
    "tls_cipher_suites"        text[] DEFAULT '{}' NOT NULL,
    "hsts_enabled"             boolean DEFAULT true NOT NULL,
    "hsts_max_age_seconds"     integer DEFAULT 31536000 NOT NULL,
    "hsts_include_subdomains"  boolean DEFAULT true NOT NULL,
    "hsts_preload"             boolean DEFAULT false NOT NULL,
    "https_redirect_enabled"   boolean DEFAULT true NOT NULL,
    "acme_account_key_sealed"  text,
    "acme_account_url"         text,
    "row_version"              integer DEFAULT 1 NOT NULL,
    "updated_by"               text,
    "created_at"               timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"               timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "tls_settings_updated_by_user_id_fk"
        FOREIGN KEY ("updated_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "tls_settings_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "tls_settings_acme_renew_before_days_check"
        CHECK ("acme_renew_before_days" BETWEEN 1 AND 90),
    CONSTRAINT "tls_settings_hsts_max_age_seconds_check"
        CHECK ("hsts_max_age_seconds" BETWEEN 0 AND 63072000),
    CONSTRAINT "tls_settings_custom_ca_url_check"
        CHECK ("acme_ca" <> 'custom' OR "acme_ca_directory_url" LIKE 'https://%')
);
