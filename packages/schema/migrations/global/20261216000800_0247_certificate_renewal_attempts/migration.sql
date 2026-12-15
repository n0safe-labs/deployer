-- 0247_certificate_renewal_attempts.sql
-- F03: the renewal/issuance attempt ledger, including the reachability checklist
-- snapshot taken before an ACME attempt refused to start.
-- See packages/schema/src/global/project/domain.ts (`certificateRenewalAttempts`).
--
-- ── WHY THE CHECKLIST IS A JSONB SNAPSHOT ───────────────────────────────────
-- The checklist records the state of each dependency (account email, CA,
-- DNS provider, challenge, Traefik) at the moment the attempt ran. Storing the
-- snapshot beside the attempt makes a refusal auditable even after the
-- dependency is fixed later; the concrete shape is validated by the service
-- and contract, not by the database.
--
-- ── WHY A PARTIAL UNIQUE INDEX FOR `running` ────────────────────────────────
-- Only one renewal attempt may be running for a host at a time. Failed,
-- refused and succeeded attempts are history and may repeat for the same host,
-- which is why the uniqueness is partial on `status = 'running'` rather than a
-- plain unique constraint on `host`. The host/started_at and status indexes
-- serve the attempt-history reads and stale-running recovery.
--
-- ── WHY THE CERTIFICATE LINK IS NULLABLE ────────────────────────────────────
-- A refused or failed attempt produced no new certificate version. The FK is
-- therefore nullable and uses ON DELETE SET NULL so pruning old certificate
-- versions never deletes the attempt history.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- The table and all indexes are created conditionally; constraints live inside
-- the CREATE TABLE so re-running on an existing volume is safe.

CREATE TABLE IF NOT EXISTS "certificate_renewal_attempts" (
    "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "host"           varchar(255) NOT NULL,
    "domains"        text[] DEFAULT '{}' NOT NULL,
    "trigger"        text NOT NULL,
    "challenge"      text NOT NULL,
    "ca"             text NOT NULL,
    "status"         text NOT NULL,
    "failure_code"   text,
    "detail"         text,
    "checklist"      jsonb,
    "certificate_id" uuid,
    "started_at"     timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at"    timestamp with time zone,
    "created_by"     text,
    CONSTRAINT "certificate_renewal_attempts_certificate_id_tls_certificate_versions_id_fk"
        FOREIGN KEY ("certificate_id") REFERENCES "tls_certificate_versions"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "certificate_renewal_attempts_created_by_user_id_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "certificate_renewal_attempts_host_started_at_idx"
    ON "certificate_renewal_attempts" ("host", "started_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "certificate_renewal_attempts_status_idx"
    ON "certificate_renewal_attempts" ("status");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "certificate_renewal_attempts_running_host_uq"
    ON "certificate_renewal_attempts" ("host")
    WHERE "status" = 'running';
