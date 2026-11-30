# Dashboard: what the backend still has to provide

Written 2026-11-25, revised 2026-11-26 for the tree of groups and services (section 0). Audience: whoever builds the API side. The dashboard (`apps/dashboard`) is
finished enough to show every feature below; wherever the backend could not answer, the screen runs
on sample data labelled "Preview". This document lists, per feature, **what the screen expects, what
the backend already has, and what is missing**, so the previews can be replaced one by one.

## How to read this

Every feature gets one of four verdicts.

| Verdict | Meaning | Typical work |
|---|---|---|
| **Expose** | The owning service already implements it; the `bff` has no procedure for it. | Add a screen-shaped procedure to `packages/contracts/bff/modules/*` and a `bff` controller that composes the service call(s). No new domain logic. |
| **Extend** | The service has part of it. | Add fields, procedures or rules to the service, then expose. |
| **Build** | Nothing exists (no table, no service, no worker). | New domain module, persistence, worker and contract, then expose. |
| **Fix** | It exists but is broken or unsafe. | Bug or security work. |

How I checked: I searched `apps/api`, `packages/contracts` and the entity schemas for each capability,
and read the service contract folders. "No trace found" means a search by name found nothing in code;
it does not prove nothing is planned (see `docs/audit-2026-10-25/roadmap/features.md`). Items marked
*unverified* were not read in enough detail to be sure.

## 0. The tree of groups and services (Build, and it changes how to read everything below)

The product model is now **a tree of groups and services**, not organization, projects and services
(`docs/architecture/deployer-model.html`, `docs/architecture/infrastructure-graph.md`,
`docs/architecture/service-model.md`). The dashboard no longer shows a projects section: groups are
the address, and service pages live at `/services/<id>`.

**Status 2026-11-26:** the tree now has rows and procedures. `groups`, `group_settings`,
`group_environments`, `group_blueprints`, `group_service_environments` and `services.group_id` exist;
`svc-project` serves a `group` contract (`tree`, `save`, `create`, `update`, `remove`, settings,
environments, domains, blueprint, move-service) and the BFF composes it; the dashboard reads and
writes the whole tree through it. Services are addressed by id through a `services` BFF namespace;
the old public `projects` router and the dashboard's project routes/hooks are gone. A legacy project
row still owns a top-level group's services, releases and collaborators, so `group.project_id` is
the storage bridge. Ports, service bindings and
boundary network policies are persisted with the tree too, and exposure is stored as a distance
(`process`, `service`, `group`, `ancestor`, `public`). Still missing: enforcement in every worker
(only writes are checked), name resolution at deploy, move preview with a resolved diff, aliases
after a rename, generated Traefik configuration, and the files-in-Git projection.

| Gap | What is missing | Verdict |
|---|---|---|
| Group tree | `group` entity (parent, name, path, depth up to 8, reserved flag for `_internal`), `service.group_id`, move with a diff preview, several root groups per install | Build |
| Environment declarations | Environments declared on a group (name, kind, order, overrides), inherited, added lower down, never removed by a lower level; a service's chosen environments; `service_instance` per pair; a service with none has one shared instance | Build (today: environments are rows of a project) |
| Settings cascade | Sections (environments, domains, providers, source and runner defaults, network, routing and edge, variables and secrets, placement, releases, access, operations, ownership, blueprint) with override, merge, default and enforce modes, environment-scoped values, effective value **with provenance**, reset to inherited, enforce checks on every write | Build |
| Blueprints | What a new service created in a group starts with; Add service pre-filled from it | Build |
| Exposure by distance | A port's exposure is process, service, group, an ancestor group, or public; binding rule: the consumer must be inside the distance; no grant objects (replaces the `shared_grant` idea) | Build (today: project/global plus grants) |
| Boundaries | A group flag with range, DNS suffix, stance, mutual TLS, egress; the nearest boundary decides; deny, exposure, allow, binding, default stance | Build (today: one network per project) |
| Inherited access | Roles granted on a group, inherited down, limited by environment kind; a lower level may not loosen an enforced value | Extend (today: project members) |
| Tree as files | A settings file per group, a directory per service, kept in git with drift as a finding | Build |
| Component model | `service_component` with source, build and runner per component; execution modes (service, function, schedule, job, daemon, static); engine (auto, docker, swarm); tier and owner; releases per component in a fixed order | Build (see `service-model.md`) |

The dashboard keeps the component model in a per-top-level-group store in the browser
(`domains/topology/persist.ts`); it survives a reload and is not shared between people.

## 1. The pattern that applies to every item

1. **The dashboard only knows `bffContract`** (`packages/contracts/bff`). A feature that lives only in
   `svc-project`, `svc-runtime`, `svc-fleet` or `svc-identity` is invisible to it until the `bff`
   composes it into a procedure shaped like one screen. This is the single biggest reason for mocks.
2. **Every new procedure needs an access declaration** (`accessSelf` / resource requirement). The
   boot audit currently reports undeclared procedures; do not add more (section 26).
3. **Reads that can partly fail return `notChecked`**, not zero. Keep that for every new read.
4. **Streams** (logs, events, metrics) need an SSE/stream procedure in the `bff`. The dashboard
   currently polls or generates lines client-side.
