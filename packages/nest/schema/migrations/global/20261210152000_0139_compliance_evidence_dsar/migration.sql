-- 0139_compliance_evidence_dsar.sql
-- B07: persist compliance evidence bundles and data-subject requests.
--
-- ── WHAT AN EVIDENCE BUNDLE IS (AND IS NOT) ────────────────────────────────
-- A bundle is a signed snapshot of what THIS platform can evidence for a
-- period: counts, retention policy, chain verification and DSAR outcomes. It
-- is SELF-ATTESTATION EVIDENCE, never an audit opinion and never a
-- certification. `attestation` in the payload and the same label in the row's
-- summary are deliberately blunt so a reader cannot mistake the artefact for a
-- third-party report.
--
-- ── WHY payload AND summary ARE SEPARATE ───────────────────────────────────
-- `payload` is the exact canonical document that `payload_hash` and
-- `signature` cover. `summary` is a small denormalised projection the list
-- screen can render without parsing every control. Only `payload` is signed;
-- summary is derived from it at generation time.
--
-- ── WHY organization_id IS NULLABLE ────────────────────────────────────────
-- The audit trail has no tenant column: these evidence queries are
-- platform-wide. A null organization_id is the honest "platform-wide bundle";
-- a non-null value labels the bundle's intended audience and the service adds
-- a caveat that the aggregates are not tenant-filtered.
--
-- ── WHY DSAR ROWS KEEP refusals ────────────────────────────────────────────
-- A refused erasure is an outcome, not an error. It carries a closed
-- `refusal_code` so the DPO can count refusals by reason, and `sources`
-- records every source that was read or unavailable: an export that silently
-- omitted a source would be worse than one that admits it is incomplete.
CREATE TABLE IF NOT EXISTS "compliance_evidence_bundles" (
    "id"                   uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id"      text,
    "generated_by"         text NOT NULL,
    "generated_at"         timestamp with time zone DEFAULT now() NOT NULL,
    "period_from"          timestamp with time zone NOT NULL,
    "period_to"            timestamp with time zone NOT NULL,
    "schema_version"       text NOT NULL,
    "control_map_version"  text NOT NULL,
    "payload"              jsonb NOT NULL,
    "payload_hash"         text NOT NULL,
    "signature"            text NOT NULL,
    "signature_algorithm"  text NOT NULL,
    "signing_key_id"       text,
    "summary"              jsonb NOT NULL,
    "caveats"              jsonb NOT NULL DEFAULT '[]',
    "created_at"           timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "compliance_evidence_bundles_period_check"
        CHECK ("period_to" >= "period_from"),
    CONSTRAINT "compliance_evidence_bundles_signature_algorithm_check"
        CHECK ("signature_algorithm" IN ('hmac-sha256', 'sha256-unkeyed')),
    -- An unkeyed bundle has no key id; a keyed one must name the key it used.
    -- Storing the key itself is forbidden; the id is a SHA-256 prefix.
    CONSTRAINT "compliance_evidence_bundles_key_id_check" CHECK (
        ("signature_algorithm" = 'sha256-unkeyed' AND "signing_key_id" IS NULL)
     OR ("signature_algorithm" = 'hmac-sha256' AND "signing_key_id" IS NOT NULL)
    )
);

-- The newest-first list the evidence screen opens.
CREATE INDEX IF NOT EXISTS "compliance_evidence_bundles_generated_at_idx"
    ON "compliance_evidence_bundles" ("generated_at" DESC);
CREATE INDEX IF NOT EXISTS "compliance_evidence_bundles_org_generated_at_idx"
    ON "compliance_evidence_bundles" ("organization_id", "generated_at" DESC);

CREATE TABLE IF NOT EXISTS "dsar_requests" (
    "id"               uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id"  text,
    "subject_user_id"  text,
    "subject_email"    text NOT NULL,
    "kind"             text NOT NULL,
    "status"           text NOT NULL,
    "requested_by"     text NOT NULL,
    "reason"           text,
    "refusal_code"     text,
    "refusal_reason"   text,
    "sources"          jsonb NOT NULL DEFAULT '[]',
    "artifact"         jsonb,
    "artifact_hash"    text,
    "completed_at"     timestamp with time zone,
    "created_at"       timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"       timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "dsar_requests_kind_check"
        CHECK ("kind" IN ('export', 'erasure')),
    CONSTRAINT "dsar_requests_status_check"
        CHECK ("status" IN ('completed', 'refused', 'failed')),
    CONSTRAINT "dsar_requests_refusal_code_check" CHECK (
        "refusal_code" IS NULL
     OR "refusal_code" IN (
            'legal-hold',
            'sole-organization-owner',
            'self-request',
            'open-access-review'
        )
    ),
    -- A refusal without a code is a refusal nobody can group; `failed` rows
    -- explain themselves in `reason` instead because they are not decisions.
    CONSTRAINT "dsar_requests_refusal_payload_check" CHECK (
        "status" <> 'refused'
     OR ("refusal_code" IS NOT NULL AND "refusal_reason" IS NOT NULL)
    )
);

-- "What has this person asked for?" — the subject timeline.
CREATE INDEX IF NOT EXISTS "dsar_requests_subject_created_idx"
    ON "dsar_requests" ("subject_user_id", "created_at" DESC);
-- "What is failed / refused right now?" — the operator queue.
CREATE INDEX IF NOT EXISTS "dsar_requests_status_created_idx"
    ON "dsar_requests" ("status", "created_at" DESC);
