# G04 integration — compute, jobs, schedules & events

Bundle **G04** of the G-wave roadmap (`docs/feature-wave/G00-roadmap.md`): supervised child workloads + hardened spec +
quotas + orphan GC; child logs SSE + port lease allocator + gated exec into self; one-off tasks in own image + durable
app jobs enqueue/await/cancel; app schedule CRUD/pause/resume/run-now/history; app event publish + lifecycle/child/job/
schedule subscription SSE.

Worktree: `/Users/mathis/.local/share/opencode/worktree/gwave`, branch `gwave`, HEAD `c34e7c23c` (includes F01–F10 and
concurrent G01–G03/G05–G10 edits; G05-owned files left untouched). Nothing committed or pushed. G04 owns the shared
runtime-app/protocol/SDK foundation for its new procedures; only G04-owned files were edited. Primary applies the shared
barrel/ownership snippets below and regenerates the BFF OpenAPI snapshot.

## Status

- **Done** for the five G04 runtime-app features: contracts/registry/protocol artifacts/fake-agent/vectors/SDK,
  schema migrations 0283–0287, runtime-tier domain modules (26 domain routes), node-agent runtime door (26 procedures,
  gateway methods, idempotency, SSE relays), tests, and scoped checks.
- **Primary follow-ups**: schema global/service barrel exports + table ownership entries (§1); regenerate BFF OpenAPI
  snapshot (§3); G05 integration of its separate runtime-app files per `G05-integration.md` (§9). No new dependencies.

## Slots and tables claimed

All migrations are idempotent (`CREATE TABLE IF NOT EXISTS`, `CREATE [UNIQUE] INDEX IF NOT EXISTS`); no journal file.

- **0283** `packages/schema/migrations/global/20261216004400_0283_runtime_app_processes/migration.sql`
    - `runtime_app_processes` (`packages/schema/src/global/runtime/runtime-app-processes.ts`): tenant/workload/node context,
      `name`, digest-pinned `image`/`image_digest`, `command`/`spec`/`ownership_labels`/`log_config` jsonb, status
      `starting|running|stopped|failed`, `container_id`, `exit_code`, `restart_count`, `pids_limit`, `memory_bytes`,
      `nano_cpus`, `disk_bytes`, `last_error`, `stopped_at`, `expires_at`; positive-limit/name/status checks; unique
      workload+name and scope/status/expiry/container indexes.
    - `runtime_app_process_policies`: per-workload `max_children`, `create_rate_limit_per_minute`, `kill_switch`,
      `exec_enabled`, `exec_requires_approval`, `task_command_allowlist` jsonb, `max_cpu_nano`, `max_memory_bytes`;
      limit/capacity checks; unique workload index + scope index.
- **0284** `packages/schema/migrations/global/20261216004500_0284_runtime_port_leases/migration.sql`
    - `runtime_port_leases` (`runtime-app-port-leases.ts`): workload/process/node context, `port`, `protocol` `tcp|udp`,
      status `active|released|expired`, `reason`, `released_at`, `expires_at`; port/protocol/status checks; unique partial
      active index `(node_id, port, protocol) WHERE status = 'active'`; scope/status + expiry indexes.
- **0285** `packages/schema/migrations/global/20261216004600_0285_runtime_jobs/migration.sql`
    - `runtime_jobs` (`runtime-app-jobs.ts`): name, `payload` jsonb, nullable `idempotency_key`, status
      `queued|leased|completed|failed|cancelled`, `attempts`/`max_attempts`, `timeout_ms`, `ttl_seconds`, `run_at`,
      `expires_at`, lease owner/expiry/heartbeat, `result`/`error`, cancel/complete times; status/attempt/limit/name
      checks; partial unique idempotency index; scope/claim/lease/expiry indexes.
    - `runtime_job_attempts`: job/worker/attempt_number, status `leased|completed|failed|expired|stale`, lease times,
      result/error; unique `(job_id, attempt_number)` + lookup indexes.
    - `runtime_app_tasks`: own-image one-off task ledger (`image`, `image_digest`, `command`, `command_digest`, status
      `pending|running|succeeded|failed|timed_out|cancelled`, `exit_code`, bounded `output`, `output_truncated`,
      `timed_out`, timeout/ttl/output bounds, container_id, error, expiry); checks + scope/status/expiry indexes.
    - Statement trigger `runtime_jobs_change_notify` on `runtime_jobs` notifying `deployer_runtime_jobs_changes`
      (bounded server-side job await; no client polling).
