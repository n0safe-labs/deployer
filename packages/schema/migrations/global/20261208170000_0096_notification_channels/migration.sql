-- 0096_notification_channels.sql
-- FEAT-121 / FEAT-122: additional notification transports, sealed multi-field
-- credentials and the per-attempt count the delivery ledger reports.
--
-- The existing tables already hold the event filter, the incident dedupe and the
-- attempt ledger. They cannot hold a second credential (Pushover needs an
-- application token AND a user key; Resend needs an API key beside an address),
-- so the channel row gains ONE sealed JSON blob. `secrets` is read through the
-- same `encryptedText` codec as `target`/`signing_secret`, and no read response
-- ever returns it. The new `kind` values are part of the text enum in the Drizzle
-- schema, not a database CHECK, so widening the vocabulary needs no type change.
--
-- `attempts` is the number of HTTP calls the adapter made inside its bounded
-- retry budget. It is diagnostics on the ledger row the dispatcher already
-- writes; the outbox keeps owning cross-request retry and dead-lettering.

ALTER TABLE "notification_channels"
    ADD COLUMN IF NOT EXISTS "secrets" text;
--> statement-breakpoint

ALTER TABLE "notification_deliveries"
    ADD COLUMN IF NOT EXISTS "attempts" integer NOT NULL DEFAULT 1;
--> statement-breakpoint

COMMENT ON COLUMN "notification_channels"."secrets" IS
    'Encrypted JSON credentials (token, userKey, apiKey, larkSecret). Never returned by a read.';
--> statement-breakpoint

COMMENT ON COLUMN "notification_deliveries"."attempts" IS
    'HTTP attempts made by the adapter inside its bounded retry budget.';
