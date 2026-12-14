-- 0222_operator_brief_marks.sql
-- E05: the operator brief's last-seen mark — one row per person, written only
-- by the brief's ack with the server's clock.
-- See packages/schema/src/global/platform/operator-brief-mark.ts.
--
-- ── WHY THE PRIMARY KEY IS THE USER ─────────────────────────────────────────
-- The brief is per operator, not per tenant or per project: a visit is a
-- visit. One row keyed on the user makes the ack a single-row upsert and a
-- deleted account takes its mark with it (cascade).
--
-- ── WHY `last_seen_at` HAS NO DEFAULT ───────────────────────────────────────
-- A default would let any stray insert fabricate a visit. Only `ack` writes
-- the column, always with an explicit server timestamp; `updated_at` alone
-- carries the `now()` default the brief's upsert maintains.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- The table is created conditionally, so a restored volume that still has
-- the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "operator_brief_marks" (
    "user_id" text PRIMARY KEY NOT NULL,
    "last_seen_at" timestamp with time zone NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "operator_brief_marks_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION
);