- **0286** `packages/schema/migrations/global/20261216004700_0286_runtime_app_schedules/migration.sql`
    - `runtime_app_schedules` (`runtime-app-schedules.ts`): own-service schedule (`name`, `kind` `cron|interval`,
      `expression`, `timezone`, `overlap` `skip|allow|replace`, `command` jsonb, `placement` `docker|kubernetes|nomad`,
      `enabled`, `row_version`, pause provenance, `last_run_at`, `next_run_at`, `run_count`, `created_by`); kind/overlap/
      placement/rowVersion/name/expression checks; unique workload+name + due indexes.
    - `runtime_app_schedule_runs`: schedule/scope context, `trigger` `manual|schedule`, `actor_type`
      `workload|scheduler`, `actor_id`, status `enqueued|succeeded|failed|skipped`, `job_id`, `scheduled_for`,
      start/finish/error; checks + schedule/scope/job indexes. G10 operator `service_schedules`/`service_schedule_runs`
      untouched.
- **0287** `packages/schema/migrations/global/20261216004800_0287_runtime_app_events/migration.sql`
    - `runtime_app_events` (`runtime-app-events.ts`): `sequence` bigserial PK, unique `event_id`, tenant/service/
      deployment/workload/node context, namespaced `type`, category `lifecycle|child|job|schedule|custom`, source
      `publish|process|job|schedule|system`, redacted `payload` jsonb, `published_at`; checks; unique event_id + scope/
      category/org indexes.
    - Statement trigger `runtime_app_events_change_notify` notifying `deployer_runtime_app_events_changes`.
- Audit uses existing G03 `runtime_app_audit_events` table (no G03 file edits); never secret values.

Migration spec: `packages/schema/src/global/runtime/runtime-app-g04-migrations.spec.ts` asserts folders, columns, checks,
indexes (including partial active port lease), triggers/channels, Drizzle parity, no secret columns.

## Shared-file snippets (primary applies)

### 1. Schema barrels and ownership

`packages/schema/src/global/runtime/index.ts` append:

```ts
export * from './runtime-app-processes'
export * from './runtime-app-port-leases'
export * from './runtime-app-jobs'
export * from './runtime-app-schedules'
export * from './runtime-app-events'
```

`packages/schema/src/service/runtime/index.ts` append:

```ts
export { runtimeAppEvents } from '../../global/runtime/runtime-app-events'
export {
    runtimeAppTasks,
    runtimeJobAttempts,
    runtimeJobs,
} from '../../global/runtime/runtime-app-jobs'
export { runtimePortLeases } from '../../global/runtime/runtime-app-port-leases'
export {
    runtimeAppProcessPolicies,
    runtimeAppProcesses,
} from '../../global/runtime/runtime-app-processes'
export {
    runtimeAppScheduleRuns,
    runtimeAppSchedules,
} from '../../global/runtime/runtime-app-schedules'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add (runtime sole writer/reader; no
`SHARED_TABLES` entries needed):

```ts
    // G04: runtime-app processes, port leases, jobs/tasks, schedules, events.
    runtime_app_processes: 'runtime',
    runtime_app_process_policies: 'runtime',
    runtime_port_leases: 'runtime',
    runtime_jobs: 'runtime',
    runtime_job_attempts: 'runtime',
    runtime_app_tasks: 'runtime',
    runtime_app_schedules: 'runtime',
    runtime_app_schedule_runs: 'runtime',
    runtime_app_events: 'runtime',
