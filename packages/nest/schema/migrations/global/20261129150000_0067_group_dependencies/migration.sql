-- Group-level dependencies (docs/architecture/infrastructure-graph.md §1, §11).
-- A group declares that everything inside it depends on a group or a service; the edge is
-- inherited by every service below it. The service's own `service_dependencies` rows stay the
-- leaf-level declaration.
CREATE TABLE IF NOT EXISTS "group_dependencies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "group_id" uuid NOT NULL REFERENCES "groups"("id") ON DELETE CASCADE,
    -- Exactly one target: a whole group, or one service.
    "depends_on_group_id" uuid REFERENCES "groups"("id") ON DELETE CASCADE,
    "depends_on_service_id" uuid REFERENCES "services"("id") ON DELETE CASCADE,
    "is_required" boolean NOT NULL DEFAULT true,
    "created_at" timestamp NOT NULL DEFAULT now(),
    CONSTRAINT "group_dependencies_target_check" CHECK (
        (("depends_on_group_id" IS NOT NULL)::int + ("depends_on_service_id" IS NOT NULL)::int) = 1
    )
);

CREATE INDEX IF NOT EXISTS "group_dependencies_group_idx" ON "group_dependencies" ("group_id");
CREATE INDEX IF NOT EXISTS "group_dependencies_target_group_idx" ON "group_dependencies" ("depends_on_group_id");
CREATE INDEX IF NOT EXISTS "group_dependencies_target_service_idx" ON "group_dependencies" ("depends_on_service_id");
CREATE UNIQUE INDEX IF NOT EXISTS "group_dependencies_target_uq"
    ON "group_dependencies" (
        "group_id",
        coalesce("depends_on_group_id", '00000000-0000-0000-0000-000000000000'::uuid),
        coalesce("depends_on_service_id", '00000000-0000-0000-0000-000000000000'::uuid)
    );
