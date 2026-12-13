-- 0171_bucket_policies_credentials.sql
-- C08 slot 0171: bucket access policy + the per-bucket credential ledger.
--
-- ── POLICY IS RECORDED ONLY AFTER THE BACKEND ACCEPTED IT ───────────────────
-- `bucket_policies` stores the document the object store actually accepted.
-- `status` is 'applied' only after a 2xx answer from
-- `PUT <endpoint>/<bucket>?policy`; a refusal is visible as 'failed' with a
-- bounded `last_error`. `version` advances on an accepted apply or removal, so
-- a stale screen can tell its document was replaced.
--
-- ── NO SECRET IN THE LEDGER ─────────────────────────────────────────────────
-- `bucket_credentials` records which access key ids were issued and whether
-- they are active/revoked/expired. It has NO secret column: the sealed secret
-- stays `storage_buckets.secret_access_key_sealed` (write-only) and a read of
-- this table can never return credential material. `metadata` is non-secret.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that kept the
-- DDL but lost the journal can re-run this safely.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'bucket_visibility') THEN
        CREATE TYPE "bucket_visibility" AS ENUM ('private', 'public-read');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'bucket_policy_status') THEN
        CREATE TYPE "bucket_policy_status" AS ENUM ('pending', 'applied', 'failed', 'removed');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'bucket_credential_origin') THEN
        CREATE TYPE "bucket_credential_origin" AS ENUM ('minio-sts', 'operator');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'bucket_credential_status') THEN
        CREATE TYPE "bucket_credential_status" AS ENUM ('active', 'revoked', 'expired');
    END IF;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bucket_policies" (
    "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "bucket_id"   uuid NOT NULL,
    "visibility"  "bucket_visibility" DEFAULT 'private' NOT NULL,
    "policy"      jsonb,
    "status"      "bucket_policy_status" DEFAULT 'pending' NOT NULL,
    "version"     integer DEFAULT 0 NOT NULL,
    "last_error"  text,
    "applied_at"  timestamp with time zone,
    "applied_by"  text,
    "created_at"  timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"  timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "bucket_policies_bucket_id_storage_buckets_id_fk"
        FOREIGN KEY ("bucket_id") REFERENCES "storage_buckets"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "bucket_policies_version_check" CHECK ("version" >= 0)
);
--> statement-breakpoint

-- One policy row per bucket: a second row would make the effective rule ambiguous.
CREATE UNIQUE INDEX IF NOT EXISTS "bucket_policies_bucket_id_key"
    ON "bucket_policies" ("bucket_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bucket_credentials" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "bucket_id"     uuid NOT NULL,
    "access_key_id" text NOT NULL,
    "status"        "bucket_credential_status" DEFAULT 'active' NOT NULL,
    "origin"        "bucket_credential_origin" NOT NULL,
    "issued_at"     timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at"    timestamp with time zone,
    "revoked_at"    timestamp with time zone,
    "issued_by"     text,
    "metadata"      jsonb,
    "created_at"    timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "bucket_credentials_bucket_id_storage_buckets_id_fk"
        FOREIGN KEY ("bucket_id") REFERENCES "storage_buckets"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint

-- One ledger row per access key id per bucket.
CREATE UNIQUE INDEX IF NOT EXISTS "bucket_credentials_bucket_access_key_key"
    ON "bucket_credentials" ("bucket_id", "access_key_id");
--> statement-breakpoint

-- The credentials panel lists one bucket's active/revoked history.
CREATE INDEX IF NOT EXISTS "bucket_credentials_bucket_status_idx"
    ON "bucket_credentials" ("bucket_id", "status");
