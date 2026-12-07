# Live acceptance — new feature wave, 2026-12-07

> **Status:** the dev stack runs from freshly rebuilt images at `2a25072c2`,
> setup completed, and every new surface that does not need a Swarm control
> plane was exercised live. The static builder, service patches, Docker cleanup,
> node evacuation, embedded-registry status and the new consoles all answered
> from real data. PITR/HA execution, managed-database provisioning, registry
> enable/rotate and workload evacuation remain gated on a Swarm cluster.

## Environment

- Branch `rewrite-v3`, final image build from `2a25072c2`; Colima Docker.
- `docker compose -p compose --profile all -f infra/docker/compose/docker-compose.dev.yml`.
- The global database was empty at the start of this pass. The setup-session
  engine (orchestrator `POST /setup/session/update` + `apply`) provisioned it:
  local strategy, `admin@admin.com`, `managedWeb: api-only`, `setup_done`.
  Migrations applied: **107**.
- All tier services and the BFF reached `healthy`; `/health/platform/ready`
  reported `state: "healthy"`. The orchestrator joined the host node-agent
  through `/run/deployer-node/agent.sock` (the compose door fix).

## New surfaces, live

### Docker cleanup (FEAT-051)

- `GET /cleanup/policy` returned the disabled default; `PATCH /cleanup/policy`
  saved an enabled, dry-run policy with a 1% threshold and `deployer-`/`compose-`
  exclusions.
- `POST /cleanup/run {"dryRun":true}` accepted and completed run
  `74679712-9fcb-4223-bb56-edca66f5a3fd`: disk before 47.44% used (30.9 GiB
  free), after 47.78% used, `reclaimedBytes: 0`, builder cache `planned: 1`,
  `removed: 0`. No resource was removed.
- `GET /cleanup/runs` returned the run with per-scope counts and no error.
- The policy was disabled again after the check. The console renders the policy,
  status, manual run and history at `/fleet/cleanup`.

### Node evacuation (FEAT-036)

- `GET /fleet/nodes/evacuation` returned the reconciler config and an automatic
  sweep with `skippedReason: "not-a-swarm-manager"`.
- `POST /fleet/nodes/evacuation/trigger {"dryRun":true}` returned sweep
  `d3b9f326-b48b-42c2-aab6-f4583d16b946` with trigger `manual`, dry-run true and
  the same honest skip. No workload was touched.
- The Fleet page renders the config, last sweep and a manual trigger.

### Embedded registry (FEAT-043)

- `GET /settings/registries/embedded` returned phase `unsupported`, supported
  false, reason “The embedded registry needs a Swarm; this engine is not a swarm
  member.”, volume `deployer_registry_data`, image `registry:2`, and no URL.
- `POST /settings/registries/embedded/test` returned 200 with
  `reachable: false`, “The embedded registry is not configured. Enable it
  first.” — a reported answer, not a raised error.
- Enable/rotate/disable are correctly refused until a Swarm exists. The Settings
  → Registries page renders the panel and its daemon-trust facts.

### Managed databases (FEAT-006, new console)

- `GET /databases` returned 200 with an empty page; `GET /databases/{id}/ha`,
  PITR and backup procedures are mounted on the BFF.
- The console renders `/databases` (list, filters, empty state), the create sheet
  (project, engine, name, optional image/database/username/publish window) and
  the detail tabs (overview, connection reveal, backups, PITR, HA).
- Creating a database is **blocked by the missing Swarm**, as is PITR/HA
  execution. The create flow first creates the project service row the runtime
  links the database to; the runtime currently refuses an absent `serviceId`.
  The publish-window input is accepted but this build leaves the port internal.

### Static site + patches (FEAT-040, FEAT-046)

- Created project `acceptance` and service `static-demo` from
  `https://github.com/octocat/Hello-World.git` with builder `static`, build
  command generating `dist/index.html`, and a patch `site-note.txt`.
- Release `c0dc56d2-684f-4d31-81a0-a6bda3dd40e4` reached `success` (build
  37.4 s, deploy 1.9 s) with image
  `deployer/8ab2f45e-71bd-4e22-993b:c0dc56d2-684f-4d31-81a0-a6bda3dd-static`
  and digest `sha256:8795fe8c…`.
- The running container `8ab2f45e-71bd-4e-static-runtime` serves the exact
  generated page through nginx (`static from deployer`). A second release
  (`bb5765db-442c-43e1-aa4c-988ea4aee640`) also succeeded.
- The sealed release manifest contains `patches.applied` and
  `effectiveConfig.patches` with `path: "site-note.txt"`, `sizeBytes: 36` and
  `sha256: dbcf8e9c…`; content is not stored in the manifest.
- Domain/TLS was not re-tested: the project has no verified domain in this pass.
  The static container is reachable internally; the domain path is the same
  ingress path already exercised for image services.

## Defects found and fixed during acceptance

1. **BFF cleanup called the runtime’s standalone contract**, so the client
   missed the parent `/docker` prefix and hit a 404. It now binds the full
   `dockerContract`; `/cleanup/*` returned 200 live.
2. **Static service creation stored strategy `rolling`**, but the shared static
   config requires `recreate`. The create mapper now pins `recreate`; the live
   static release above proves it.
3. **`POST /databases` returned a `{status,headers,body}` envelope**. The
   contract now declares the managed-database output and the controller returns
   the row directly.
4. The orchestrator’s node-agent socket door was already fixed in compose; the
   live orchestrator log confirms it joined through the mounted door.

## Gates

- `bun run check:quality-ratchet` — 0 known-red tasks, no new failures.
- Contract implementation guard — 1046 procedures across 7 packages.
- Runtime, BFF, project, entities, schema and dashboard type-check/lint clean.
- 166 database tests, 935 deployment tests, 60 project tests, 15 entity tests,
  21 schema migration/ownership tests, 12 BFF surface tests, 1194 dashboard
  tests.

## Remaining prerequisites

- **Swarm control plane:** managed-database provisioning, PITR enable/base/
  restore, HA enable/failover, embedded-registry enable/rotate, and evacuation
  moves. The dev compose profile deliberately does not run Swarm.
- **A verified project domain:** static-site domain/TLS acceptance.
- **Cloud credentials:** provisioning and auto-update digest checks (unchanged
  from the 2026-12-06 pass).
