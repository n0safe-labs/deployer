-- PROJ-048: multi-process services and extra port mappings.
-- `processes` is a JSONB list of process roles (web/worker) with their own
-- command, replicas and limits; `port_mappings` adds published container ports
-- on top of the primary `port`. Both NULL mean the single implicit process and
-- the single container port every existing service already has. Additive.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "processes" jsonb;

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "port_mappings" jsonb;
