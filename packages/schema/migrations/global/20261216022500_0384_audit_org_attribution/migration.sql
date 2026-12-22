-- 0384_audit_org_attribution.sql
-- I04 feature 4: org attribution on the auth and platform audit trails.
--
-- Idempotent on purpose: a restored volume that kept the DDL but lost the
-- migration journal can re-run safely. organization_id NULL means a
-- platform-wide or unattributed event; org-scoped readers must filter with
-- equality on a non-null organization_id so NULL rows never leak into a tenant.

ALTER TABLE IF EXISTS "auth_audit_events" ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint
ALTER TABLE IF EXISTS "platform_audit_events" ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_audit_events_organization_id_idx" ON "auth_audit_events" ("organization_id", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auth_audit_events_organization_created_idx" ON "auth_audit_events" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_audit_events_organization_id_idx" ON "platform_audit_events" ("organization_id", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_audit_events_organization_occurred_idx" ON "platform_audit_events" ("organization_id", "occurred_at");
