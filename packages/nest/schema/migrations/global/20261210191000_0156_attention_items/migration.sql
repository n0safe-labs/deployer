-- 0156_attention_items.sql
-- C03: the persisted attention inbox (OBS-025) and its durable per-user state.
--
-- ── WHY THE CONDITION AND THE PERSON EACH GET A ROW ─────────────────────────
-- A condition is shared: deployments fail, nodes go silent and reviews come due
-- for the whole platform, so one row with `user_id IS NULL` describes it once.
-- Seen, snooze and dismiss are per person, so a row with that person's
-- `user_id` and the same fingerprint overrides the shared row for them alone.
-- The two partial unique indexes are the whole model: `(fingerprint)` where the
-- row is shared, `(user_id, fingerprint)` where it is not. A global unique on
-- `fingerprint` would stop two people dismissing the same row; a plain composite
-- unique would classify the shared row as one person's.
--
-- ── WHY THE GENERATION IS INSIDE `fingerprint` ─────────────────────────────
-- The fingerprint names the EVIDENCE (a deployment id, an approval count, a
-- node's last heartbeat, the latest failed delivery). Dismissing stores that
-- value, so a changed generation no longer matches and the row reopens without a
-- cleanup job. `condition_id` stays stable across generations so a client can
-- keep one row identity while its evidence moves.
--
-- ── WHY `href` IS STORED ───────────────────────────────────────────────────
-- A closed source (resolved incident, pruned deployment, deleted channel) has no
-- row left to derive a link from. The stored link is the stable target a
-- dismissed entry still needs.
--
-- ── WHY THE PER-USER ROW COPIES THE DISPLAY COLUMNS ────────────────────────
-- A dismissed row outlives the shared condition it came from. The copy is what
-- lets the person open it after the source has resolved and disappeared.
--
-- ── WHY KIND AND SOURCE TYPE ARE TEXT ──────────────────────────────────────
-- Every wave adds a source family. A PostgreSQL enum would turn that into a
-- type rewrite that locks readers; the BFF contract is the validator, and an
-- unknown value still fails at the screen that wrote it. Only `severity` has a
-- check, because those two words are the whole vocabulary.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "attention_items" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" text,
    "condition_id" text NOT NULL,
    "fingerprint" text NOT NULL,
    "kind" text NOT NULL,
    "source_type" text NOT NULL,
    "source_id" text NOT NULL,
    "project_id" text,
    "service_id" text,
    "severity" text NOT NULL,
    "title" text NOT NULL,
    "detail" text NOT NULL,
    "href" text NOT NULL,
    "owner_capability" text NOT NULL,
    "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
    "seen_at" timestamp with time zone,
    "snoozed_until" timestamp with time zone,
    "dismissed_at" timestamp with time zone,
    "resolved_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "attention_items_user_id_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE,
    CONSTRAINT "attention_items_severity_check"
        CHECK ("severity" IN ('blocking', 'action')),
    CONSTRAINT "attention_items_shared_state_check"
        CHECK (
            "user_id" IS NOT NULL
            OR (
                "seen_at" IS NULL
                AND "snoozed_until" IS NULL
                AND "dismissed_at" IS NULL
            )
        )
);

-- One shared row per evidence generation; NULL user ids are excluded from the
-- per-user index below, and non-NULL ids from this one.
CREATE UNIQUE INDEX IF NOT EXISTS "attention_items_shared_fingerprint_uidx"
    ON "attention_items" ("fingerprint")
    WHERE "user_id" IS NULL;

-- One override per person per evidence generation.
CREATE UNIQUE INDEX IF NOT EXISTS "attention_items_user_fingerprint_uidx"
    ON "attention_items" ("user_id", "fingerprint")
    WHERE "user_id" IS NOT NULL;

-- The queue and the bell read open shared rows worst-first.
CREATE INDEX IF NOT EXISTS "attention_items_open_idx"
    ON "attention_items" ("severity", "last_seen_at")
    WHERE "user_id" IS NULL AND "resolved_at" IS NULL;

-- The snoozed/dismissed views and the seen stamp read one person's rows.
CREATE INDEX IF NOT EXISTS "attention_items_user_state_idx"
    ON "attention_items" ("user_id", "snoozed_until", "dismissed_at")
    WHERE "user_id" IS NOT NULL;

-- A recovery event resolves every open row of one source identity.
CREATE INDEX IF NOT EXISTS "attention_items_source_idx"
    ON "attention_items" ("source_type", "source_id")
    WHERE "user_id" IS NULL AND "resolved_at" IS NULL;
