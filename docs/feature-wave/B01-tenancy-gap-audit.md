# B01 — tenancy core gap audit

Scope: `apps/api/tier/project`, `apps/api/tier/runtime`, `apps/api/tier/identity`.
Method: grep for `db.select()` / `db.update()` / `db.delete()` on the tenant
tables (`projects`, `groups`, `services`, `environments`, `deployments`,
`variable_groups`, `environment_variables`, `apikey`) and read each call site for
an `organizationId` predicate. `file:line` is the statement that lacks the
predicate.

## Verification status: PASSING

The tenant-boundary e2e spec
(`apps/api/tier/project/src/e2e/tenancy/cross-organization-isolation.e2e-spec.ts`)
runs against the real project Nest module and the shared Postgres testcontainer:

```
cd apps/api/tier/project
DOCKER_HOST=unix:///Users/mathis/.colima/default/docker.sock \
VITEST_E2E=1 bun --bun vitest run --project project-e2e \
  src/e2e/tenancy/cross-organization-isolation.e2e-spec.ts
```

Result: `Test Files 1 passed (1)`, `Tests 6 passed (6)`.

What it proves, with two real organization rows, two signed-in users and one
project/service per org:

- project/service rows are written under the organization the tenant edge seeded
  (checked in Postgres directly);
- the list endpoints return only the caller organization's rows;
- reading the other org's project/service by id is `404`, with a control read
  under the owning organization returning `200`;
- creating a service under the other org's project is refused (`403`/`404`/`409`)
  and leaves no row behind.

Harness note: project's `src/e2e/runtime.ts` does not add the runtime app's
`seedNodeConfigPlugin`, so the full project root module cannot boot without a
`node_config` platform secret. The spec passes a test-only
`src/e2e/support/node-config-seed.ts` plugin; this is fixture setup, not a
production-code change. The earlier `0121_tenant_constraints` migration cast
(`apikey.scope_project_id` text vs `projects.id` uuid) is fixed at
`packages/nest/schema/migrations/global/20261209210000_0121_tenant_constraints/migration.sql:65`.

## Reachable from a controller and missing a tenant predicate

These are queries a request can reach where the SQL itself does not name the
active organization. Most have a scoped access check upstream today, so they are
defense-in-depth gaps rather than proven exploits; each still violates the
"repository is the tenant boundary" rule.