5. **Time series need storage.** Nothing in the platform persists metric history (section 3). This
   is the largest shared dependency: metrics charts, resource history, usage reports, uptime, and
   alert evaluation all need it.

## 2. Summary table

| Section | Feature (dashboard route) | Verdict | One line |
|---|---|---|---|
| 4 | Service dependencies (`/projects/:p/dependencies`) | Expose | `svc-project` has add/list/update/remove/graph; no bff procedure. Impact analysis and ordered redeploy are new. |
| 5 | Preview environments (`/projects/:p/previews`, service tab) | Extend | Runtime has run/teardown/promote, fleet has list/extend/destroy + TTL job. Rules, PR automation, logs, protection are missing. |
| 6 | Service logs (`/services/:s/logs`) | Extend | Per-container streaming exists; no per-service aggregation, no history. |
| 7 | Service and project metrics (`/metrics`, `/monitoring`) | Build | No per-service CPU/memory/network/request/latency history. |
| 8 | Service variables (`/variables`) | Expose | Service-level variable routes exist; bff only has per-environment CRUD. |
| 8 | Environment compare, promote, references, groups | Build + Expose | Promotion and `${ref}` resolution have no backend. Variable groups exist in `svc-project`. |
| 9 | Service build config (`/build`) | Build | No build settings model. |
| 10 | Service runtime config (`/runtime`) | Extend | Resource config sections exist; scaling policy, update strategy, placement, volumes mostly do not. |
| 11 | Config history and manifest (`/history`) | Expose | Config-repo and manifest procedures exist in `svc-project`. Deploy-hook exists. |
| 12 | Databases (`/databases`) | Expose | Runtime manages databases, backups, schedules, connection string. Metrics, restore, resize, password rotation are missing. |
| 13 | Templates (`/projects/templates`) | Expose | Template CRUD/install contracts exist; not routed in `bffContract`. |
| 14 | Container detail: logs, processes, files, terminal | Expose | All four exist in `svc-runtime`; bff exposes only list, logs, action. Security review needed. |
| 15 | Fleet services, tasks, networks, events, image scan | Expose + Extend | Cluster scale/rollback/promote/drain and engine events exist; networks are read-only. |
| 16 | Certificates and TLS (`/ssl`, `/network/certificates`) | Extend | Inventory + refresh exist; upload, auto-renew setting, TLS policy, ACME config do not. |
| 17 | Jobs and release queue (`/jobs`, `/releases/queue`) | Expose + Build | Runtime has a queue, dead letter, retry policies. Scheduled service jobs do not exist (only DB backups). |
| 18 | Alerts, health checks, status page | Build | No trace of alert rules, health-check jobs or a status page. |
| 19 | Registries (`/settings/registries`) | Expose | Fleet has registries CRUD + check; bff has none. |
| 20 | Usage and reports (`/settings/usage`) | Expose | Identity has analytics usage and reporting; bff has none. |
| 21 | Access: audit names/filters, key scopes, review, sessions | Extend | Audit filters by exact target only; API keys have expiry and last-used but no scopes. |
| 22 | Notifications centre and preferences | Build | No server-side read state or preferences. |
| 23 | Git deployment rules and webhooks (`/git`) | Expose | Deployment rules CRUD exists in `svc-project` and `svc-fleet`. |
| 24 | Board and release extras: pipeline stages, promote, compare | Extend | Stage timings and release diff are not recorded. |
| 25 | Cross-project services list (`/services`) | Extend | Needs a single paged procedure; the UI currently fans out. |
| 25 | Project activity feed | Extend | Needs one server-side feed. |
| 26 | Defects found while doing this | Fix | Listed in section 26. |

---

## 3. Platform foundations (needed by many features)

### 3.1 Metrics and time-series store: Build
Used by: service metrics, project monitoring, node and fleet resource history, database metrics,
usage charts, uptime, alert rules, release pipeline timings.

- **What exists:** point-in-time node metrics (`@deployer/system-metrics`, fleet `/nodes/servers/metrics`),
  identity analytics (`/metrics/resources`, `/application`, `/database`, `/deployments`, `/health`,
  `/realtime`, each with a stream) and the Docker engine API for container stats.
- **Missing:**
  - A collector that samples **per container and per service** (CPU, memory, network I/O, restarts,
    OOM kills) on an interval on every node, tagged with `serviceId`, `projectId`, `environmentId`,
    `nodeId`.
  - **Storage with retention and downsampling** (for example 10 s for 1 h, 1 min for 24 h, 15 min for
    30 d, 1 h for 1 y). A new table family or an embedded TSDB; today nothing is persisted.
  - **Request metrics** (rate, error rate, p50/p95/p99 latency) per service. Source options:
    Traefik access logs or Prometheus metrics (entrypoint and service labels), aggregated by the
    same collector. Without this the request/latency charts cannot be real.
  - A read API: `metrics.query({ scope, metric, from, to, step })` returning aligned series, plus a
    stream for "live" views.
- **Fleet-wide:** the mesh already moves node state; decide whether samples are collected locally
  and pulled by `svc-fleet`, or pushed.
- **Size:** L (largest shared item). Do it once and the six features above become Expose.

