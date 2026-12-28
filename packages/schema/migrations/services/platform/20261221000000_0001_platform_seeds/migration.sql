-- Default rows for the platform service's OWN database.
-- Mirrors the global seeds from 0117 (capacity plans), 0137 (retention
-- policies) and 0119 (default tenant app_config). Every statement is
-- idempotent: ON CONFLICT DO NOTHING keeps operator edits on re-run.

INSERT INTO "platform_plans"
    ("id", "name", "description", "seats", "projects", "services", "concurrency", "deploys_per_month", "storage_bytes")
VALUES
    ('free', 'Free', 'The default plan for every project created without one.', 50, 100, 20, 3, 1000, 10737418240),
    ('starter', 'Starter', 'For a small team running a few production services.', 100, 250, 50, 5, 5000, 107374182400),
    ('team', 'Team', 'For an engineering team with many projects and previews.', 250, 1000, 200, 10, 25000, 536870912000),
    ('enterprise', 'Enterprise', 'For a large installation with dedicated capacity.', 1000, 5000, 500, 50, 250000, 5497558138880)
ON CONFLICT ("id") DO NOTHING;

--> statement-breakpoint

INSERT INTO "retention_policies"
    ("scope", "enabled", "retention_days", "max_rows", "updated_by")
VALUES
    ('platform_audit', true, 365, NULL, 'system'),
    ('auth_audit', true, 365, NULL, 'system'),
    ('runtime_logs', true, 7, 200000, 'system')
ON CONFLICT ("scope") DO NOTHING;

--> statement-breakpoint

INSERT INTO "app_config" ("key", "value", "description")
VALUES (
    'tenant.default_organization_id',
    '"00000000-0000-0000-0000-000000000001"',
    'The organization legacy rows were backfilled into (B01 tenancy).'
)
ON CONFLICT ("key") DO NOTHING;
