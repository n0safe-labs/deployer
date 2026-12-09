-- 0117_capacity_plans.sql
-- C07 — capacity and accounting.
--
-- ── WHY A PLAN TABLE ───────────────────────────────────────────────────────
-- Seats were a constant in the project aggregate, the service count came from
-- `projects.settings.maxServicesPerProject`, deployment concurrency from another
-- settings key and the deployment queue's own default, and storage was not
-- enforced at all. One `platform_plans` row per plan is now the single place a
-- capacity decision lives; `projects.plan_id` selects it per project.
--
-- ── THE DEFAULT IS THE OLD BEHAVIOUR ───────────────────────────────────────
-- Every existing project gets `free`, whose entitlements intentionally match the
-- limits the platform enforced before this migration (50 seats, 20 services,
-- concurrency 3, a 10 GiB storage default). Introducing plans therefore does not
-- silently tighten a running installation; an operator can change a row.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- The runtime migrator marks a migration applied, but a restored volume or a
-- manual `db:push` can leave the DDL in place without the journal. Every object
-- below is created conditionally and the seed uses ON CONFLICT DO NOTHING so a
-- re-run never overwrites an operator's edited limits.

CREATE TABLE IF NOT EXISTS "platform_plans" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "seats" integer NOT NULL,
    "projects" integer NOT NULL,
    "services" integer NOT NULL,
    "concurrency" integer NOT NULL,
    "deploys_per_month" integer NOT NULL,
    "storage_bytes" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "platform_plans_name_idx"
    ON "platform_plans" ("name");

-- The seed mirrors PROJECT_PLAN_CATALOG in @deployer/contracts-entities.
INSERT INTO "platform_plans"
    ("id", "name", "description", "seats", "projects", "services", "concurrency", "deploys_per_month", "storage_bytes")
VALUES
    ('free', 'Free', 'The default plan for every project created without one.', 50, 100, 20, 3, 1000, 10737418240),
    ('starter', 'Starter', 'For a small team running a few production services.', 100, 250, 50, 5, 5000, 107374182400),
    ('team', 'Team', 'For an engineering team with many projects and previews.', 250, 1000, 200, 10, 25000, 536870912000),
    ('enterprise', 'Enterprise', 'For a large installation with dedicated capacity.', 1000, 5000, 500, 50, 250000, 5497558138880)
ON CONFLICT ("id") DO NOTHING;

ALTER TABLE "projects"
    ADD COLUMN IF NOT EXISTS "plan_id" text NOT NULL DEFAULT 'free';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'projects_plan_id_platform_plans_id_fk'
    ) THEN
        ALTER TABLE "projects"
            ADD CONSTRAINT "projects_plan_id_platform_plans_id_fk"
            FOREIGN KEY ("plan_id") REFERENCES "platform_plans"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

-- The owner's plan lookup ("what plan do this user's projects use?") and the
-- metering join read plan_id per project.
CREATE INDEX IF NOT EXISTS "projects_plan_id_idx" ON "projects" ("plan_id");
