-- 0245_tls_certificates.sql
-- F03: managed TLS certificate version history and hostname assignments.
-- See packages/schema/src/global/project/domain.ts (`tlsCertificateVersions`,
-- `tlsCertificateAssignments`).
--
-- ── WHY VERSIONS ARE IMMUTABLE ROWS ─────────────────────────────────────────
-- Uploading a new certificate for a host supersedes the previous active row
-- instead of overwriting it, so the old certificate chain, fingerprint and
-- revocation evidence stay auditable. The unique `(host, version)` index makes
-- the version history unambiguous; the partial unique index on `host` where
-- `status = 'active'` lets Postgres enforce the single-active invariant even
-- under two concurrent uploads.
--
-- ── WHY THE PRIVATE KEY IS SEALED TEXT ──────────────────────────────────────
-- `private_key_sealed` goes through the `encryptedText` codec, exactly like
-- every other secret column. The plaintext key never appears in the table;
-- history reads project only the public metadata columns.
--
-- ── WHY ASSIGNMENTS CASCADE ─────────────────────────────────────────────────
-- An assignment is a pointer to one certificate version. Deleting that version
-- removes its assignments rather than revoking unrelated hostnames; the
-- project domain link is nullable because a certificate can be assigned before
-- (or without) a verified project domain row.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Tables and indexes are created conditionally and constraints live inside the
-- CREATE TABLE, so a restored volume that already has the DDL can re-run this
-- migration without error.

CREATE TABLE IF NOT EXISTS "tls_certificate_versions" (
    "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "host"                  varchar(255) NOT NULL,
    "domains"               text[] DEFAULT '{}' NOT NULL,
    "source"                text NOT NULL,
    "version"               integer NOT NULL,
    "status"                text DEFAULT 'active' NOT NULL,
    "certificate_chain_pem" text NOT NULL,
    "private_key_sealed"    text NOT NULL,
    "fingerprint_sha256"    text NOT NULL,
    "serial_number"         text NOT NULL,
    "issuer"                text,
    "subject"               text,
    "not_before"            timestamp with time zone NOT NULL,
    "not_after"             timestamp with time zone NOT NULL,
    "supersedes_id"         uuid,
    "revoked_at"            timestamp with time zone,
    "revoked_reason"        text,
    "created_by"            text,
    "created_at"            timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"            timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "tls_certificate_versions_supersedes_id_tls_certificate_versions_id_fk"
        FOREIGN KEY ("supersedes_id") REFERENCES "tls_certificate_versions"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "tls_certificate_versions_created_by_user_id_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "tls_certificate_versions_source_check"
        CHECK ("source" IN ('uploaded', 'acme')),
    CONSTRAINT "tls_certificate_versions_status_check"
        CHECK ("status" IN ('active', 'superseded', 'revoked')),
    CONSTRAINT "tls_certificate_versions_version_check"
        CHECK ("version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "tls_certificate_versions_host_version_uq"
    ON "tls_certificate_versions" ("host", "version");
--> statement-breakpoint

-- At most one active certificate per host: rotation supersedes the previous row
-- in the same transaction before inserting the new version.
CREATE UNIQUE INDEX IF NOT EXISTS "tls_certificate_versions_active_host_uq"
    ON "tls_certificate_versions" ("host")
    WHERE "status" = 'active';
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tls_certificate_versions_not_after_idx"
    ON "tls_certificate_versions" ("not_after");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tls_certificate_assignments" (
    "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "hostname"          varchar(255) NOT NULL,
    "project_domain_id" uuid,
    "certificate_id"    uuid NOT NULL,
    "assigned_by"       text,
    "assigned_at"       timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "tls_certificate_assignments_project_domain_id_project_domains_id_fk"
        FOREIGN KEY ("project_domain_id") REFERENCES "project_domains"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "tls_certificate_assignments_certificate_id_tls_certificate_versions_id_fk"
        FOREIGN KEY ("certificate_id") REFERENCES "tls_certificate_versions"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "tls_certificate_assignments_assigned_by_user_id_fk"
        FOREIGN KEY ("assigned_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "tls_certificate_assignments_hostname_uq"
    ON "tls_certificate_assignments" ("hostname");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tls_certificate_assignments_certificate_id_idx"
    ON "tls_certificate_assignments" ("certificate_id");
