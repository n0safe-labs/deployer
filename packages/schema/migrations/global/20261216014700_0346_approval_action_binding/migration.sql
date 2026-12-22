-- 0346_approval_action_binding.sql
-- H06: bind access requests to a concrete action identity (type, id, resource hash).
--
-- Legacy rows keep NULL in all three columns; new action-bound requests carry the exact
-- actionType/actionId/resourceHash and the canonical actionHash derived from them.
-- Guarded so a restored volume that kept the DDL but lost the migration journal can re-run safely.

ALTER TABLE "access_requests"
    ADD COLUMN IF NOT EXISTS "action_type" text;
--> statement-breakpoint

ALTER TABLE "access_requests"
    ADD COLUMN IF NOT EXISTS "action_id" text;
--> statement-breakpoint

ALTER TABLE "access_requests"
    ADD COLUMN IF NOT EXISTS "resource_hash" text;
--> statement-breakpoint