### 3.2 Log aggregation and retention: Extend
- **Exists:** container log read and stream in `svc-runtime`; deployment (build) logs with download.
- **Missing:** a per-**service** log API that merges all replicas across nodes with replica and stream
  labels (`stdout`/`stderr`), cursor pagination and time-range query, server-side search and level
  filter, and **retention** beyond what Docker's `json-file` driver keeps (the gap catalogue notes no
  log retention at all). Needs a log driver or a shipper writing to a store.
- **Size:** M to L.

### 3.3 Event and audit emission: Extend
Many screens show "who did what". Make every mutation emit an audit event with a stable `actorId`,
`action`, `resourceType`, `resourceId`, `projectId`, `before`/`after` (or a diff). Today the audit log
can only be filtered by exact `targetId`, and the dashboard cannot show names (section 21).

### 3.4 Scheduler and durable jobs: Build
Needed by scheduled service jobs, report schedules, preview expiry, certificate renewal, alert
evaluation. Backups already have a schedule model (`backup.rules.ts`, `database-backup.service.ts`).
Generalise it into a platform scheduler with leader election (single runner per cluster), missed-run
policy and run history. The roadmap lists "Scheduled jobs and cron" in
`docs/audit-2026-10-25/roadmap/features.md`.

### 3.5 Secrets handling: Extend
The gap catalogue (S-1, S-2) records environment variable values stored in plaintext and `isSecret`
never enforced. Several screens (variables, API keys, registries, certificates private keys) assume
write-only secrets: the API must never return a stored secret value, only a masked form or a
fingerprint, and must encrypt at rest (`encryptedText` already exists for provider credentials).

### 3.6 Real-time channel for the dashboard: Extend
Lists poll today (5 to 15 s). Expose a single multiplexed stream (`events.subscribe(scopes)`) for
release status, preview status, node state, incidents and approvals, so the Board, inbox bell and
queue update without polling.

---

## 4. Service dependencies

**Dashboard expects:** a graph of services (and databases) with typed edges (runtime, startup order,
network), a start condition (`started` or `healthy`), a required flag, cycle rejection, impact
analysis and ordered redeploy.

**Exists:** `svc-project` contract `service/dependencies` (add, list, update, remove, graph);
routes `/services/:id/dependencies`, `/dependencies/graph`, `/dependencies/:dependencyId`.

**Missing:**
- **Expose:** `projects.dependencies.graph/add/update/remove` in the bff.
- **Edge model:** confirm the stored edge has `kind`, `condition` and `required`. If it has only
  "depends on", extend the table and contract.
- **Cycle detection on write** (server side, with the loop path in the error), not only in the UI.
- **Impact query:** `dependencies.impact({ serviceId })` returning transitive dependents and a
  restart order.
- **Ordered rollout:** the runtime must honour dependency order when it deploys or restarts several
  services (topological stages, wait for `healthy` where required, stop on failure). Check
  `deployment.service.ts` and the compile-plan code; if it deploys services independently, this is a
  Build item in the runtime.
- **Deletion guard:** the service already has `deletion-impact`; make it use the same graph.

## 5. Preview environments

**Dashboard expects:** per-project rules (auto-create for pull requests and branch patterns, services
included, TTL, auto-destroy on merge or close, concurrency limit, URL pattern, variable overrides,
protection, approval, PR comment); a live list with expiry; create manually; detail with logs,
variables and activity; extend, redeploy, destroy, promote.

**Exists:**
- `svc-runtime`: previews run, teardown, promote, previews per service; `previews.ts` in the
  deployment contract.
- `svc-fleet`: `/previews/project/:projectId`, extend, destroy; `PreviewTtlCleanup` (every 10 min).
- `svc-project`: `deployment-rules` CRUD; `service/preview-topology` (resolve).
- bff: list, extend, destroy only.

**Missing:**
- **Preview rules entity** (per project): branch/PR patterns, included services, TTL default,
  max concurrent, URL pattern, protection mode, approval, comment toggle. Deployment rules cover
  "which event deploys where" but not preview policy.
- **Pull request lifecycle:** webhook handling for `opened`, `synchronize`, `closed`, `merged` that
  creates, updates and destroys previews, plus the **PR comment** with the URL (GitHub/GitLab API).
  Check `webhook.service.ts` and the `/webhooks/github` controller for what is handled.
- **Naming and routing:** per-preview hostnames from the URL pattern, wildcard DNS and certificate
  (needs the certificate work in section 16), and cleanup of routes on destroy.
- **Protection:** basic-auth or sign-in gate in front of a preview (Traefik middleware).
- **Variable inheritance with overrides** and a preview database strategy (shared, snapshot, empty).
- **Per-preview logs, variables, events, resource use** (needs 3.1 and 3.2).
- **Concurrency cap enforcement** and a quota.
- **Bugs to fix first:** `PreviewTtlCleanup` currently fails with
  `Cannot destructure property 'db' from null or undefined value` (section 26).

## 6. Service logs

Covered by 3.2. Procedure to add: `services.logs({ serviceId, from, to, level, stream, replica,
q, cursor })` and `services.logStream(...)`. The dashboard "Download" builds a file from loaded lines;
a server-side export for large ranges would be better.

## 7. Service and project metrics, monitoring

