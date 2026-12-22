-- 0366_status_custom_domains.sql
-- H10 feature 4: status-page custom domains and the append-only DNS ownership
-- verification ledger.
--
-- `hostname` is the canonical lowercase ASCII/punycode form and is globally
-- unique: one hostname belongs to one status page across every organization.
-- Verification attempts cascade with their domain row (remove = hard
-- disconnect; the platform audit trail keeps the removal event). No private
-- key, PEM body or secret column exists on either table; certificate fields
-- are public X.509 metadata only.
--
-- Every object is created conditionally so a restored volume that kept the DDL
-- but lost the migration journal re-runs safely.

CREATE TABLE IF NOT EXISTS "status_page_custom_domains" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "status_page_id" uuid NOT NULL,
    "hostname" text NOT NULL,
    "challenge_type" text DEFAULT 'txt' NOT NULL,
    "challenge_name" text NOT NULL,
    "challenge_token" text NOT NULL,
    "verification_status" text DEFAULT 'pending' NOT NULL,
    "last_verified_at" timestamp with time zone,
    "verification_error" text,
    "tls_status" text DEFAULT 'not_requested' NOT NULL,
    "certificate_subject" text,
    "certificate_issuer" text,
    "certificate_serial" text,
    "certificate_fingerprint_sha256" text,
    "certificate_not_before" timestamp with time zone,
    "certificate_not_after" timestamp with time zone,
    "certificate_sans" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "tls_last_error" text,
    "tls_requested_at" timestamp with time zone,
    "tls_issued_at" timestamp with time zone,
    "tls_next_renewal_at" timestamp with time zone,
    "is_active" boolean DEFAULT true NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_custom_domains_status_page_id_fk"
        FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_custom_domains_hostname_check"
        CHECK ("hostname" ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' AND char_length("hostname") <= 253),
    CONSTRAINT "status_page_custom_domains_challenge_type_check"
        CHECK ("challenge_type" IN ('txt', 'cname')),
    CONSTRAINT "status_page_custom_domains_challenge_name_check"
        CHECK (char_length("challenge_name") BETWEEN 1 AND 255),
    CONSTRAINT "status_page_custom_domains_challenge_token_check"
        CHECK (char_length("challenge_token") BETWEEN 1 AND 255),
    CONSTRAINT "status_page_custom_domains_verification_status_check"
        CHECK ("verification_status" IN ('pending', 'verified', 'failed')),
    CONSTRAINT "status_page_custom_domains_verification_error_check"
        CHECK ("verification_error" IS NULL OR char_length("verification_error") <= 1000),
    CONSTRAINT "status_page_custom_domains_tls_status_check"
        CHECK ("tls_status" IN ('not_requested', 'requested', 'pending', 'issued', 'expiring', 'expired', 'failed')),
    CONSTRAINT "status_page_custom_domains_certificate_text_check"
        CHECK ((
            ("certificate_subject" IS NULL OR char_length("certificate_subject") <= 1000)
            AND ("certificate_issuer" IS NULL OR char_length("certificate_issuer") <= 1000)
            AND ("certificate_serial" IS NULL OR char_length("certificate_serial") <= 200)
        )),
    CONSTRAINT "status_page_custom_domains_certificate_fingerprint_check"
        CHECK ("certificate_fingerprint_sha256" IS NULL OR "certificate_fingerprint_sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "status_page_custom_domains_certificate_sans_check"
        CHECK (jsonb_typeof("certificate_sans") = 'array' AND octet_length("certificate_sans"::text) <= 4096),
    CONSTRAINT "status_page_custom_domains_tls_last_error_check"
        CHECK ("tls_last_error" IS NULL OR char_length("tls_last_error") <= 1000),
    CONSTRAINT "status_page_custom_domains_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_page_custom_domains_hostname_uidx"
    ON "status_page_custom_domains" ("hostname");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_custom_domains_page_created_idx"
    ON "status_page_custom_domains" ("status_page_id", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_custom_domains_org_page_idx"
    ON "status_page_custom_domains" ("organization_id", "status_page_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "status_page_domain_verifications" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "domain_id" uuid NOT NULL,
    "checked_at" timestamp with time zone DEFAULT now() NOT NULL,
    "outcome" text NOT NULL,
    "dependency" text,
    "error" text,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "checked_by" text,
    CONSTRAINT "status_page_domain_verifications_domain_id_fk"
        FOREIGN KEY ("domain_id") REFERENCES "status_page_custom_domains"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_domain_verifications_outcome_check"
        CHECK ("outcome" IN ('verified', 'mismatch', 'record_missing', 'dns_unavailable')),
    CONSTRAINT "status_page_domain_verifications_dependency_check"
        CHECK ("dependency" IS NULL OR char_length("dependency") BETWEEN 1 AND 120),
    CONSTRAINT "status_page_domain_verifications_error_check"
        CHECK ("error" IS NULL OR char_length("error") <= 1000),
    CONSTRAINT "status_page_domain_verifications_detail_check"
        CHECK (jsonb_typeof("detail") = 'object' AND octet_length("detail"::text) <= 4096),
    CONSTRAINT "status_page_domain_verifications_verified_clean_check"
        CHECK ("outcome" <> 'verified' OR "error" IS NULL)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_domain_verifications_domain_checked_idx"
    ON "status_page_domain_verifications" ("domain_id", "checked_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_domain_verifications_domain_outcome_idx"
    ON "status_page_domain_verifications" ("domain_id", "outcome");
