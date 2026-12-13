-- 0080_source_type_code_providers.sql
-- The deployment rows record which CODE provider produced the checkout. Gitea
-- and Bitbucket Cloud are now first-class source providers, so the stored
-- `source_type` enum must accept their ids as well.
ALTER TYPE "public"."source_type" ADD VALUE IF NOT EXISTS 'gitea';
--> statement-breakpoint
ALTER TYPE "public"."source_type" ADD VALUE IF NOT EXISTS 'bitbucket';