```

Apply the global barrel and ownership together (otherwise `table-ownership.spec.ts` fails on unclaimed exported
tables); apply the service barrel in the same change (`service-barrels.spec.ts`).

### 2. Generated protocol/SDK artifacts

Already regenerated and checked in the worktree:

- `protocol/openapi.json` (61 procedures; 2 new SSE paths `processes.logs`, `events.lifecycle`).
- `protocol/schema/*.json` + `manifest.json` — 82 schema definitions (26 new G04 schemas).
- `protocol/vectors/*.json` — 49 new files (24 unary, 15 error, 5 auth, 4 sse, 1 rate-limit) → **170 total**.
- `packages/runtime-sdk/API.md` regenerated from the OpenAPI above; `scripts/generate-api-reference.ts --check`
  passes.
- `docs/protocol/runtime-v1.md` updated for features/scopes/procedures and new sections.

### 3. BFF OpenAPI snapshot

- Re-run `bun --bun scripts/generate-openapi.ts`. `runtimeAppContract` policy schemas use `runtimeFeatureSchema` /
  `runtimeScopeSchema`, whose enums gained `processes`, `jobs`, `schedules`, `events` and 9 scopes; no BFF module/barrel
  edit needed.

### 4. Workspace dependencies / lockfile / dashboard

- No `package.json` / `bun.lock` changes; all imports resolve through existing workspace deps.
- No dashboard files were edited; no literal allowlist/nav/route changes. (Dashboard UI wiring for G04 is a product
  follow-up; the SDK exposes the procedures.)

### 5. Node-agent and runtime-tier shared wiring (already edited in place)

- `apps/api/tier/node-agent/src/transport/runtime-transport.module.ts`: composes new `processes`, `jobs`, `schedules`,
  `events` contract routers, providers and router bindings in place (additive; preserves G01–G03).
- `apps/api/tier/node-agent/src/modules/runtime/controllers/runtime.controller.ts`: 26 new procedures using
  `runtimeGate`, `RuntimeIdempotencyService.run` for mutations, SSE relays with `withEventMeta` and error mapping.
- `apps/api/tier/node-agent/src/modules/runtime/services/runtime-domain-gateway.service.ts`: 26 new domain calls,
  DELETE/bodyless POST handling, `watchStream` query/after URL encoding, bounded `awaitJob` deadline.
- New node-agent services: `runtime-processes.service.ts`, `runtime-jobs.service.ts`, `runtime-schedules.service.ts`,
  `runtime-events.service.ts`.
- `apps/api/tier/runtime/src/modules/runtime-app/runtime-app.module.ts`: additively registers G04 controllers, repo/
  config/engine providers and services (G01–G03 wiring preserved). G05-owned files in the same directory
  (`access-log`, `peer`, `governance`) are not imported here; primary applies G05's module snippet after G04.

### 6. Schema/contract code note

- G04 migration/Drizzle files are imported through existing `@deployer/schema/global/runtime/runtime-app-*` deep
  exports (`./*` wildcard; no `packages/schema/package.json` edit), matching G03 precedent.
- Optional typed-error refinement (non-blocking): `runtimeJobCreateContract` / `domainAppJobCreateContract` declare only
  `runtimeErrorContracts`; service enforces 64 KiB payload and controller maps `RuntimeAppG04PayloadTooLargeError` via
  the 413 `ORPCError('PAYLOAD_TOO_LARGE')` fallback (same precedent as G02). Primary may add
  `runtimePayloadTooLargeError(e)` to those two contracts if typed client errors for 413 are desired.

## Feature summaries

### 1. Supervised child workloads + hardened spec + quotas + orphan GC (0283)

- Procedures: `processes.list` GET `/v1/processes` (`processes.read`); `processes.get` GET `/v1/processes/{processId}`;
  `processes.create` POST `/v1/processes` (`processes.write`, mutation); `processes.stop` POST
  `/v1/processes/{processId}/stop`; `processes.restart` POST `/v1/processes/{processId}/restart`.
- Domain routes `/app/v1/runtime/processes*` with workload assertion audience `runtime` + scopes; controllers declare
  `accessDelegated`; tenant/workload identity derived only from verified claims.
- Hardened spec (`buildHardenedProcessSpec`): digest-only image `repo@sha256`, default workload network
  (`deployer-svc-<serviceId>`), `CapDrop:['ALL']`, `SecurityOpt:['no-new-privileges=true']`, non-root `User: '1000:1000'`,
  `ReadonlyRootfs:true`, bounded `Tmpfs` (`/tmp` 64m noexec/nosuid/nodev), `PidsLimit`, `Memory`/`MemorySwap`, `NanoCpus`,
  bounded `json-file` `LogConfig`, `Privileged:false`, `PublishAllPorts:false`, `PortBindings:{}`, no host mounts/
  network/pid/ipc/docker socket. Persisted `disk_bytes` quota field; ownership labels server-derived
  (`deployer.managed`, `deployer.managed_reason=runtime_app_child`, `deployer.child`, `deployer.workload_id`,
  `project_id`, `service_id`, `environment`, `deployment_id`, `organization_id`). Strict create schema rejects caller
  labels/ports/mounts/network fields.
- Quotas/kill switch via persisted `runtime_app_process_policies` (defaults max 8 children, create rate 10/min,
  `max_cpu_nano`, `max_memory_bytes`, kill switch, exec policy). Typed 429 `quota_exceeded` / `rate_limit_exceeded`;
  412 `kill_switch_enabled` with details dependency + manual path.
- §6 hardening gates are **explicit typed refusals, never claimed sign-off**: create refuses 412
  `cosign_enforce_unavailable` (dependency `cosign-enforce`, manual path `Operator → Images → policy`), 412
  `egress_default_deny_unavailable` (dependency `egress-default-deny`, manual path `Operator → Network → egress policy`),
  412 `image_policy_unavailable` (dependency `image-registry-policy`). Runtime env flags
  `RUNTIME_APP_COSIGN_ENFORCE_AVAILABLE=true`, `RUNTIME_APP_EGRESS_DEFAULT_DENY_AVAILABLE=true`,
  `RUNTIME_APP_IMAGE_POLICY_AVAILABLE=false`, `RUNTIME_APP_APPROVAL_WORKFLOW_AVAILABLE=true`,
  `RUNTIME_APP_WORKLOAD_NETWORK_PREFIX`, `RUNTIME_APP_EVENT_RETENTION_HOURS` override via `RuntimeAppG04Config`; defaults
  refuse creation until dependencies are actually wired.
- Orphan GC (`selectOrphanProcessContainers` + `reconcileOrphans`): matches only containers labelled
  `deployer.child=true`/`deployer.managed_reason=runtime_app_child` with missing DB ownership row or expired TTL, keyed by
  `deployment_id` plus ownership labels; non-child/foreign-labelled containers are never touched. TTL expiry transitions
  processes to `stopped` with `last_error: 'ttl_expired'` and removes their container.
- Engine seam `ProcessEnginePort` (live implementation wraps shared `DockerEngine`); foreign ownership labels on name
  conflict → 403 `ownership_mismatch` without adopting/killing; name conflict → 409 `process_name_conflict`; engine
  failures → 503 `engine_unavailable`; cross-workload/unknown process → 404 `process_not_found`. Audit
  `processes.create|get|list|stop|restart` in `runtime_app_audit_events` (no secrets).
- SDK: `processes.list/get/create/stop/restart/logs/exec/tasks.run/tasks.get`.

### 2. Child logs SSE + port lease allocator + gated exec into self (0283/0284)

- Procedure `processes.logs` GET `/v1/processes/{processId}/logs` (SSE, scope `processes.read`, feature `processes`);
  query `after`/`tail`/`limit`, cursor `prc_<base64url([at,id])>` (encode/decode rules) with `last-event-id`/`after`
  resume; owner check on own process; lines redacted (`redactLogText`/`redactSecrets`), bounded live stream (pull-based
  async generator; cancellation closes engine iterator); malformed cursor 400 `invalid_cursor`; cross-workload 404.
- Port leases (internal service/repository; no public procedure): allocate `runtime_port_leases` enforcing unique active
  `(node_id, port, protocol)` plus node conflict check (`ProcessEnginePort.findPortConflicts`) -> 409
  `port_lease_conflict`/`node_port_conflict`; release sets `released` + `released_at`; GC expires active past
  `expires_at`; invalid input 400 `invalid_port|invalid_protocol|invalid_node`; foreign release 404; engine 503. Child
  create spec never sets host ports (`PortBindings:{}`, `PublishAllPorts:false`).
- Procedure `processes.exec` POST `/v1/processes/exec` (scope `processes.exec`, mutation): own process only (404
  foreign), policy `execEnabled=false` → 412 `exec_disabled`, `execRequiresApproval=true` → 412
  `exec_approval_required` naming dependency `approval-workflow` + manual path (no approval store wired), not-running →
  412 `process_not_running`, non-root exec user, bounded timeout and `maxOutputBytes` truncation (`outputTruncated`,
  `timedOut`), output redacted, audit stores command digest `sha256(canonicalJson(command))` + exit/outputBytes/duration
  only (never args/output secret). Engine failure 503 `engine_unavailable`.
- Typed outcomes: 400 invalid input/cursor, 403 ownership mismatch, 404 not found/foreign, 412 exec/approval/TTL
  preconditions, 413 payload-output bounds (truncated instead of reject for exec output), 429 quotas/rate, 503 engine.

### 3. One-off task in own image + durable app job enqueue/await/cancel (0285)

- Procedure `processes.tasks.run` POST `/v1/processes/tasks` (`processes.write`, mutation): own deployed digest image
  resolved from deployment/manifest (no caller image field; missing image → 412 `image_unavailable`), command allowlist
  from `runtime_app_process_policies.task_command_allowlist` or default safe allowlist (denied → 412 `command_not_allowed`),
  TTL/timeout/output cap bounds, persists `runtime_app_tasks`, runs via `ProcessEnginePort.runTask`, exit status mapping
  (`succeeded|failed|timed_out`), output truncated + redacted, `command_digest` persisted, TTL expiry → failed
  `ttl_expired`; audit `processes.task.run`. `processes.tasks.get` GET `/v1/processes/tasks/{taskId}`
  (`processes.read`) own row (cross-workload 404).
- Jobs procedures: `jobs.list` GET `/v1/jobs` (`jobs.read`), `jobs.get` GET `/v1/jobs/{jobId}`, `jobs.create` POST
  `/v1/jobs` (`jobs.write`, mutation), `jobs.await` POST `/v1/jobs/{jobId}/await` (`jobs.read`), `jobs.cancel` DELETE
  `/v1/jobs/{jobId}` (`jobs.write`, mutation). Server-side `Idempotency-Key` replay/conflict from G01 plus service-level
  idempotency key lookup (409 `idempotency_conflict`), payload ≤ 64 KiB (413 `payload_too_large`), TTL/timeout/max
  attempts validation, status filter/limit/cursor listing, own-service isolation.
- Worker claim protocol service methods (tested; no client polling): `claimJob` uses `FOR UPDATE SKIP LOCKED`-style
  atomic claim + `runtime_job_attempts` row, heartbeat extends lease only for current owner, `recoverExpiredLeases`
  requeues until `max_attempts` else fails (`lease_expired`), `completeJob`/`failJob` reject stale worker with 409
  `stale_worker_result`/`lease_lost`, retry backoff via `run_at`, TTL expiry fails `ttl_expired`; terminal transitions
  emit internal events and audit. `jobs.cancel` terminal conflict 409 (`job_already_completed|job_already_failed`).
- Bounded `jobs.await`: repository LISTEN on `deployer_runtime_jobs_changes` (migration 0285 trigger) + initial/terminal
  row check + timeout/abort race → returns terminal job or 412 `job_await_timeout`; listener cleaned on timeout/abort; no
  client polling. Store failures → 503; audit `jobs.create|list|get|await|cancel`.
- SDK: `processes.tasks.run/get`, `jobs.list/get/create/await/cancel`.

### 4. App schedule CRUD + pause/resume/run-now + run history (0286)

- Procedures (scope `schedules.manage` for mutations, `schedules.read` for reads): `schedules.list` GET `/v1/schedules`,
  `schedules.get` GET `/v1/schedules/{scheduleId}`, `schedules.create` POST `/v1/schedules`,
  `schedules.update` POST `/v1/schedules/{scheduleId}/update`, `schedules.delete` DELETE `/v1/schedules/{scheduleId}`,
  `schedules.pause` POST `/v1/schedules/{scheduleId}/pause`, `schedules.resume` POST
  `/v1/schedules/{scheduleId}/resume`, `schedules.runNow` POST `/v1/schedules/{scheduleId}/run-now`, `schedules.runs` GET
  `/v1/schedules/{scheduleId}/runs`, `schedules.getRun` GET `/v1/schedules/{scheduleId}/runs/{runId}`.
- Own app tables `runtime_app_schedules` + `runtime_app_schedule_runs`; G10 operator schedule tables/services untouched.
  Validation reuses pure `@deployer/capabilities` `parseCron`/`parseInterval`/`nextRunAt`/`decideOverlap`/
  `planScheduleTick` (invalid expression 400 `invalid_schedule_expression`, bad timezone 400 `invalid_timezone`, duplicate
  name 409 `name_conflict`). Optimistic `rowVersion` mismatch → 409 `row_version_conflict`; increment on update/pause/
  resume; disabled schedules pause with provenance.
- `run-now` and due-schedule executor enqueue real `runtime_jobs` rows using the workload's own digest image/command, and
  insert run rows with provenance `trigger: manual|schedule`, `actorType: workload|scheduler`, `actorId`,
  `scheduledFor`, `jobId`, `status`. Unsupported placement (`kubernetes`/`nomad`) refuses typed 412
  `placement_unsupported` naming dependency `kubernetes schedule executor` / `nomad schedule executor` (mirrors G10
  refusal) with no fake run. Overlap decision uses `planScheduleTick`/`decideOverlap`. Audit
  `schedules.create|update|delete|pause|resume|run_now|list|get|runs`; tenant isolation on every route.
- SDK: `schedules.list/get/create/update/delete/pause/resume/runNow/runs/getRun`.

### 5. App event publish + lifecycle/child/job/schedule subscription SSE (0287)

- Procedures: `events.publish` POST `/v1/events` (scope `events.publish`, mutation), `events.lifecycle` GET
  `/v1/events/lifecycle` (SSE, scope `events.read`).
- Publish: namespaced type validation (`app.<segment>...`), category only `lifecycle|custom`, strict schema (no tenant/
  service/deployment caller fields; claims-derived only), payload bounded 16 KiB → 413 `payload_too_large`, secret-like
  keys dropped/redacted before persistence, unique `event_id` dedupe (same body → `replayed:false` then 200
  `replayed:true`; same id different body → 409 `event_conflict`), refused publish writes no row/event; audit
  `events.publish`.
- Lifecycle SSE: own org/service/deployment events only, cursor `evt_<base64url([publishedAt, sequence])>` with
  `after`/`last-event-id`; malformed cursor 400 `invalid_cursor`; cursor older than retention window (default 7 days,
  configurable) → 412 `cursor_expired`; `tail` and `category` filters; replay persisted rows then live via LISTEN on
  `deployer_runtime_app_events_changes` (migration 0287 trigger), no polling; slow consumer pull-based; cleanup cancels
  listener. Internal events emitted on process create/stop/restart/exec, job enqueue/complete/fail/cancel/retry, schedule
  run enqueue; payload redacted. Audit `events.lifecycle`.
- SDK: `events.publish/lifecycle`.

## New procedures / features / scopes / vectors

- **Features added (4):** `processes`, `jobs`, `schedules`, `events` → `RUNTIME_SERVED_FEATURES` 15 (order: identity,
  discovery, config, flags, logs, metrics, usage, health, storage, database, secrets, processes, jobs, schedules,
  events).
- **Scopes added (9):** `processes.read`, `processes.write`, `processes.exec`, `jobs.read`, `jobs.write`,
  `schedules.read`, `schedules.manage`, `events.read`, `events.publish` → catalogue 27.
- **Runtime procedures added (26 → 61 total):** processes.list/get/create/stop/restart/logs/exec/tasks.run/tasks.get;
  jobs.list/get/create/await/cancel; schedules.list/get/create/update/delete/pause/resume/runNow/runs/getRun;
  events.publish/lifecycle. Method union stays `GET|POST|DELETE`; `stream:true` on `processes.logs` + `events.lifecycle`;
  `mutation:true` on all mutating create/stop/restart/exec/task/cancel/schedule-mutations/publish.
- **Domain app routes added (26):** `/app/v1/runtime/{processes, processes/{processId}, processes/{processId}/stop,
processes/{processId}/restart, processes/{processId}/logs, processes/exec, processes/tasks, processes/tasks/{taskId},
jobs, jobs/{jobId}, jobs/{jobId}/await, schedules, schedules/{scheduleId}, schedules/{scheduleId}/update,
schedules/{scheduleId}/pause, schedules/{scheduleId}/resume, schedules/{scheduleId}/run-now, schedules/{scheduleId}/runs,
schedules/{scheduleId}/runs/{runId}, events, events/lifecycle}` with GET/POST/DELETE.
- **Protocol vectors:** 49 new → **170 total**; conformance 170/170 pass; drift in sync.
- **JSON schemas:** 26 new definitions → **82 schemas** + manifest (84 generated files with OpenAPI).
- **SDK:** new `processes`, `jobs`, `schedules`, `events` namespaces + `client.g04.spec.ts`; API.md regenerated.

## Typed refusals / external dependencies

- **Processes:** 400 `invalid_argument`/`invalid_cursor`; 403 `ownership_mismatch`; 404 `process_not_found`; 409
  `process_name_conflict`; 412 `kill_switch_enabled`, `cosign_enforce_unavailable` (dependency `cosign-enforce`),
  `egress_default_deny_unavailable` (dependency `egress-default-deny`), `image_policy_unavailable` (dependency
  `image-registry-policy`), `exec_disabled`, `exec_approval_required` (dependency `approval-workflow`),
  `process_not_running`; 429 `quota_exceeded`/`rate_limit_exceeded`; 503 `engine_unavailable`.
- **Tasks/exec:** 412 `exec_approval_required`, `exec_disabled`, `process_not_running`, `command_not_allowed`,
  `image_unavailable`, TTL-expired task `failed`/`ttl_expired`; bounded output truncation; engine 503.
- **Port leases (internal):** 400 `invalid_port|invalid_protocol|invalid_node`; 404 `port_lease_not_found`; 409
  `port_lease_conflict|node_port_conflict`; 503 engine.
- **Jobs:** 400 invalid input/cursor; 404 `job_not_found`; 409 `idempotency_conflict`,
  `job_already_completed|job_already_failed`, `lease_lost`, `stale_worker_result`; 412 `job_await_timeout`; 413
  `payload_too_large` (ORPCError fallback; optional declared error refinement above); 429 quota; 503 store/domain
  unavailable.
- **Schedules:** 400 `invalid_schedule_expression`, `invalid_timezone`, `invalid_cursor`; 404 `schedule_not_found`,
  `schedule_run_not_found`; 409 `name_conflict`, `row_version_conflict`; 412 `placement_unsupported` (dependency
  `kubernetes schedule executor` / `nomad schedule executor`), `image_unavailable`.
- **Events:** 400 `invalid_cursor`/invalid type; 409 `event_conflict`; 412 `cursor_expired`; 413 `payload_too_large`;
  429 quota; 503 store/domain unavailable.
- **External deps absent:** cosign enforcement and default-deny egress lanes are not wired in this runtime — creation
  refuses typed 412 unless runtime env flags are explicitly enabled (never claims §6 sign-off). Approval workflow not
  wired → typed 412 `exec_approval_required`. K8s/Nomad schedule executors not wired → typed 412. Live `DockerEngine`
  exec uses shared `exec.capture` (no timeout/user capture params in shared Docker API; timeout applied at Effect layer,
  output bounded/truncated, non-root user recorded in hardened spec) and live logs port uses bounded `logs.read`
  snapshot; tests use injected `ProcessEnginePort` fakes. No live Postgres migrations applied (static + Drizzle/rule/
  service fake-repo tests only); LISTEN/NOTIFY exercised via fake repository notify hooks.
- **Postgres triggers:** `deployer_runtime_jobs_changes` and `deployer_runtime_app_events_changes` are created by
  migrations 0285/0287 (not exercised against live Postgres).

## Validation run (scoped; no tsc/builds/installs/lint)

All commands from worktree with `PATH="$HOME/.bun/bin:$PATH"`:

- `cd packages/contracts/runtime-app && bun --bun vitest run` — 11 files, 103 tests passed.
  `bun check --no-script` — only pre-existing G05 `access-log`/`peer` spec TS errors; G04 files clean.
- `cd packages/contracts/runtime-protocol && bun --bun vitest run` — 5 files, 34 tests passed.
  `bun --bun packages/contracts/runtime-protocol/scripts/check-drift.ts` — in sync.
  `bun --bun packages/contracts/runtime-protocol/scripts/conformance.ts --fake-agent --json` — 170/170 pass, 0 fail.
  `bun check --no-script` — no type errors in 49 files.
- `cd packages/runtime-sdk && bun --bun vitest run` — 12 files, 129 tests passed.
  `bun --bun scripts/generate-api-reference.ts --check` — exit 0.
  `bun check --no-script` — 0 errors.
- `cd packages/schema && bun --bun vitest run src/global/runtime/runtime-app-g04-migrations.spec.ts
src/global-migrations.spec.ts src/ownership/table-ownership.spec.ts` — 3 files, 35 tests passed (pre-barrel; primary
  applies snippets together).
- `cd apps/api/tier/runtime && bun --bun vitest run src/modules/runtime-app` — 23 files, 220 tests passed (all G01–G03
  plus new G04 service/controller/rules/port-lease/SSE/audit specs). `src/contract-surface.spec.ts` fails only on
  pre-existing G05 extra routes (`GET /app/v1/runtime/access-log`, `POST /app/v1/runtime/peer/assertion`,
  `POST /app/v1/runtime/peer/verify`), not G04.
- `cd apps/api/tier/node-agent && bun --bun vitest run src/modules/runtime/services/runtime-g04.services.spec.ts
src/modules/runtime/controllers/runtime-g04.controller.spec.ts src/modules/runtime/services/runtime.service.spec.ts
src/modules/runtime/services/runtime-policy.service.spec.ts src/modules/runtime/controllers/runtime.controller.spec.ts
src/modules/runtime/services/runtime-domain-gateway.service.spec.ts src/transport/runtime-foundation.spec.ts
src/transport/runtime-transport.spec.ts --hookTimeout=60000` — 8 files, 104 tests passed (includes OpenAPI deep
  equality against regenerated `protocol/openapi.json`).
- Repository gates: `check-global-modules` OK; `check-module-claims` OK; `check-di-graph` PASS; `check-package-subpath-
imports` OK; `check-service-surface-parity` OK; `check-contract-errors` OK (all 2120 contract procedures).
  `check-access-requirements` / `check-contract-implementations` fail only on pre-existing concurrent G05/unrelated
  items (`runtime-app-governance.controller.ts` missing access middleware; duplicate `auditExportContract` import
  collision in runtime contracts), not G04 controllers/procedures.
- Prettier run only on G04-touched files.

## Blockers / primary follow-ups

1. Primary applies §1 schema global/service barrel + ownership snippets together; then `table-ownership.spec.ts` and
   `service-barrels.spec.ts` cover the 9 new G04 tables.
2. Primary regenerates BFF OpenAPI snapshot (`bun --bun scripts/generate-openapi.ts`); no BFF module edit.
3. G05 integration: G05 owns separate files under `apps/api/tier/runtime/src/modules/runtime-app/` (`access-log`,
   `peer`, `governance`), runtime/BFF contracts, node-agent peer files and its own SDK release snippets. G04 did not
   edit them; primary applies G05 snippets per `G05-integration.md` after G04, including the `runtimeDomainAppContract`
   additions and `runtime-app.module.ts` controller/provider registrations for G05, which will also clear the
   `contract-surface.spec.ts` extra-route failure and the governance access middleware finding.
4. Optional: add `runtimePayloadTooLargeError(e)` to `runtimeJobCreateContract`/`domainAppJobCreateContract` if typed
   client 413 error is wanted; current 413 `PAYLOAD_TOO_LARGE` fallback matches G02 precedent.
5. No live Postgres migration applied in this worktree (static migration + Drizzle metadata + fake-repository/LISTEN
   hook tests); live MinIO/Docker/cosign/egress/approval/K8s/Nomad integrations are typed refusals or injected seams.

## Commit plan

None from workers/manager (per G-wave rules primary integrates and commits). Suggested grouping:

1. **Schema** → 5 migration folders 0283–0287, 5 Drizzle runtime-app files, `runtime-app-g04-migrations.spec.ts`,
   barrels/ownership snippets → `feat(runtime): add G04 process, port lease, job, schedule and event tables`.
2. **Contracts / protocol / SDK** → `packages/contracts/runtime-app/**`, `packages/contracts/runtime-protocol/**`,
   `protocol/**`, `packages/runtime-sdk/**`, `docs/protocol/runtime-v1.md` → `feat(runtime): add G04 compute, jobs,
schedules and events protocol and SDK`.
3. **Runtime-tier domain** → `apps/api/tier/runtime/src/modules/runtime-app/**` → `feat(runtime): serve app processes,
jobs, schedules and events domain routes`.
4. **Node-agent runtime door** → `apps/api/tier/node-agent/src/**` → `feat(runtime): add G04 runtime door procedures`.
5. **Integration doc** → `docs/feature-wave/G04-integration.md` → `docs(runtime): record G04 integration follow-ups`.
