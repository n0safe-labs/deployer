-- 0318_app_instance_token_lifecycle.sql
-- H01: app-instance token lifecycle. Tokens now carry an explicit expiry, revocation timestamp,
-- generation and validated claims; old rows are backfilled to a 30-day lifetime from creation and
-- remain usable only while active and unexpired. Every statement is idempotent so a restored
-- volume that kept the DDL but lost the migration journal can re-run it safely.

ALTER TABLE "app_instances"
    ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "app_instances"
    ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "app_instances"
    ADD COLUMN IF NOT EXISTS "token_generation" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint

ALTER TABLE "app_instances"
    ADD COLUMN IF NOT EXISTS "claims" jsonb DEFAULT '{"kind":"app_instance","scopes":["app-instance:heartbeat"]}'::jsonb NOT NULL;
--> statement-breakpoint

UPDATE "app_instances"
    SET "expires_at" = COALESCE("expires_at", "created_at" + interval '30 days')
    WHERE "expires_at" IS NULL;
--> statement-breakpoint

ALTER TABLE "app_instances"
    ALTER COLUMN "expires_at" SET NOT NULL;
--> statement-breakpoint

ALTER TABLE "app_instances"
    DROP CONSTRAINT IF EXISTS "app_instances_token_generation_check";
--> statement-breakpoint

ALTER TABLE "app_instances"
    ADD CONSTRAINT "app_instances_token_generation_check"
    CHECK ("token_generation" >= 1);
--> statement-breakpoint

ALTER TABLE "app_instances"
    DROP CONSTRAINT IF EXISTS "app_instances_claims_check";
--> statement-breakpoint

ALTER TABLE "app_instances"
    ADD CONSTRAINT "app_instances_claims_check"
    CHECK (
        jsonb_typeof("claims") = 'object'
        AND "claims"->>'kind' = 'app_instance'
        AND jsonb_typeof("claims"->'scopes') = 'array'
    );
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "app_instances_expires_at_idx"
    ON "app_instances" ("expires_at");
