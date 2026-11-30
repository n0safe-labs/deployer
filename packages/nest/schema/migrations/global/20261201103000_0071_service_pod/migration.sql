-- POD shape: one service may start several containers and mount files from config.
-- `sidecars` is a JSONB list of extra containers (name, image, command/args, env,
-- limits, ports, read-only root); `config_files` is a JSONB list of files written
-- per deployment and bind-mounted read-only at an absolute target. Both NULL mean
-- the single-container service every existing row already is. Additive: the
-- compose runner realizes them; the single-container runners refuse them.

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "sidecars" jsonb;

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "config_files" jsonb;
