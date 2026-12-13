-- PROJ-047: the health check was path/timings only. These columns extend the saved
-- probe to the full matrix the deploy uses: method, scheme, host, a dedicated probe
-- port, a start period, the expected status/body, and a command probe.
-- Additive; existing services keep probing HTTP GET /health on 127.0.0.1.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "health_check_method" text DEFAULT 'GET';

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "health_check_scheme" text DEFAULT 'http';

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "health_check_host" text DEFAULT '127.0.0.1';

-- NULL means the service's own port is the probe port.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "health_check_port" integer;

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "health_check_start_period" integer DEFAULT 0;

-- NULL means "any 2xx", which is what the wget probe accepted before this change.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "health_check_expected_status" integer;

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "health_check_expected_text" text;

-- When set, the command runs inside the container instead of the HTTP probe.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "health_check_command" text;
