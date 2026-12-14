-- 0223_attention_ownership.sql
-- E05: attention queue ownership, age and snooze-with-who-and-why.
-- See packages/schema/src/global/platform/attention-item.ts (`attentionItems`).
--
-- ── WHY OWNER LIVES ON THE ROW ──────────────────────────────────────────────
-- Assignment is visible to every operator for a shared condition, so
-- `owner_user_id` sits on the shared row. A personal watch row carries its
-- own assignment on its own row. `owner_capability` (the permission that can
-- close a row) is untouched.
--
-- ── WHY SNOOZE WHO/WHY IS SEPARATE COLUMNS ──────────────────────────────────
-- `snoozed_until` already says when a row comes back; who snoozed it and why
-- is the audit fact the queue shows next to it. The check below keeps who/why
-- from being set without an active snooze interval, and the widened shared
-- check keeps a shared row free of snooze actor while allowing its owner.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Columns/indexes are IF NOT EXISTS; constraints are guarded by name. The
-- shared-state check is dropped and re-added under its existing name so a
-- re-run converges on the widened definition.

ALTER TABLE "attention_items"
    ADD COLUMN IF NOT EXISTS "owner_user_id" text;
--> statement-breakpoint

ALTER TABLE "attention_items"
    ADD COLUMN IF NOT EXISTS "snoozed_by_user_id" text;
--> statement-breakpoint

ALTER TABLE "attention_items"
    ADD COLUMN IF NOT EXISTS "snooze_reason" text;
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'attention_items_owner_user_id_user_id_fk'
    ) THEN
        ALTER TABLE "attention_items"
            ADD CONSTRAINT "attention_items_owner_user_id_user_id_fk"
            FOREIGN KEY ("owner_user_id") REFERENCES "user"("id")
            ON DELETE SET NULL ON UPDATE NO ACTION;
    END IF;
END
$$;
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'attention_items_snoozed_by_user_id_user_id_fk'
    ) THEN
        ALTER TABLE "attention_items"
            ADD CONSTRAINT "attention_items_snoozed_by_user_id_user_id_fk"
            FOREIGN KEY ("snoozed_by_user_id") REFERENCES "user"("id")
            ON DELETE SET NULL ON UPDATE NO ACTION;
    END IF;
END
$$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "attention_items_owner_idx"
    ON "attention_items" ("owner_user_id")
    WHERE "owner_user_id" IS NOT NULL;
--> statement-breakpoint

ALTER TABLE "attention_items"
    DROP CONSTRAINT IF EXISTS "attention_items_shared_state_check";
--> statement-breakpoint

ALTER TABLE "attention_items"
    ADD CONSTRAINT "attention_items_shared_state_check"
    CHECK (
        "user_id" IS NOT NULL
        OR (
            "seen_at" IS NULL
            AND "snoozed_until" IS NULL
            AND "dismissed_at" IS NULL
            AND "snoozed_by_user_id" IS NULL
            AND "snooze_reason" IS NULL
        )
    );
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'attention_items_snooze_actor_check'
    ) THEN
        ALTER TABLE "attention_items"
            ADD CONSTRAINT "attention_items_snooze_actor_check"
            CHECK (
                ("snoozed_by_user_id" IS NULL AND "snooze_reason" IS NULL)
                OR "snoozed_until" IS NOT NULL
            );
    END IF;
END
$$;
