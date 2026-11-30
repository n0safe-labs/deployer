-- External ingress origins (docs/architecture/22-network-middleware.md).
-- A route may target an origin outside the overlay (an ExternalName Service such as a CDN)
-- instead of a service port. The owning service stays required; exactly one target is set.
ALTER TABLE "ingress_routes" ADD COLUMN IF NOT EXISTS "external_url" text;

-- Nullable so an external route carries no port; existing rows keep their value.
ALTER TABLE "ingress_routes" ALTER COLUMN "port" DROP NOT NULL;

ALTER TABLE "ingress_routes" DROP CONSTRAINT IF EXISTS "ingress_routes_port_check";
ALTER TABLE "ingress_routes" ADD CONSTRAINT "ingress_routes_port_check"
    CHECK ("port" IS NULL OR "port" BETWEEN 1 AND 65535);

ALTER TABLE "ingress_routes" DROP CONSTRAINT IF EXISTS "ingress_routes_external_url_check";
ALTER TABLE "ingress_routes" ADD CONSTRAINT "ingress_routes_external_url_check"
    CHECK ("external_url" IS NULL OR "external_url" ~* '^https?://');

ALTER TABLE "ingress_routes" DROP CONSTRAINT IF EXISTS "ingress_routes_target_check";
ALTER TABLE "ingress_routes" ADD CONSTRAINT "ingress_routes_target_check"
    CHECK (("external_url" IS NULL AND "port" IS NOT NULL)
        OR ("external_url" IS NOT NULL AND "port" IS NULL));

ALTER TABLE "ingress_routes" DROP CONSTRAINT IF EXISTS "ingress_routes_external_split_check";
ALTER TABLE "ingress_routes" ADD CONSTRAINT "ingress_routes_external_split_check"
    CHECK ("external_url" IS NULL OR "split" IS NULL);