Covered by 3.1. Procedures to add: `services.metrics({ serviceId, range })` (CPU, memory with limit,
network in/out, request rate, p95 latency), `services.replicas({ serviceId })` (per replica state, node,
restarts, started), `projects.monitoring({ projectId })` (rollup and per-service health), plus
`replicas.restart`. Resource limits come from the service config (section 10).

## 8. Variables, environments, promotion, references, groups

**Dashboard expects:** per-service variable view with secrets masked; paste `.env`; restart-needed
notice; compare two environments and promote selected keys; `${service.VAR}` references with
resolved value and cycle/missing detection; variable groups attachable to many services and
environments; clone environment; protected environments; secret hygiene hints.

**Exists:** environments and variables CRUD (bff); `svc-project` has variable templates, variable
groups with attachments, resolved variables, service-environment links, and a per-service
`environment-variables` route.

**Missing:**
- **Expose:** service-scoped variables, groups, templates, resolved variables.
- **Build: promotion** (the gap catalogue notes the table is schema-only): `environments.promote
  ({ from, to, keys, overwrite })` with a diff endpoint `environments.diff({ from, to })` that never
  returns secret values (compare by keyed hash).
- **Build: dynamic variables.** No trace of `isDynamic`, `template`, `resolvedValue`,
  `resolutionStatus` in code. Needs a resolver (parse `${service.KEY}`, resolve against other
  services' variables and runtime facts such as host and port, detect cycles and missing refs),
  re-resolution when a referenced value changes, and status fields on the variable.
- **Secrets:** enforce `isSecret` (never return values; see 3.5); audit reads of secret values.
- **Protected environments:** a flag that makes releases to it require approval (the approvals
  machinery exists in identity and runtime).
- **Clone environment** with options (copy variables, secrets as references, domains, service
  settings): the create call needs the options.
- **Restart-after-change:** changing a variable should be able to flag "restart needed" and offer a
  rolling restart (gap catalogue E-6).
- **Unused variable detection** (a variable no service reads) needs a usage index.

## 9. Service build configuration

**Dashboard expects:** builder (Dockerfile, Nixpacks, Buildpacks, Compose, Static), root directory,
Dockerfile path, install/build/output commands, build arguments with secrets, build cache with clear,
watch paths for monorepos, auto-deploy on push, timeout, build resources, a resolved build plan and
build history.

**Exists:** the runtime has a builder registry ("2/5 available: dockerfile, docker_compose" in the
boot log), a plan compiler (`compiler.ts`, `plan-snapshot.ts`) and provider schemas.

**Missing (Build):**
- A **service build settings model** and contract (the v2 comparison notes "no build contracts").
- Three of five builders are unavailable at runtime; Nixpacks, Buildpacks and Static must be
  implemented or removed from the choice.
- **Build cache** management (per service) and an API to clear it.
- **Build history** with duration, cache hit and commit (deployment records may hold some of this;
  check `deployment` schema), and **monorepo watch paths** applied by the webhook handler.
- Build arguments with secret handling (3.5).

## 10. Service runtime configuration

**Dashboard expects:** replicas and autoscaling (min, max, target CPU, scale-down delay), CPU and
memory limits and reservations, restart policy with retries, start command, port, graceful shutdown,
update strategy (rolling or recreate, surge, unavailable, rollback on failed health check),
placement constraints, persistent volumes.

**Exists:** project config sections (`general`, `environment`, `deployment`, `security`, `resource`,
`notification`); cluster `scaleService`; the entity contracts mention `autoscaleEnabled` and an
`autoscaling` object, but only as fields (no controller or loop found).

**Missing:**
- **Expose** resource and deployment config to the bff.
- **Build: autoscaler.** A control loop reading metrics (3.1) and calling scale; policy storage,
  cooldowns, min/max, audit of scale events.
- **Update strategy** fields mapped to Swarm `UpdateConfig` and `RollbackConfig`, including automatic
  rollback on a failed health check.
- **Placement** constraints mapped to node labels (labels exist on nodes), and validation against
  real nodes.
- **Volumes:** persistent volume claims per service with size and node pin; today volumes are listed
  read-only.
- **Validation** that limits are at least reservations and fit node capacity (capacity and allocation
  exist in fleet).

## 11. Config history, manifest, deploy hook

**Exists:** `svc-project` routes: config-repo (`status`, `plan`, `apply`, `rollback`, `drift`,
`history`, `revisions`, `diff`, `restore`, `managed`, `sync`), manifest (`plan`, `apply`, `generate`,
`drift`), deploy-hook (POST, GET, DELETE).

**Missing:**
- **Expose** all of these in the bff, scoped to a service (config-repo is project scoped today).
- **Per-service revision history** with actor and a structured diff. If revisions store only whole
  files, add a diff endpoint (it exists as `/config-repo/diff`; confirm the granularity).
- **Drift reconcile** action (`drift` reads; applying a fix needs a procedure).
- **Deploy hook:** rotate and revoke exist as create/delete; add a "last used" and a delivery log.

## 12. Databases

**Exists:** runtime `databases` list/create/get/delete, start, stop, restart, connection string,
backup schedules, backup executions, create backup (all present in the boot route log).

**Missing:**
- **Expose** everything above in the bff (project-scoped).
- **Restore** from a backup (no restore route seen), point-in-time recovery if wanted.
- **Resize storage**, change version, move node, **rotate password**.
- **Metrics** (connections, storage growth, cache hit): needs 3.1 and per-engine exporters.
- **Engines:** the dashboard offers Postgres, MySQL, Redis, MongoDB; confirm each is implemented in
  `managed-database.schema.ts` and the runtime image catalogue.
- **Backup retention and off-node storage** (S3-compatible target) and backup verification.
- **Network exposure:** private by default, an optional public endpoint through the edge.

## 13. Templates

**Exists:** `svc-project` template CRUD and compatibility/validation routes; the bff has the contract
folder `template/` (create, update, delete, find, list, install, migration, compatibility,
resolver, validation) but it is **not mounted** in `bffContract`.

**Missing:**
- **Mount** the template router in `bffContract` and implement its bff controllers.
- **A catalogue source** (official templates, versions, community submissions). The dashboard shows
  13 sample templates; the backend needs seed data or a registry.
- **Install as a transaction:** dry run ("what will be created"), then create services, databases,
  domains and variables atomically with rollback on failure and progress reporting.
- **Compatibility matrix** per environment kind and resource estimate.
- **Template upgrades** (`version-migrations` routes exist; expose them).

## 14. Container detail: logs, processes, files, terminal

**Exists in `svc-runtime`:** `/docker/containers/processes` (+stream), `/files` (read, write, delete,
rename, mkdir), `/terminal` (open, stream, input, close), `/logs`, `/inspect`.

**Missing:**
- **Expose** processes, files, terminal and inspect in the bff, node-scoped (a container lives on one
  node; the call must route through the mesh to the owning node).
- **Authorization and audit:** file write and terminal are remote code execution. They need
  step-up authentication, a dedicated role/permission, an audit entry per session and per file
  change, session recording (optional) and idle timeout.
- **Process kill** (send signal) is not in the contract list seen: add it.
- **Container stats** (CPU/memory) via 3.1.
- **Upload** with size limits and a download endpoint (the file view shows text only).

## 15. Fleet: services, tasks, networks, events, image scanning

**Exists:** fleet cluster contract with `drainNode`, `promoteNode`, `demoteNode`, `scaleService`,
`rollbackService` (and routes for services, tasks, node resources, prune); runtime engine events
stream (`/docker/runtime/events/stream`); runtime `docker/networks` (list only); `docker/security/scanning`
(stream); `docker/swarm`.

**Missing:**
- **Expose** swarm services, tasks and node resources to the bff (the bff offers containers, images,
  volumes only).
- **Networks:** create, remove, connect, disconnect, inspect attachments, encrypted overlay option.
  Only listing exists. (There is also a type error in `docker-networks.repository.ts`, section 26.)
- **Events:** a fleet-wide, node-tagged, filterable, bounded-replay stream (the runtime stream is one
  engine). Needs aggregation across nodes via the mesh.
- **Image scanning:** the stream exists; store results (CVE list, severities, fixed versions), trigger
  scans on pull, expose last result per image and an "ignore" list.
- **Service update status** (updating, paused, rollback) and force-update, remove with guards.
- **Image detail** route needs a stable image identifier in the images list.

## 16. Certificates and TLS

**Exists:** fleet reachability contract has a **certificate inventory** (NET-032) with `missing` +
`lastError`, and `/reachability/certificates/refresh`; domain gate, public-IP and ingress routes.

**Missing:**
- **Expose** the inventory per project and per node in the bff.
- **Upload custom certificate** (PEM and key, validation, storage encrypted per 3.5) and switch back
  to automatic.
- **ACME configuration:** account email, CA directory (production or staging), default challenge,
  rate-limit awareness.
- **Auto-renew control** per domain and renewal attempt history; **expiry alerting** (needs 3.4).
- **TLS policy:** minimum version, HSTS (max-age, preload), HTTP-to-HTTPS redirect as stored
  settings applied to Traefik dynamic config.
- **Wildcard certificates** (DNS-01 via the Cloudflare provider already integrated).
- **Reachability checklist** as one procedure returning ordered check results (DNS resolves, points to
  this node, 443 open, certificate valid, redirect works).

## 17. Jobs and the release queue

**Exists:** runtime deployment `queue.ts` (enqueue, claim, heartbeat, complete, fail, get, list,
dead letter list/get/replay) and `retry-policy.ts` (list, resolve).

**Missing:**
- **Expose** queue, dead letter and retry policies to the bff.
- **Concurrency limits:** global and per project, enforced by the queue (gap catalogue D-5); a
  settings entity and a way to edit it.
- **Retry policy editing** (only list and resolve exist).
- **Build: scheduled and background jobs for services.** No trace of cron for services; cron exists
  only inside the database backup service. Needs the scheduler (3.4), a job entity (command, cron,
  timezone, timeout, retries, concurrency policy), run history with exit code and logs, "run now",
  and execution as a one-off container.
- **Background worker services** (a service kind with queue depth) is a modelling decision.

## 18. Alerts, health checks, status page

**Nothing found** in code for alert rules, health-check jobs, uptime history or a status page.
The gap catalogue records `health_check_jobs` unused and alert columns (`alertOnFailure`,
`alertWebhookUrl`, `alertEmail`) inert.

**Build:**
- **Alert rules:** entity (metric, operator, threshold, duration, scope, severity, channels,
  re-notify, auto-resolve), an **evaluator** running on the scheduler against metrics (3.1) and
  platform events (release failed, node offline, certificate expiring), alert state machine
  (firing, acknowledged, resolved), **silences**, history, "send test". Notification channels
  already exist and can be the destination.
- **Health checks:** per-service check definition (HTTP, TCP, command; path, expected status,
  interval, timeout, retries, grace), a **prober** (ideally multiple nodes), **result storage**
  with retention, uptime computation (24 h, 7 d, 30 d, 90 d) and incident creation when failing.
  Swarm's own container healthcheck can feed state but does not give history or external probes.
- **Status page:** public, unauthenticated read endpoint and page, configuration (slug, title,
  services shown, groups, uptime history), custom domain with certificate, incident announcements
  with updates, and subscriber notifications.
- **Incidents:** the inbox already has an incident ledger (ack, note, close, verify); link alerts and
  health failures into it.

## 19. Registries

**Exists:** fleet registries controller (list, create, update, delete, check).

**Missing:**
- **Expose** to the bff.
- **Credential test result** shape (reachable, unauthorized, not checked) and last-used tracking.
- **Image count per registry** (the dashboard infers it from local image names).
- **Pull-secret distribution:** credentials must reach every node that pulls (Swarm
  `--with-registry-auth` or per-node login) and be rotated safely.

## 20. Usage and reports

**Exists:** identity analytics `usage` (resources, activity, summary, api, deployments, storage,
streams) and `reporting` (generate, list, get, delete, download, content, configurations
create/list/update/delete).

**Missing:**
- **Expose** to the bff; the dashboard uses sample data today.
- **Per-project attribution:** usage routes are platform-level; the by-project table needs
  `projectId` grouping (depends on 3.1 tagging).
- **Report generation worker** and file storage; **scheduled delivery** by email (needs the
  scheduler 3.4 and an email channel).
- **Report kinds** the screen offers (usage, releases, access audit) must exist as generators.
- **Cost model** if cost is ever shown (rates per CPU hour and GiB).

## 21. Access: audit, API keys, review, sessions

**Exists:** user, role, invitation, audit (list, export), API key (create, list, delete; schema has
`expiresAt` and `lastUsedAt`), step-up, approvals, push.

**Missing:**
- **Audit:**
  - Resolve actors: return `actor: { id, name, email }` with each entry (the UI shows raw ids).
  - Filters: actor, action group, resource type, date range, outcome (today: exact `targetId`).
  - Event detail with IP, user agent and before/after.
  - Server-side export for the filtered set.
- **API keys:** **scopes** (no trace in the schema), per-key usage statistics, **rotate**, expiry
  presets enforced server side, "created by", and an expiring-soon query.
- **Access review:** per-user `lastActiveAt`, `mfaEnabled`, inactivity, plus a record of review
  decisions (keep, remove) and an apply step.
- **Sessions and login history:** list and revoke per user exist partly (user sessions routes); add
  login history with outcome and IP.
- **Project people:** pending invitations per project, **access requests** queue (request, approve,
  decline), effective permissions explanation from the role definition.

## 22. Notifications centre and preferences

**Exists:** push subscriptions and channels, deliveries log, inbox items, snooze, dismiss, seen.

**Missing (Build):**
- **Server-side read state** for notifications (per user) so unread survives devices; the dashboard
  keeps it in the browser.
- **Per-user notification preferences:** categories (releases, incidents, approvals, node changes,
  security) by channel (in-app, push, email). Email delivery does not exist as a channel.
- **User preferences** (landing page, density, time display, theme) stored per account instead of in
  local storage.

## 23. Git integration, deployment rules, webhooks

**Exists:** `svc-project` deployment rules CRUD; `svc-fleet` GitHub apps, webhooks controller,
deployment rules per project, repos, branches, detect; GitLab apps.

**Missing:**
- **Expose** rules, connected repositories and webhook status to the bff.
- **Rule evaluation order** ("first match wins") and **path filters / skip patterns**: confirm the
  rule schema; add fields if absent.
- **Webhook delivery log** with status and redelivery; secret rotation.
- **Branch and path matching** done server side with the same glob semantics the UI tester uses.
- **Provider parity:** GitLab and generic Git (non-GitHub) triggers and PR comments.

## 24. Board and release extras

**Dashboard expects:** release pipeline with stage durations (queued, cloning, building, pushing
image, deploying, health check, live), "promote to…", "compare with previous release" (commit, image,
environment changes), release activity history, fleet resource history.

**Exists:** release status, timestamps, logs, rollback targets, insights (success rate series).

**Missing:**
- **Stage timing:** the runtime state machine has phases and lifecycle events (`state-machine.ts`,
  `lifecycle-events.ts`); store start/end per phase and return them on the release detail.
- **Release promotion** (re-deploy the same image to another environment without a rebuild):
  `releases.promote({ releaseId, environmentId })`. Related to environment promotion (section 8).
- **Release diff:** previous image tag/digest, commit range, environment variable changes between
  two releases (needs config snapshots per release; `plan-snapshot.ts` may already hold a compiled
  plan to diff).
- **Insights history** with failures per day (not derived from a rate), and resource history (3.1).

## 25. Cross-project lists and project activity

- **Services list:** one procedure `services.list({ projectId?, kind?, status?, q, sort, cursor })`
  returning service, project, status, latest release, last deploy and URL, so the UI stops fanning
  out over every project.
- **Project activity feed:** one procedure merging releases, audit, config changes, scale events,
  domain and member changes server side with actor names and cursor paging. Today releases are
  filtered client-side (the list has no project filter) and audit only matches exact target ids.
- **Releases list:** add `projectId` and `serviceId` filters.

## 26. Defects found along the way (Fix)

These are independent of the features but block or distort them.

| Defect | Where | Effect |
|---|---|---|
| "Serve the public lane" fails with `ClusterSettingsUnavailable` | fleet `cluster-settings.ts` ↔ node agent `roster.setting` | The Cloudflare tunnel setting is not written. The door client now reports why (timeout or refusal); needs a rebuild and a retry to learn the cause. The node agent shows "interface down", no bootstrap peers, and repeated empty WireGuard passes. |
| `Preview TTL cleanup failed: Cannot destructure property 'db'` | fleet `PreviewTtlCleanup` | Previews never expire. |
| `Deployment retention skipped: no deployment repository is wired on this host` | runtime `DeploymentRetention` | No retention of deployment history. |
| `access never decided` warnings | runtime procedures marked `accessDeferred` | Authorization gaps are silent under `AUTHZ_MODE=shadow`. |
| `EnrollmentController.describe/enroll` undeclared access | fleet | Fails the access audit. |
| Orchestrator procedures all undeclared (20) | orchestrator | Same. |
| `Subnet`/`Gateway` type error | runtime `docker-networks.repository.ts` | Blocks type-check of the runtime; network create work will touch it. |
| Working tree deletes `apps/api/shared/src/core/modules/secrets/*` and the fleet `secrets` module | shared, fleet | Secrets handling (3.5) must be restored or replaced before secret features. |
| Pre-existing failing specs | identity (authz-declarations, analytics ×2), bff authz-declarations ×2, svc-project ×7, svc-fleet ×5, svc-runtime ×2 | Red baseline hides regressions. |
| Mesh agent: `WireGuard pass failed` every 5 s, no peers | node agent | Mesh features and the cluster-settings write above. |

## 27. Suggested order

1. **Unblock:** section 26 (tunnel setting, preview TTL cleanup, retention, access declarations).
2. **Expose what already exists** (cheapest, biggest visible gain): registries, usage and reports,
   templates, databases, container detail, fleet cluster services/tasks, deployment queue, config
   history and manifest, deployment rules, service dependencies, variable groups. No new domain
   logic, one bff module each.
3. **Foundations:** metrics store and collector (3.1), then log aggregation (3.2), scheduler (3.4).
4. **Then the Build items that sit on them:** health checks and uptime, alert rules and evaluator,
   service metrics and monitoring, scheduled jobs, autoscaler, status page.
5. **Domain gaps:** environment promotion and dynamic variables, preview rules and PR automation,
   certificate management, build settings, notification preferences, access review and API key scopes.

## 28. What the dashboard does today for each gap

Every screen above runs with its backend part mocked (labelled "Preview"), and every mutation on a
mocked part lasts until the page is reloaded. Replacing a mock means changing one hook body under
`apps/dashboard/src/domains/<domain>/hooks.ts`; the screen does not change. Mocked data is seeded
and deterministic.

## 29. The infrastructure graph, as a first-class API (Build)

The dashboard now configures the graph from the inspector: rename, set state, add a child, remove a
node. Those writes live in `apps/dashboard/src/domains/infra/edits-store.ts` for the tab only. The
read is also assembled in the client (`domains/infra/hooks.ts`) from projects, details, previews,
releases, providers and fleet containers. Both should move behind one contract.

Proposed `@deployer/bff-contracts` surface (names illustrative, follow the module's conventions):

| Procedure | Purpose |
|---|---|
| `graph.snapshot` | the whole graph (nodes, edges, events) with `notChecked` sources; replaces the client assembly |
| `graph.node.get` | one node with its meta, findings and recent events |
| `graph.node.create` | create a group, or a service in a group (path-addressed); tools, domains, routers and providers are settings of a group or service, not tree nodes |
| `graph.node.update` | label, summary, status, placement, replicas, metadata |
| `graph.node.remove` | remove a node; requires a dry-run that returns `blastRadius` and dependents |
| `graph.node.move` | re-parent a service or group; returns the diff of effective settings (domain, boundary, approvals, environments) before applying |
| `settings.get` / `settings.set` | a section of a group or service; `settings.resolve` returns the effective value with its provenance for a node and environment; writes refuse to loosen an enforced value |
| `environments.declare` | declare or add an environment on a group; services opt in |
| `graph.edge.create` | binding, route or tool attachment with the same shape the model uses |
| `graph.edge.remove` | remove a binding/route/attachment; refuses while a production dependent needs it |
| `graph.findings` | server-computed findings (the rules in `domains/infra/findings.ts` are the spec) |

The client's `blastRadius`, `dependencies`, `crossings` and `eventsUnder` are pure and can be moved
server-side unchanged.

Preview writes that the graph currently derives and must eventually read: `previews.policy.get/set`,
`previews.simulate`, `previews.list`, `previews.repoint`, `previews.unpin`, `previews.reevaluate`,
`previews.repointWhere` (with `dryRun`), `previews.moveBaseline`, `previews.extend`,
`previews.destroy`.

Until then, the graph inspector labels every write "Preview" and never claims that a real project
was deleted: real nodes are removed from the view, and their own pages own the real delete.

## 30. Network: provider detail the dashboard cannot show yet (Extend)

The Network section is organised around providers (`/network/providers/:providerId`), and a
Cloudflare account has a Tunnels tab (`/network/providers/:providerId/tunnels`). That tab shows
everything `network.tunnels` and `network.overview` return: per tunnel the name, state, the number
of live connections, the creation date and whether it carries the public edge; for the tunnel that
carries the edge, the public lane's hostname, its DNS records and the routes the tree generates
under that hostname. A tunnel detail view needs three more facts, which no contract returns. The
tunnels tab says so in a "Not available yet" block and shows nothing in their place: nothing is
mocked.

`NetworkTunnel` today is `{ id, name, status, connections, createdAt, usedByStack }`. `connections`
is a count; the connectors behind it are not exposed.

### 30.1 Connector instances: Expose

**Screen needs:** for each tunnel, the list of connectors that hold a connection: origin IP, data
centre (colo), connector version, when it connected (uptime), and whether a connection is being
replaced.

**Cloudflare API:** `GET /accounts/{account_id}/cfd_tunnel/{tunnel_id}/connections` (also
`GET /accounts/{account_id}/cfd_tunnel/{tunnel_id}/connectors`). Each connector carries `id`,
`version`, `arch`, `run_at` and `conns[]` with `colo_name`, `origin_ip`, `opened_at`,
`is_pending_reconnect`, `uuid`. The list call the dashboard already relies on only yields the
aggregated `status` and a count.

### 30.2 Public hostnames and services a tunnel routes: Expose

**Screen needs:** the ingress rules of each tunnel: hostname (and optional path), the origin
service it forwards to (for example `http://traefik:80`), and the catch-all rule. Today the
dashboard can only infer "the public lane's wildcard" for the one tunnel that carries the edge.

**Cloudflare API:** `GET /accounts/{account_id}/cfd_tunnel/{tunnel_id}/configurations`
(`result.config.ingress[]` with `hostname`, `path`, `service`, `originRequest`). Only tunnels
managed remotely have a configuration; a locally configured tunnel answers with none, and the
screen must say "configured on the connector" rather than "no routes".

### 30.3 Tunnel traffic: Build

**Screen needs:** requests or bytes per tunnel over a range, to tell a tunnel with connections from
one that carries traffic.

**Cloudflare API:** the Zero Trust tunnel metrics are exposed by `cloudflared` on its local
metrics endpoint, and by the GraphQL Analytics API for the account; neither is wired into the
platform. This depends on the time-series store in section 3.1, so it is a Build item, after 30.1
and 30.2.

### 30.4 Proposed contract

Add to `packages/contracts/bff/modules/network.ts` (names follow the module; every procedure needs
an access declaration, see section 1):

```ts
export const networkTunnelDetailSchema = z.object({
    tunnelId: z.string(),
    connectors: z.array(z.object({
        id: z.string(),
        version: z.string().nullable(),
        originIp: z.string().nullable(),
        dataCentre: z.string().nullable(),
        connectedAt: z.string().nullable(),
        pendingReconnect: z.boolean(),
    })),
    ingress: z.array(z.object({
        hostname: z.string().nullable(),   // null = the catch-all rule
        path: z.string().nullable(),
        service: z.string(),
    })),
    /** `remote` configured in Cloudflare; `local` configured on the connector, so `ingress` is empty by design. */
    configSource: z.enum(['remote', 'local', 'unknown']),
    /** Parts that could not be read: their arrays are empty, not zero. */
    notChecked: z.array(z.enum(['connectors', 'ingress'])),
    generatedAt: z.string(),
})
// network.tunnelDetail({ providerId, tunnelId }) -> networkTunnelDetailSchema
```

`network.tunnelMetrics({ providerId, tunnelId, range })` returns aligned series once 3.1 exists.

### 30.5 Where it is implemented

- Cloudflare calls: `apps/api/tier/fleet/src/modules/providers/dns/cloudflare/services/cloudflare-tunnel.service.ts`
  (add `listConnectors` and `getConfiguration` next to the list/create/delete it already has; never
  return the run token).
- The read: the BFF network read service composes them into `network.tunnelDetail`, with
  `notChecked` per part, as the other network reads do.
- Dashboard: the "Not available yet" block in
  `apps/dashboard/src/domains/network/tunnels/not-available.tsx` is replaced by a detail view; the
  tunnels cards (`tunnel-card.tsx`) and the hook (`tunnels/use-tunnels.ts`) are where it plugs in.

### 30.6 Related: deleting the tunnel that carries the public edge

The dashboard lets an operator delete the tunnel that carries the public edge, after listing the
DNS records and routes that stop answering and typing the tunnel's name; the old screen disabled
it. Confirm the fleet service accepts that delete (or answers with a clear reason), and that the
lane then reports `unverified` or `notConfigured`, so the overview does not keep saying
"serving".
