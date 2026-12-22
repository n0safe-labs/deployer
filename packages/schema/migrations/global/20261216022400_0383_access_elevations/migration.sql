-- 0383_access_elevations.sql
-- I04 F2: JIT access elevation / break-glass requests.
--
-- Idempotent on purpose: every object is created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run safely.
--
-- The request row is the durable lifecycle. Effective authority is the
-- `authz_grants` row with source='elevation' created on activation and
-- revoked on revoke/expiry; this table keeps the attempt and approval binding.

CREATE TABLE IF NOT EXISTS "access_elevations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "requester_id" text NOT NULL,
    "action_type" text NOT NULL,
    "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "role_id" uuid,
    "scope_type" text NOT NULL,
    "scope_id" text,
    "reason" text NOT NULL,
    "break_glass" boolean DEFAULT false NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "approval_request_id" uuid,
    "grant_id" uuid,
    "step_up_proof_id" uuid,
    "action_hash" text NOT NULL,
    "resource_hash" text NOT NULL,
    "ttl_sec" integer NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "activated_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "revoked_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "access_elevations_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE cascade,
    CONSTRAINT "access_elevations_role_id_authz_roles_id_fk"
        FOREIGN KEY ("role_id") REFERENCES "authz_roles"("id") ON DELETE restrict,
    CONSTRAINT "access_elevations_approval_request_id_access_requests_id_fk"
        FOREIGN KEY ("approval_request_id") REFERENCES "access_requests"("id") ON DELETE set null,
    CONSTRAINT "access_elevations_grant_id_authz_grants_id_fk"
        FOREIGN KEY ("grant_id") REFERENCES "authz_grants"("id") ON DELETE set null,
    CONSTRAINT "access_elevations_status_check"
        CHECK ("status" IN ('pending', 'active', 'revoked', 'expired', 'denied')),
    CONSTRAINT "access_elevations_scope_type_check"
        CHECK ("scope_type" IN ('platform', 'project', 'group', 'environment', 'service', 'node', 'node_selector')),
    CONSTRAINT "access_elevations_ttl_check"
        CHECK ("ttl_sec" BETWEEN 60 AND 3600),
    CONSTRAINT "access_elevations_break_glass_ttl_check"
        CHECK ("break_glass" = false OR "ttl_sec" <= 1800)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_elevations_org_status_idx"
    ON "access_elevations" ("organization_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_elevations_requester_idx"
    ON "access_elevations" ("requester_id");
