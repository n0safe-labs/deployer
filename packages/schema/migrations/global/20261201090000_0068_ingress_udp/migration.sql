-- UDP ingress routes (docs/architecture/22-network-middleware.md).
-- A UDP route publishes an entrypoint-only router and a loadBalancer service; it carries no HTTP
-- matcher. Widen the protocol check so the compiler's `udp` section can be stored as a route.
ALTER TABLE "ingress_routes" DROP CONSTRAINT IF EXISTS "ingress_routes_protocol_check";
ALTER TABLE "ingress_routes" ADD CONSTRAINT "ingress_routes_protocol_check" CHECK ("protocol" IN ('http','https','udp'));
