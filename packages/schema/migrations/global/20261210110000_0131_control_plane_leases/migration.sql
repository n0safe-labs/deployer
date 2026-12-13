-- 0131_control_plane_leases.sql
-- Platform infrastructure: the durable record of the control-plane singleton leases.
--
-- The ELECTION is still the Postgres advisory lock held on a dedicated session
-- (`ControlPlaneLeaderService`). This table is the record peers and operators can
-- read: which process holds each named duty, the fencing epoch of that hold, and
-- when it was last proven alive.
--
-- ── THE EPOCH FENCES STALE WRITERS ────────────────────────────────────────
-- `epoch` belongs to (lease, process) and is incremented by every successful
-- acquisition. A process that lost its session but kept working carries a lower
-- epoch than the new holder; consumers that guard a singleton side effect must
-- reject a write whose epoch is not the current row's. `epoch = 0` means "never
-- acquired" — it is the value a released or absent lease reads as.
--
-- ── A RELEASED ROW STAYS ─────────────────────────────────────────────────
-- `released_at` is nullable and `release` updates the row instead of deleting it:
-- the last holder and the highest epoch remain evidence. A row with a null
-- `released_at` and an `expires_at` in the past is an ABANDONED lease, not a held
-- one: nothing may treat it as healthy without a renewal.
--
-- This is PLATFORM bookkeeping, not tenant data: no `organization_id`, and no FK
-- to any domain table.

CREATE TABLE IF NOT EXISTS "control_plane_leases" (
    "lease" text PRIMARY KEY NOT NULL,
    "holder_id" text NOT NULL,
    "epoch" bigint DEFAULT 0 NOT NULL,
    "acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
    "renewed_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "released_at" timestamp with time zone,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT "control_plane_leases_epoch_check" CHECK ("epoch" >= 0)
);
--> statement-breakpoint

-- The recorder's release/renew predicates name the holder; the index keeps a
-- stale holder's update cheap once several duties exist.
CREATE INDEX IF NOT EXISTS "control_plane_leases_holder_idx"
    ON "control_plane_leases" ("holder_id");