| #   | Location                                                                                                    | Query                                                                                                                              | Why it matters                                                                                                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `apps/api/tier/project/src/modules/project/repositories/project.repository.ts:308`                          | `countCollaborators`: `projectCollaborators` inner-joined to `projects`; `WHERE` has only `projectId` + `ne(userId, ownerId)`      | Counts another org's project team if a cross-org `projectId` reaches it. Called by project stats / team reads; the upstream project load is scoped today, so the SQL should still carry the org.                  |
| 2   | `.../project.repository.ts:1245`                                                                            | `countEnabledServicesForEnvironment`: `serviceEnvironments` filtered by `environmentId`/`isEnabled` only                           | The link table has no org column; the count is correct only because the environment id was resolved by a scoped read. A mixed/guessed environment id bypasses the repository boundary.                            |
| 3   | `.../project.repository.ts:1271`                                                                            | `countServiceEnvironmentLinks`: `serviceEnvironments` by `environmentId` only                                                      | Same as above; the environment-delete guard could be satisfied by another org's links.                                                                                                                            |
| 4   | `.../project.repository.ts:1285`                                                                            | `findEnvironmentDeploymentStatuses`: `deployments` by `serviceId IN (...)` + `environmentId` only, no `deployments.organizationId` | Returns deployment statuses for a cross-org environment/service pair. Reachable through the environment health payload.                                                                                           |
| 5   | `.../project.repository.ts:1591`                                                                            | `upsertServiceEnvironmentLink`: inserts/updates a link without an SQL check that `service` and `environment` share the active org  | A write path; if the service-layer ownership pre-check is skipped, it creates a cross-tenant link (the `service_environments` table has no org column to catch it).                                               |
| 6   | `.../project.repository.ts:1640`, `:1661`, `:1716`, `:1747`                                                 | `findTemplatesByProject`, `findTemplateById`, `updateTemplate`, `deleteTemplate`: keyed by `projectId` only                        | `variable_templates` is not in the B01 tenant-table list yet, but the read/write is reachable from the project controller and accepts a project id; nothing in SQL proves that project belongs to the active org. |
| 7   | `apps/api/tier/identity/src/modules/user/repositories/user.repository.ts:301`                               | `getUserDetails`: `apikey` by `referenceId = userId` only                                                                          | A user who belongs to two orgs sees every key they own in the "current" org's user-details screen. `apikey.organization_id` exists; the list should filter it.                                                    |
| 8   | `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts:1048`, `:1078`, `:1094` | `mergeMetadata`, `setPreviewSleep`, `recordHealthProbe`: `UPDATE deployments ... WHERE id = ?` only                                | Metadata/health writes by id with no org predicate. Currently called by the runner/autoscaler, not a controller; keep it that way or add the predicate.                                                           |
| 9   | `.../deployment.repository.ts:2409`, `:2482`, `:2756`                                                       | phase/status update and `delete`: `WHERE deployments.id = ?` (delete also selects by id first)                                     | Same class: by-id writes/deletes. An internal id leak or a future endpoint turns this into a cross-org write.                                                                                                     |
| 10  | `.../deployment.repository.ts:674`                                                                          | `touchAutoSleepAccess`: by `id` only                                                                                               | Same class.                                                                                                                                                                                                       |

## Cross-org scans that are intentionally global (not request paths)

These read every organization's rows but are reconcilers/cleanup and do not hand
the rows to a tenant-scoped caller. Listed so they are not mistaken for scoped
reads, and so a future controller does not reuse them.

- `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts:696` — latest successful deployment per service/environment, no org filter.
- `.../deployment.repository.ts:826` — autoscaling candidates across all services.
- `.../deployment.repository.ts:3234` — base query without a tenant clause (used by an internal listing path).
- `.../deployment.repository.ts:3604` — `countProjectDeploymentsSince` by `projectId` only.
- `apps/api/tier/runtime/src/modules/docker/domains/cleanup/docker-cleanup.protected-resources.ts:88`, `:104` — cleanup scans all successful/non-terminal deployments.
- `apps/api/tier/runtime/src/modules/docker/repositories/containers/links/docker-container-links-lookup.repository.ts:69` — lookup by deployment ids.
- `apps/api/tier/runtime/src/modules/schedules/repositories/service-schedule.repository.ts:533` — schedule lookup by `serviceId` only.

## Confirmed scoped (positive coverage)

- `project.repository.ts` `findMany` / `findById` / project `update` / `delete` carry `projects.organizationId = currentOrganizationId()`; `findEnvironmentsByProject` / `findEnvironmentById` / `updateEnvironment` / `deleteEnvironment` carry the environment predicate.
- `deployment.repository.ts` `findMany` (page + count) and `findById` carry `deployments.organizationId`.
- `identity/.../api-key.repository.ts` `list`, `findById`, `updateCredentials` carry `apikey.organizationId`.
- The e2e spec proves the list/read/create boundary for projects and services with real rows (see above).

## P08 log/metric note

Logs were fixed by the PM in `c8f415ffe` (`fix(runtime): assert project access
before reading service logs`): the service-log read now proves project access
before returning lines. Metrics were not covered by that change and may still be
unscoped — the metric read paths should be re-audited against the same
project-access predicate before P08 is closed.

## Recommended order

1. Add `organizationId` to the by-id runtime write helpers (#8–#10) or document
   them as internal-only with a type/name that says so.
2. Tighten the project environment/link counts and template reads (#1–#6).
3. Filter the identity user-details key list by `apikey.organization_id` (#7).
4. Re-audit the metric read paths for P08.
