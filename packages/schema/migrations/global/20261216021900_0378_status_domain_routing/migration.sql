-- 0378_status_domain_routing.sql
-- I03 feature 1: status-page custom-domain route/TLS-lane bindings and
-- certificate metadata history for renewal/rollback.
--
-- `status_page_domain_route_bindings` records the outcome of publishing a
-- verified active domain on the public ingress lane (published / refused /
-- withdrawn) plus the TLS lane binding; the platform route source only emits a
-- route when a published binding exists. `status_page_domain_certificate_versions`
-- stores public X.509 metadata versions (no private key, PEM body or secret) so
-- a renewal can keep history and a rollback can restore the previous metadata
-- or refuse honestly. Both cascade with their domain row.
--
-- Every object is created conditionally so a restored volume that kept the DDL
-- but lost the migration journal re-runs safely.

CREATE TABLE IF NOT EXISTS "status_page_domain_route_bindings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "domain_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "hostname" text NOT NULL,
    "route_name" text NOT NULL,
    "provider" text DEFAULT 'platform-routes' NOT NULL,
    "route_ref" text,
    "target_kind" text,
    "target_name" text,
    "target_port" integer,
    "target_url" text,
    "tls_lane" text,
    "tls_mode" text,
    "status" text DEFAULT 'withdrawn' NOT NULL,
    "refusal_code" text,
    "refusal_dependency" text,
    "refusal_manual_path" text,
    "refusal_message" text,
    "published_at" timestamp with time zone,
    "withdrawn_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_domain_route_bindings_domain_id_fk"
        FOREIGN KEY ("domain_id") REFERENCES "status_page_custom_domains"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_domain_route_bindings_status_check"
        CHECK ("status" IN ('published', 'refused', 'withdrawn')),
    CONSTRAINT "status_page_domain_route_bindings_target_kind_check"
        CHECK ("target_kind" IS NULL OR "target_kind" IN ('api', 'container', 'url')),
    CONSTRAINT "status_page_domain_route_bindings_target_shape_check"
        CHECK ((
            "target_kind" IS NULL
            OR ("target_kind" = 'api' AND "target_name" IS NULL AND "target_port" IS NULL AND "target_url" IS NULL)
            OR ("target_kind" = 'container' AND "target_name" IS NOT NULL AND "target_port" IS NOT NULL AND "target_port" BETWEEN 1 AND 65535 AND "target_url" IS NULL)
            OR ("target_kind" = 'url' AND "target_url" IS NOT NULL AND "target_name" IS NULL AND "target_port" IS NULL)
        )),
    CONSTRAINT "status_page_domain_route_bindings_tls_lane_check"
        CHECK ("tls_lane" IS NULL OR "tls_lane" IN ('public', 'public-tls')),
    CONSTRAINT "status_page_domain_route_bindings_tls_mode_check"
        CHECK ("tls_mode" IS NULL OR "tls_mode" IN ('acme', 'edge', 'none')),
    CONSTRAINT "status_page_domain_route_bindings_published_check"
        CHECK ("status" <> 'published' OR ("target_kind" IS NOT NULL AND "tls_lane" IS NOT NULL AND "tls_mode" IS NOT NULL)),
    CONSTRAINT "status_page_domain_route_bindings_refusal_check"
        CHECK ("status" <> 'refused' OR "refusal_code" IS NOT NULL),
    CONSTRAINT "status_page_domain_route_bindings_route_name_check"
        CHECK ("route_name" ~ '^[a-z0-9-]{1,80}$'),
    CONSTRAINT "status_page_domain_route_bindings_hostname_check"
        CHECK (char_length("hostname") BETWEEN 1 AND 253 AND "hostname" = lower("hostname")),
    CONSTRAINT "status_page_domain_route_bindings_text_check"
        CHECK ((
            ("refusal_code" IS NULL OR char_length("refusal_code") <= 120)
            AND ("refusal_dependency" IS NULL OR char_length("refusal_dependency") <= 200)
            AND ("refusal_manual_path" IS NULL OR char_length("refusal_manual_path") <= 500)
            AND ("refusal_message" IS NULL OR char_length("refusal_message") <= 1000)
            AND ("route_ref" IS NULL OR char_length("route_ref") <= 200)
        ))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_page_domain_route_bindings_domain_uidx"
    ON "status_page_domain_route_bindings" ("domain_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_domain_route_bindings_status_idx"
    ON "status_page_domain_route_bindings" ("status", "hostname");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "status_page_domain_certificate_versions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "domain_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "version" integer NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "source" text NOT NULL,
    "subject" text NOT NULL,
    "issuer" text NOT NULL,
    "serial" text NOT NULL,
    "fingerprint_sha256" text NOT NULL,
    "not_before" timestamp with time zone NOT NULL,
    "not_after" timestamp with time zone NOT NULL,
    "sans" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "next_renewal_at" timestamp with time zone,
    "requested_at" timestamp with time zone,
    "issued_at" timestamp with time zone NOT NULL,
    "created_by" text,
    "superseded_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_domain_certificate_versions_domain_id_fk"
        FOREIGN KEY ("domain_id") REFERENCES "status_page_custom_domains"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "status_page_domain_certificate_versions_status_check"
        CHECK ("status" IN ('active', 'superseded', 'revoked')),
    CONSTRAINT "status_page_domain_certificate_versions_source_check"
        CHECK ("source" IN ('acme', 'manual')),
    CONSTRAINT "status_page_domain_certificate_versions_version_check"
        CHECK ("version" >= 1),
    CONSTRAINT "status_page_domain_certificate_versions_fingerprint_check"
        CHECK ("fingerprint_sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "status_page_domain_certificate_versions_sans_check"
        CHECK (jsonb_typeof("sans") = 'array' AND octet_length("sans"::text) <= 4096),
    CONSTRAINT "status_page_domain_certificate_versions_dates_check"
        CHECK ("not_after" > "not_before"),
    CONSTRAINT "status_page_domain_certificate_versions_text_check"
        CHECK ((
            char_length("subject") BETWEEN 1 AND 1000
            AND char_length("issuer") BETWEEN 1 AND 1000
            AND char_length("serial") BETWEEN 1 AND 200
        )),
    CONSTRAINT "status_page_domain_certificate_versions_active_clean_check"
        CHECK ("status" <> 'active' OR "superseded_at" IS NULL)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_page_domain_certificate_versions_domain_version_uq"
    ON "status_page_domain_certificate_versions" ("domain_id", "version");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_page_domain_certificate_versions_active_domain_uq"
    ON "status_page_domain_certificate_versions" ("domain_id")
    WHERE "status" = 'active';
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_page_domain_certificate_versions_domain_created_idx"
    ON "status_page_domain_certificate_versions" ("domain_id", "created_at" DESC);
