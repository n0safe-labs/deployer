-- 0343_api_key_ip_allowlist.sql
-- H06: per-API-key CIDR allowlist. An empty array means the key is not IP-restricted.
-- Idempotent: ADD COLUMN IF NOT EXISTS.

ALTER TABLE "apikey"
    ADD COLUMN IF NOT EXISTS "ip_allowlist" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
