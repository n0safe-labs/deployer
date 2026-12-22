# H08 integration — Data, observability & SRE completion

Bundle **H08** of the H-wave roadmap (`docs/feature-wave/H00-roadmap.md`): native OTLP trace ingestion +
persisted trace store; external database connectors + read-only query console; object-storage object
browser + measure/health/CORS gap closure; heartbeat/dead-man monitors; runtime-log retention enforcement.

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, HEAD `363c03050` (includes
F01–F10 + G01–G10, plus concurrent uncommitted H06/H07 work preserved untouched). Nothing committed or
pushed. All H08 files are new except the feature-owned object-storage bucket/browser files listed below;
no global schema/contract barrels, ownership registry, root app modules, package manifests/lockfile,
infra, dashboard shell/nav/routes/settings-areas/literal allowlist or OpenAPI snapshot were edited.
Primary applies the shared-file snippets below and regenerates snapshots/SDK.

## Status

**Done** for all five features at the feature/bundle layer: migrations 0353–0357 + Drizzle schemas/specs,
contracts, BFF/runtime services/repositories/controllers/workers/ports, dashboard pure models + panels
for every feature (object browser + measure runs mounted into existing storage bucket tabs), dashboard
connectors/retention/monitoring/traces panels ready to mount, CLI commands for connectors + retention,
and targeted tests. **Primary follow-ups** are shared barrel/ownership/root-module wiring, dashboard
route/nav/mount + route.info tab enum, CLI registration, and OpenAPI/SDK/docs/literal regeneration.
No H08 source blocker.

## Slots, tables and migrations

All five reserved H08 slots are used (no unused slots); migrations are idempotent `IF NOT EXISTS` and
have Drizzle mirror + migration parity specs.

- **0353** `packages/schema/migrations/global/20261216015400_0353_otlp_trace_store/migration.sql`
    - `otlp_trace_spans` (`packages/schema/src/global/runtime/otlp-trace.ts`): tenant context derived from
      verified workload claims (`organization_id`, `project_id`, `service_id`, `deployment_id`,
      `environment`), `service_name`, `resource_attributes` jsonb, `scope_name`/`scope_version`,
      `trace_id` (32-hex check), `span_id` (16-hex check), nullable `parent_span_id` (16-hex check),
      `name`, `kind` enum check, `started_at`/`ended_at` (`ended_at >= started_at`), `status` check,
      `attributes`/`events`/`links` jsonb checks, `ingested_at`; unique `(organization_id, trace_id,
span_id)` dedupe + org/trace/start, org/start, org/service/start, org/service_id/start,
      org/status/start indexes and attribute/resource-attribute GIN indexes.
    - `otlp_trace_ingest_audits`: nullable org/project/service/deployment, `outcome`
      (`accepted|partial|rejected|auth_refused|unavailable`), `reason`, `span_count`,
      `rejected_span_count`, `received_at`; indexes; no tokens/headers stored.
    - Owner: `runtime`; BFF reads spans read-only. Test: `otlp-trace-migration.spec.ts` (real OTLP JSON
      fixtures live in runtime specs).
- **0354** `packages/schema/migrations/global/20261216015500_0354_database_connectors/migration.sql`
    - `database_connectors` (`packages/schema/src/global/platform/database-connector.ts`):
      `organization_id`, optional `project_id` (soft uuid), unique `(organization_id, name)`, `dialect`
      check `postgres|mysql|sqlite`, `host`/`port`/`database`/`username`/`ssl_mode` check/write-only
      `password_sealed` (`encryptedText` codec; never returned), `options` jsonb, `status`
      `untested|ok|failed`, `last_tested_at`/`last_test_result`/`last_test_reason`, `created_by`/
      `updated_by`, `row_version`, timestamps; checks/indexes.
    - `database_connector_queries`: connector FK cascade, `organization_id`, `actor_id`, bounded
      redacted `sql_text`, `row_count`, `duration_ms`, status `ok|refused|failed|error`, bounded
      credential-free `error`, `created_at`; indexes.
    - Owner: `bff`. Test: `database-connector-migration.spec.ts`.
- **0355** `packages/schema/migrations/global/20261216015600_0355_object_storage_browser_measure/migration.sql`
    - `storage_bucket_measure_runs` (`storage-bucket-measure.ts`): `trigger` `manual|scheduled`, status
      `running|succeeded|partial|failed`, `measured`, `failed` jsonb array, `truncated`, `error`,
      `actor_id`, started/finished; checks/indexes.
    - `storage_bucket_measure_state`: singleton `id='global'`, `lease_owner`, `lease_expires_at`,
      `updated_at`; singleton/lease-pair checks.
    - Extends existing `storage_buckets` with `last_measure_truncated boolean NOT NULL DEFAULT false`
      and `storage_bucket_usage_samples` with `truncated boolean NOT NULL DEFAULT false` (idempotent
      `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`; Drizzle mirrors in existing
      `packages/schema/src/global/platform/storage-bucket.ts`; no ownership change).
    - Owner: `runtime`. Existing `storage_buckets.cors`/usage tables reused. Test:
      `storage-bucket-measure-migration.spec.ts`.
- **0356** `packages/schema/migrations/global/20261216015700_0356_heartbeat_monitors/migration.sql`
    - `heartbeat_monitors` (`heartbeat-monitor.ts`): org scope, nullable project/service (SQL cascade FKs;
      Drizzle decoupled from `project/deployment` import so schema package specs resolve without built
      `@deployer/auth`), name/description, `expected_interval_seconds`/`grace_seconds` bounds, unique
      `token_hash` SHA-256 and org+name, `state` `unknown|healthy|late|down`, `status`
      `active|paused|revoked`, paused/revoked/lastPing/lastStateChanged timestamps, created/updated by+at,
      status coherence check.
    - `heartbeat_pings`: monitor FK cascade, `received_at`, bounded source/user-agent.
    - `heartbeat_monitor_events`: monitor FK cascade, `kind` check (`ping|late|down|recovered|paused|
resumed|created|updated|deleted|revoked`), previous/next state, occurred_at, bounded jsonb detail,
      nullable unique `dedupe_key` for idempotent transitions; timeline index.
    - `heartbeat_evaluator_state`: seeded singleton `default` lease/heartbeat row (lease owner/expiry,
      last started/finished/success, lastError, evaluatedMonitors, transitions).
    - Owner: `bff`. Test: `heartbeat-monitor-migration.spec.ts`.
- **0357** `packages/schema/migrations/global/20261216015800_0357_runtime_log_retention/migration.sql`
    - `runtime_log_retention_policies` (`runtime-log-retention.ts`): org/project/service scope + unique
      deterministic `scope_key`, name, enabled, nullable positive `retention_days` (1..3650),
      `max_bytes`, `max_entries`, `archive_before_delete`, `row_version`, created/updated by+at; scope
      coherence/limit bounds/at-least-one-limit checks.
    - `runtime_log_retention_runs`: policy FK set null, scope columns/key, trigger `manual|scheduled|
dry_run`, status `running|succeeded|partial|failed|refused`, dryRun, cutoff, eligible/
      eligibleBytes/deleted/archived/batches, checkpoint jsonb, error/refusalCode/dependency, notChecked
      jsonb, actorId, started/finished; checks/indexes.
    - `runtime_log_retention_state`: `scope_key` PK, scope columns, lease owner/expiry, checkpoint
      cursor `(cursor_occurred_at, cursor_id)`, updatedAt; lease/cursor pair checks + lease-expiry index.
    - Owner: `bff`; deletes selected `runtime_logs` rows (existing runtime-owned table remains runtime
      owner; see note §7). Test: `runtime-log-retention-migration.spec.ts`.

## What is real

### 1. Native OTLP HTTP trace ingestion + persisted trace store

- Runtime module `apps/api/tier/runtime/src/modules/trace-store/**` (module `TraceStoreModule`):
  plain Nest route `POST /observability/otlp/v1/traces`, authenticated with the existing node-agent
  workload delegation assertion (`authenticateRuntimeAppRequest`, audience `runtime`, required scope
  `logs.write`; `PlatformSecret.accepted()` rotation ring), tenant/service derived ONLY from verified
  claims. Non-JSON content type (e.g. protobuf) → 415 typed `otlp_encoding_unsupported` naming JSON-only
  support/manual path; malformed payload → 400 `otlp_payload_invalid`; body/span bounds (1 MiB, 512
  spans) → 413 `otlp_payload_too_large`; per-span malformed hex IDs/parent/times are rejected and
  reported in OTLP `{partialSuccess:{rejectedSpans,errorMessage}}` while valid spans persist; all valid
  → `{}`. Body size uses UTF-8 bytes. Every attempt (including auth refusals) appends a secret-free
  `otlp_trace_ingest_audits` row; if audit persistence fails, accepted/partial/rejected return typed
  503 `trace_store_unavailable` (`detail:audit_persistence_failed`, spans dedupe on replay) while auth
  refusals still return 401/403/424 and log a warning; Drizzle repository dedupes on
  `(org, trace_id, span_id)`; `pruneExpired(now, days)` bounded retention hook (env
  `OTLP_TRACE_RETENTION_DAYS`, default 30) implemented/tested.
- BFF module `apps/api/tier/bff/src/modules/traces/**` + contract `packages/contracts/bff/modules/traces/traces.ts`
  (`tracesContract`, paths `/traces/search`, `/traces/status`, `/traces/{traceId}`):
  authenticated + `PlatformAnalytics.can('read')` (existing `analytics:read`); repository always scopes
  to `currentOrganizationId()` (cross-tenant hidden) with filters service, serviceId, projectId
  (within tenant), status, attribute key/value (jsonb containment/key existence), traceId, from/to/
  window, limit; status honest (`available`/`error`); search/get fail 424 typed when store unavailable;
  never fake empty on failure.
- Dashboard `apps/dashboard/src/domains/traces/**`: pure model (store state, list/detail honest
  empty/unavailable/not-found states, waterfall rows/depth/timing, attribute filtering, formatting),
  endpoints/hooks assuming `orpc.traces.{search,status,get}`, `TraceExplorerPanel` + `copy.ts` (no
  literal scan findings).

### 2. External database connectors + read-only query console

- BFF module `apps/api/tier/bff/src/modules/connectors/**` + contract
  `packages/contracts/bff/modules/connectors/connectors.ts` (`connectorsContract`, `/connectors/*`):
  tenant-scoped CRUD (`currentOrganizationId()`; cross-tenant hidden/404), write-only sealed password
  (`encryptedText` codec; read projection has `hasSecret` only; credential redaction in errors/history),
  optimistic `rowVersion` conflict, per-org unique name, dialect validation (`postgres`/`postgresql`
  normalized, `mysql`, `sqlite`), connection test (`SELECT 1`, timeout, persisted status/result),
  read-only query execution, per-connector query history (redacted SQL + credential-free errors;
  unsafe SQL refused and recorded), row cap (default/max 200) and timeout (max 5000 ms).
- Safety rules strict single-statement read-only: trims one trailing `;`, rejects multiple statements,
  only SELECT / SHOW / DESCRIBE / EXPLAIN SELECT; bans DDL/DML/GRANT/CALL/COPY/SET/transaction/sleep/
  file/lock outputs and other unsafe keywords outside strings/comments; dialect-aware scanner
  (Postgres dollar-quotes/`E''`, MySQL `#`/backslash escapes, SQLite quoted identifiers); strips
  comments into the executed SQL and rejects executable/nested/unterminated comments (`/*!...*/`,
  `/*!50000...*/`, `/*+...*/`), so comment text is never executed; unterminated literals/comments,
  empty, NUL, >16 KiB rejected; typed `query_not_read_only`/`query_empty`/`query_too_long`/
  `query_invalid` with history row; refusal/error never contains password/URL. History redaction uses
  the same dialect-aware scanner.
- Row/time caps enforced at the DB/result layer: SELECT is executed as an outer
  `SELECT * FROM (<validated sql>) AS deployer_readonly LIMIT maxRows + 1`; driver stops normalizing
  at `maxRows` (+1 truncation flag) so huge results do not allocate all rows; timeout awaits client
  close before returning the typed failure (pending result observed).
- Driver port `ConnectorDriverPort`: live adapter uses native `Bun.SQL` (no new npm deps) for
  postgres/mysql/sqlite; unsupported/invalid dialect or missing driver → typed 424
  `connector_driver_unavailable` naming dialect + manual path, failed status/service row persisted
  before failure; injectable fake driver for tests (SQLite live test also exercises Bun.SQL).
  Connectivity/query failure → 502 typed `database_connector_test_failed` /
  `database_connector_query_failed` naming driver/server without credentials.
- Authz ceiling: reads/history/query/test require platform `operator|admin|superAdmin`; create/update/
  delete require `admin|superAdmin`; every controller procedure uses `requireAuth()` +
  `requirePlatformRole([...])` + exactly one `accessDelegated`; service tests enforce org-scoped
  visibility and cross-tenant negatives.
- Dashboard `apps/dashboard/src/domains/connectors/**`: pure model + tests, `ConnectorsPanel` +
  `copy.ts` (literal scan clean), endpoints/hooks behind future `orpc.connectors`.
- CLI `apps/cli/src/commands/client/connectors/**`: `connectors list|create|test|query` commands +
  service (registration snippet §5; depends on regenerated SDK namespace).

### 3. Object-storage object browser + measure-all persistence

- S3 capability client (`packages/capabilities/src/s3-client/s3-client.ts`): added
  `listObjectsPage({prefix, delimiter, continuationToken, maxKeys})` returning objects, common
  prefixes, next token/isTruncated; `getObject(key, {maxBytes})` checks content-length before read
  and reads/cancels a stream at the cap (typed `S3ObjectTooLargeError`); `deleteObject(key,
{ifMatch})` sends signed `If-Match`; existing list helpers/presign unchanged; bounded/escaped XML
  and credential-free errors; tests added.
- Runtime bucket module (`apps/api/tier/runtime/src/modules/deployment/storage/buckets/**`) and
  contract `packages/contracts/runtime/modules/storage-buckets.ts`:
    - `objects.list` (prefix/delimiter/continuationToken/limit), `objects.stat`, bounded inline
      `objects.download` (1 MiB, S3 getObject streaming cap) and `objects.upload` (5 MiB base64),
      `objects.presignGet`/`presignPut`, guarded `objects.delete` (requires `confirm: true`, HEAD/If-Match
      conditional delete with `expectedEtag`, 412 mapped typed conflict). Object operations route through
      the shared `objectClient(id, {requireReady})` guard (provider config/endpoint/credential checks,
      typed 424 `ObjectStorageUnavailable` naming env dependency + manual path; unreadable credential
      typed invalid; ready-only guard for object download/upload/presign, matching bucket presign).
      Read roles for list/stat/download/presignGet, manage for upload/presignPut/delete, platform bucket
      operator-only; cross-tenant/project negatives covered; provider/list/head failure returns redacted
      typed conflict (never fake empty page).
    - Create bucket backend 409 now refuses with typed conflict and marks the just-inserted row failed
      (never adopts current row/existing bucket regardless of lookup result).
    - Measure-all persists a run row and uses singleton lease (`storage_bucket_measure_state`): live
      lease → typed conflict `measure_in_progress:`; stale lease takeover; lease renewed per bucket
      (`renewMeasureLease`) with owner/unexpired check, lease loss aborts with honest partial/failed run
      (`measure_lease_lost`); per-bucket failures kept with honest partial/failed/succeeded status;
      `measure()` uses the guarded client; candidate order is `last_measured_at ASC NULLS FIRST,
created_at ASC, id ASC` so sweeps rotate fairly; `catchCause`/`ensuring` finalize runs and release
      leases on defects; `measureRuns` returns runs + active lease; runtime contract/BFF/controller/types
      updated. Usage view reports `measuredAt: null` when never measured and persisted `truncated` on
      bucket + samples; sample schema carries `truncated`, `measuredAt` nullable (contract/BFF re-export
      updated; OpenAPI regeneration needed).
- BFF storage-buckets module forwards new operations unchanged; dashboard `domains/storage/**`
  extended with object browser model/guards/copy, new `ObjectBrowserPanel` and `MeasureRunsPanel`,
  mounted as existing bucket detail tabs `objects` and `sweeps`; copy in `copy.ts`, literal scan clean
  for storage domain. Existing CORS/lifecycle/health/presign behavior preserved.

### 4. Heartbeat / dead-man monitors

- BFF module `apps/api/tier/bff/src/modules/monitoring/**` + contract
  `packages/contracts/bff/modules/monitors/monitors.ts` (`monitorsContract`, `/monitors/*`):
  list/get/create/update/delete/pause/resume/revoke/rotateToken/history/timeline/status, all tenant
  scoped via `currentOrganizationId()` with cross-tenant negatives; reads operator/admin/superAdmin,
  writes admin/superAdmin; controller `requireAuth()` + `requirePlatformRole([...])` + one
  `accessDelegated`; create/rotate return one-time ping token/URL only (list/get/history never expose
  token/hash/URL; lose token ⇒ rotate); timeline events + generic platform audit fallback recorded.
- Public plain controller `POST|GET /monitors/heartbeat/:token`: token high-entropy 32-byte base64url;
  DB stores only SHA-256 hash (unique indexed), lookup by hash + `timingSafeEqual`; active monitor
  ping atomically counts rolling 60s pings (persisted throttle ≥120/min returns generic 429
  `heartbeat_ping_rate_limited` with no state change or leak), inserts ping, prunes older pings beyond
  500 per monitor in the same transaction, updates `lastPingAt`/state/recovery event; request body is
  ignored (no bounded body read); invalid/unknown/deleted/paused/revoked tokens all return identical
  generic 404 shape; storage failure 503 generic; token never logged; pings persisted
  (`heartbeat_pings`).
- Create/update validate caller-supplied `projectId`/`serviceId` belong to the current organization
  via tenant-scoped repository ownership query (missing/foreign ids typed invalid; null clears); event
  detail JSON bounds use UTF-8 byte length ≤4096 to match the DB check.
- Pure state machine: `unknown` until a ping/evaluation (never-pinged stays unknown, no fabricated
  healthy); exact boundaries age==interval healthy, interval<age<=interval+grace late,
  age>interval+grace down; recovery late/down→healthy on ping; paused/revoked no transitions; validation
  bounds enforced.
- Evaluator worker `HeartbeatEvaluatorService` with singleton lease (`heartbeat_evaluator_state`),
  stale lease takeover, live peer skip, bounded batch, conditional updates + event unique dedupe key
  for idempotency, tick failure preserves last success proof; `serviceLifecycle` loop.
- Notification hook `HeartbeatNotificationPort`: secret-free transition payload; default unconfigured
  adapter returns `not_called` naming dependency `heartbeat-notification-transport` with manual path
  and persists honest `detail.notification` outcome (never claims delivered); events/history always
  visible.
- Dashboard `domains/monitoring/**`: pure model/tests + `HeartbeatMonitorsPanel` + copy (literal scan
  clean); endpoints use deep contract OpenAPILink client (`client.ts`) so can render before barrel
  wiring; one-shot reads, no polling; create/rotate one-time URL display.

### 5. Runtime-log retention enforcement

- BFF module `apps/api/tier/bff/src/modules/retention/**` + contract
  `packages/contracts/bff/modules/retention/retention.ts` (`bffRetentionContract`,
  `/retention/runtime-logs/*`): tenant-scoped policy CRUD/list/get, status, runs list, manual enforce
  and dry-run; authz reads operator/admin/superAdmin, writes/enforce/dry-run admin/superAdmin; controller
  `requireAuth()` + `requirePlatformRole([...])` + one `accessDelegated`; actor/trigger persisted in
  run ledger (G08 platform-audit untouched).
- Persisted policy scope per org / project / service (app) with deterministic `scopeKey`, precedence
  service(+project) > project > org, disabled policy parked no-op, invalid stored row fail-closed
  refusal/failed run with zero delete, limits validated (days 1..3650, positive bounded bytes/entries,
  at least one limit), rowVersion optimistic update.
- Enforcement service over `runtime_logs` via `DatabasePort`: scope exclusions use NULL-safe
  `IS DISTINCT FROM` predicates (org-wide rows with null project/service remain eligible when narrower
  scopes exist; narrower rows are excluded from broader runs); lease claim per scope (atomic
  conditional with stale takeover) → concurrent run typed 409 `retention_run_in_progress`; lease
  renewed/verified per batch and checkpoint writes require an unexpired owned lease; loss aborts with
  typed 409 `retention_lease_lost` (`RuntimeLogRetentionLeaseLostError`) + persisted failed run, no
  further deletes; post-claim work wrapped in `Effect.ensuring(release)` and failures/defects finalize
  the run honestly (no stuck running/lease); dry-run estimates eligible rows/bytes and persists
  `dry_run` run with zero delete; archive-before-delete requires `RuntimeLogArchivePort`; live adapter
  writes JSONL under `RUNTIME_LOG_ARCHIVE_DIR` (fs write awaited before delete) and otherwise
  unavailable → typed 424 `retention_archive_unavailable` naming dependency
  `runtime-log-archive-sink` + manual path, persisted refused run with zero delete; batch bounds (500
  default/5000 max; 20 default/100 max batches), checkpoint keyset `(occurred_at, id)` resume, strict
  older-than cutoff + selected scope + maxBytes/maxEntries trimming, honest partial when batch cap
  reached; run ledger writes running/final status/counts/errors/checkpoint/refusal/dependency/
  notChecked.
- Background worker `RuntimeLogRetentionWorker` via `serviceLifecycle` interval env
  `RUNTIME_LOG_RETENTION_INTERVAL_MS` (default 1h, min 60s); `tick()` exposed; scheduled enforcement
  runs active policies bounded, ordered by least recent activity (`max(run.started_at)` or
  `state.updated_at`, nulls first, then org/scopeKey) so policies beyond the 100-policy tick limit
  rotate fairly; no client polling.
- Dashboard `domains/retention/**`: pure model/tests + `RuntimeLogRetentionPanel` + copy (literal scan
  clean), endpoints behind future `orpc.retention`.
- CLI `apps/cli/src/commands/client/retention/**`: `retention status|policies|runs|policy-upsert|
enforce --yes|dry-run` commands + service (registration snippet §5).

## Shared-file snippets (primary applies — NOT edited by H08)

### 1. Schema barrels, service barrel, ownership, package exports

`packages/schema/src/global/platform/index.ts` add:

```ts
export * from './database-connector'
export * from './heartbeat-monitor'
export * from './storage-bucket-measure'
```

`packages/schema/src/global/runtime/index.ts` add:

```ts
export * from './otlp-trace'
export * from './runtime-log-retention'
```

`packages/schema/src/service/runtime/index.ts` add (runtime-owned tables only; BFF-owned
connector/heartbeat/retention tables do not belong in a service barrel):

```ts
export {
    otlpTraceIngestAudits,
    otlpTraceSpans,
} from '../../global/runtime/otlp-trace'
export {
    storageBucketMeasureRuns,
    storageBucketMeasureState,
} from '../../global/platform/storage-bucket-measure'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add (place near
`storage_bucket_usage_samples: 'runtime'` for runtime tables and near `runtime_capability_policies:
'bff'` for BFF tables):

```ts
    // H08: persisted OTLP trace store + ingest audit.
    otlp_trace_spans: 'runtime',
    otlp_trace_ingest_audits: 'runtime',
    // H08: object-storage measurement run ledger + singleton lease.
    storage_bucket_measure_runs: 'runtime',
    storage_bucket_measure_state: 'runtime',
    // H08: external database connectors + query history.
    database_connectors: 'bff',
    database_connector_queries: 'bff',
    // H08: heartbeat/dead-man monitors, pings, events, evaluator lease.
    heartbeat_monitors: 'bff',
    heartbeat_pings: 'bff',
    heartbeat_monitor_events: 'bff',
    heartbeat_evaluator_state: 'bff',
    // H08: runtime-log retention policies, runs, lease/checkpoint state.
    runtime_log_retention_policies: 'bff',
    runtime_log_retention_runs: 'bff',
    runtime_log_retention_state: 'bff',
```

`SHARED_TABLES` add for the BFF trace explorer reading runtime-ingested spans:

```ts
    {
        table: 'otlp_trace_spans',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'H08: runtime OTLP ingestion is the sole writer of persisted spans; the BFF trace explorer reads them scoped to currentOrganizationId and never writes.',
    },
```

`packages/schema/package.json`: existing `./*` wildcard resolves the new `@deployer/schema/global/...`
deep imports; add explicit subpath entries only if the package build requires every file named (pattern
in G10 report):

```json
        "./global/platform/database-connector": { "types": "./dist/types/global/platform/database-connector.d.ts", "import": "./dist/esm/global/platform/database-connector.mjs", "require": "./dist/cjs/global/platform/database-connector.js" },
        "./global/platform/heartbeat-monitor": { "types": "./dist/types/global/platform/heartbeat-monitor.d.ts", "import": "./dist/esm/global/platform/heartbeat-monitor.mjs", "require": "./dist/cjs/global/platform/heartbeat-monitor.js" },
        "./global/platform/storage-bucket-measure": { "types": "./dist/types/global/platform/storage-bucket-measure.d.ts", "import": "./dist/esm/global/platform/storage-bucket-measure.mjs", "require": "./dist/cjs/global/platform/storage-bucket-measure.js" },
        "./global/runtime/otlp-trace": { "types": "./dist/types/global/runtime/otlp-trace.d.ts", "import": "./dist/esm/global/runtime/otlp-trace.mjs", "require": "./dist/cjs/global/runtime/otlp-trace.js" },
        "./global/runtime/runtime-log-retention": { "types": "./dist/types/global/runtime/runtime-log-retention.d.ts", "import": "./dist/esm/global/runtime/runtime-log-retention.mjs", "require": "./dist/cjs/global/runtime/runtime-log-retention.js" }
```

Apply schema global exports + ownership + runtime service barrel together before running
`table-ownership.spec.ts` / `service-barrels.spec.ts`; note `runtime_logs` remains owned by `runtime`
while BFF retention enforcement deletes scoped rows from it (product-side enforcement; no static
registry change except the shared-reader entry above if desired).

### 2. BFF contract barrel, namespace and subpath exports

`packages/contracts/bff/index.ts` add imports:

```ts
import { connectorsContract } from './modules/connectors/connectors'
import { monitorsContract } from './modules/monitors/monitors'
import { bffRetentionContract } from './modules/retention/retention'
import { tracesContract } from './modules/traces/traces'
```

Add to `BffContractShape` and the `oc.router({ ... })` object:

```ts
traces: typeof tracesContract
connectors: typeof connectorsContract
monitors: typeof monitorsContract
retention: typeof bffRetentionContract
```

and router values:

```ts
    traces: tracesContract,
    connectors: connectorsContract,
    monitors: monitorsContract,
    retention: bffRetentionContract,
```

Add barrel re-exports at bottom:

```ts
export * from './modules/traces/traces'
export * from './modules/connectors/connectors'
export * from './modules/monitors/monitors'
export * from './modules/retention/retention'
```

Optional explicit `packages/contracts/bff/package.json` subpaths (current deep imports work via `./*`
wildcard; add if build/generators want named module entries):

```json
        "./modules/traces": { "types": "./dist/types/modules/traces/traces.d.ts", "import": "./modules/traces/traces.ts", "default": "./modules/traces/traces.ts" },
        "./modules/connectors": { "types": "./dist/types/modules/connectors/connectors.d.ts", "import": "./modules/connectors/connectors.ts", "default": "./modules/connectors/connectors.ts" },
        "./modules/monitors": { "types": "./dist/types/modules/monitors/monitors.d.ts", "import": "./modules/monitors/monitors.ts", "default": "./modules/monitors/monitors.ts" },
        "./modules/retention": { "types": "./dist/types/modules/retention/retention.d.ts", "import": "./modules/retention/retention.ts", "default": "./modules/retention/retention.ts" }
```

Runtime contract additions are confined to existing `packages/contracts/runtime/modules/storage-buckets.ts`
and its BFF re-export `packages/contracts/bff/modules/services/services-storage.ts` (no root barrel
edit needed; BFF OpenAPI snapshot/SDK/docs regenerated by primary).

### 3. Root Nest module registrations

`apps/api/tier/runtime/src/app.module.ts` (`RuntimeServiceModule` imports):

```ts
import { TraceStoreModule } from './modules/trace-store/trace-store.module'
// imports: [ ...,
    TraceStoreModule,
// ]
```

`apps/api/tier/bff/src/bff.module.ts`:

```ts
import { ConnectorsModule } from './modules/connectors/connectors.module'
import { MonitoringModule } from './modules/monitoring/monitoring.module'
import { RuntimeLogRetentionModule } from './modules/retention/retention.module'
import { TracesModule } from './modules/traces/traces.module'
// imports: [ ...,
    ConnectorsModule,
    MonitoringModule,
    RuntimeLogRetentionModule,
    TracesModule,
// ]
```

Each new module owns its controller/service/repository providers and uses the existing global
`DatabasePort` / `EffectHost`; no root provider edits are needed. `MonitoringModule` registers the
public ping plain controller and evaluator lifecycle; `RuntimeLogRetentionModule` registers its worker
lifecycle; `ConnectorsModule` binds the live `Bun.SQL` driver port; `TraceStoreModule` lives in runtime
and requires `NodeStateModule`'s global `PlatformSecret` (already imported by runtime root).

### 4. Dashboard routes, tabs, nav and literals

- Existing `/storage/[bucketId]` page now has two new tabs `objects` and `sweeps`; update the
  hand-maintained search schema in `apps/dashboard/src/app/(app)/storage/[bucketId]/route.info.ts` to
  include `'objects'` and `'sweeps'` in the `tab` enum (forbidden path not edited here) and regenerate
  the declarative route registry if needed.
- Mount new panels on a route/panel of primary's choice (no nav/route/literal-allowlist edits by H08):
    - `app/(app)/metrics/traces` (or new trace route): render `TraceExplorerPanel` from
      `@/domains/traces/components/trace-explorer-panel` (existing trace page currently queries Tempo;
      either switch it or add a persisted-OTLP tab).
    - Connectors: `ConnectorsPanel` from `@/domains/connectors/connectors-panel`; add route/nav item
      and en/de catalog keys if a new nav entry is created.
    - Monitoring: `HeartbeatMonitorsPanel` from
      `@/domains/monitoring/heartbeat-monitors-panel`; add route/nav item (possible settings/alerts
      placement) + catalog keys.
    - Retention: `RuntimeLogRetentionPanel` from
      `@/domains/retention/components/runtime-log-retention-panel`; add route/nav or mount under audit /
      settings.
- New TSX uses only `copy.ts` values; literal scan over new domains and storage components reports 0
  findings, so no literal-allowlist additions are expected. Existing storage tabs retain prior copy.
- `orpc.traces`, `orpc.connectors`, `orpc.retention` in endpoints require §2 barrel wiring + generated
  SDK/client types; `domains/monitoring/client.ts` already uses a deep-contract `OpenAPILink` and can
  optionally switch to `orpc.monitors` after wiring.

### 5. CLI registration

`apps/cli/src/client/client-services.module.ts` add:

```ts
import { ConnectorsCommandService } from '../commands/client/connectors/connectors.service'
import { RetentionCommandService } from '../commands/client/retention/retention.service'
// providers:
            {
                provide: ConnectorsCommandService,
                useClass: ConnectorsCommandService.live,
            },
            {
                provide: RetentionCommandService,
                useClass: RetentionCommandService.live,
            },
// exports:
            ConnectorsCommandService,
            RetentionCommandService,
```

`apps/cli/src/commands/client/client-commands.module.ts` add:

```ts
import {
    ConnectorsCommand,
    ConnectorsCreateCommand,
    ConnectorsListCommand,
    ConnectorsQueryCommand,
    ConnectorsTestCommand,
} from './connectors/connectors.command'
import {
    RetentionCommand,
    RetentionDryRunCommand,
    RetentionEnforceCommand,
    RetentionPoliciesCommand,
    RetentionPolicyUpsertCommand,
    RetentionRunsCommand,
    RetentionStatusCommand,
} from './retention/retention.command'
// ClientCommandsModule providers:
        ConnectorsCommand,
        ConnectorsListCommand,
        ConnectorsCreateCommand,
        ConnectorsTestCommand,
        ConnectorsQueryCommand,
        RetentionCommand,
        RetentionStatusCommand,
        RetentionPoliciesCommand,
        RetentionRunsCommand,
        RetentionPolicyUpsertCommand,
        RetentionEnforceCommand,
        RetentionDryRunCommand,
```

CLI services call `client.connectors` / `client.retention` assuming the regenerated BFF SDK namespace.

### 6. OpenAPI snapshot / SDK / docs regeneration

1. Apply §1–§3 and regenerate BFF OpenAPI snapshot (`bun --bun scripts/generate-openapi.ts`), dashboard
   SDK/client types (`bun --bun scripts/generate-sdk.ts` or repo equivalent), API docs manifest.
2. Workspace lockfile/package dependencies: no new npm dependencies; `Bun.SQL` is Bun-native in 1.4.6;
   `connectors.driver.spec` exercises SQLite live; no `package.json`/`bun.lock` dependency edits required.
3. Run scoped workspace type checks after shared wiring (see validation notes: current worktree lacks
   built `@deployer/*` dist artifacts, so package-local `bun check --no-script` fails on pre-existing
   unresolved workspace imports across all workspaces).

### 7. Operational notes / optional follow-ups

- Runtime OTLP trace retention hook `pruneExpired()` is implemented/tested but has no scheduler wired
  (root scheduler wiring outside H08); call it from a worker or add a lifecycle scheduler. Env
  `OTLP_TRACE_RETENTION_DAYS` default 30.
- `runtime_logs` remains owned by `runtime` in the ownership registry; BFF retention enforcement deletes
  only matching org/project/service, older-than/cap rows. Primary may add a `SHARED_TABLES` comment/entry
  or delegate enforcement to runtime if strict writer separation is required. G08 platform-audit
  `runtime_logs` scope remains its existing degraded path and was not modified.
- Heartbeat evaluator notification transport default is explicitly unconfigured (`not_called`); wire a
  real channel/webhook transport through `HeartbeatNotificationPort` to deliver transition pages. No
  per-token rate limiter is wired (would need shared middleware/limiter; keep behind proxy/WAF if needed).
- OTLP malformed JSON **syntax** before controller is handled by shared Express edge; typed
  `otlp_payload_invalid` covers parsed/controller payloads. Shared-edge syntax error mapping is a
  possible follow-up; protobuf encoding is explicitly refused `otlp_encoding_unsupported`.
- Connectors live driver uses native `Bun.SQL` for postgres/mysql/sqlite; SQLite live test passed;
  live Postgres/MySQL connectivity requires reachable servers (not exercised in tests). Row cap is
  applied to returned rows and timeout enforced; for very large external tables consider adding a
  server-side outer LIMIT if required later.
- Dashboard admin/connector/monitor/retention pages/nav remain primary-owned; panels/models are ready.
- Retention archive live sink is filesystem JSONL (`RUNTIME_LOG_ARCHIVE_DIR`); configure a writable
  directory or disable `archiveBeforeDelete`; missing sink refuses typed without deleting.

## Typed refusals / external dependencies / degraded paths

- **Traces:** `otlp_encoding_unsupported` (415 JSON-only, names protobuf/manual path),
  `otlp_payload_invalid` (400), `otlp_payload_too_large` (413), `trace_store_unavailable` (503),
  auth failures 401/403/424 with persisted `auth_refused` audit; BFF store unavailable 424
  `traces_store_unavailable` (never fake empty); invalid traceId 400. External Tempo unchanged; native
  persisted store is the new default for `/traces/*` endpoints.
- **Connectors:** `connector_driver_unavailable` (424, names dialect/manual CLI), `query_not_read_only`
  (400), `query_empty`/`query_too_long`/`query_invalid` (400), `database_connector_not_found` (404),
  `database_connector_invalid` (400), `database_connector_name_taken`/`database_connector_stale` (409),
  `database_connector_test_failed`/`database_connector_query_failed` (502, driver/server redacted).
- **Object storage:** `ObjectStorageUnavailable` (424) names `OBJECT_STORAGE_ENDPOINT`/
  `OBJECT_STORAGE_ACCESS_KEY_ID`/`OBJECT_STORAGE_SECRET_ACCESS_KEY` + manual path; unreadable
  credential typed runtime invalid; provider failure typed conflict/redacted; missing object 404;
  backend 409 create conflict refused (never adopts existing bucket); unconfirmed/ETag/If-Match
  mismatch delete rejected (412 mapped conflict); oversized inline transfer/stream rejected naming
  limit/presign (`S3ObjectTooLargeError` mapped runtime invalid); `measure_in_progress:` conflict
  (409); lease loss persisted `measure_lease_lost` honest partial/failed run; usage returns
  `measuredAt: null` before measurement and persisted truncated lower-bound flag.
- **Heartbeat:** `HeartbeatMonitorNotFoundError` (404), `HeartbeatMonitorInvalidError` (400),
  `HeartbeatMonitorNameTakenError` (409), `HeartbeatMonitorStateConflictError` (409 revoked/paused
  conflicts), generic public ping refusal 404 (`heartbeat_ping_rejected`) for invalid/deleted/paused/
  revoked tokens, generic 429 (`heartbeat_ping_rate_limited`) over 120 pings/60s, storage failure 503
  (`heartbeat_ping_unavailable`), notification dependency `heartbeat-notification-transport` ->
  `not_called` honest, manual path documented in code.
- **Runtime-log retention:** `retention_archive_unavailable` (424) names dependency
  `runtime-log-archive-sink` + manual path (`RUNTIME_LOG_ARCHIVE_DIR`/disable archive) with persisted
  refused run and zero delete; `retention_run_in_progress` (409); `retention_lease_lost` (409);
  `retention_policy_invalid` persisted failed run; `RuntimeLogRetentionPolicyValidationError` (400);
  `RuntimeLogRetentionPolicyNotFoundError` (404); archive write failure aborts batch before delete
  (failed run + prior checkpoint); dry-run never deletes; invalid/disabled policies honest (disabled
  parked no-op, invalid fail-closed).
- **No live Postgres applied in worktree:** migrations + Drizzle parity specs are static; services use
  injectable fake repositories/drivers/sinks for tests, with real Drizzle/Bun.SQL/fs implementations
  present for production. No fake success/client-only writes/zero-or-healthy fabrication.

## Validation actually run

All commands from worktree with `PATH="$HOME/.bun/bin:$PATH"`; targeted specs only, no tsc/build/lint/
install/whole-workspace vitest except noted pre-existing check failures.

- `packages/schema`: `bun --bun vitest run src/global-migrations.spec.ts
src/global/runtime/otlp-trace-migration.spec.ts
src/global/platform/database-connector-migration.spec.ts
src/global/platform/storage-bucket-measure-migration.spec.ts
src/global/platform/heartbeat-monitor-migration.spec.ts
src/global/runtime/runtime-log-retention-migration.spec.ts` → **6 files / 23 tests passed**.
- `packages/contracts/bff` (from package dir, config `../project/vitest.config.mts`):
  `bun --bun vitest run --config ../project/vitest.config.mts
modules/traces/traces.spec.ts modules/connectors/connectors.spec.ts
modules/monitors/monitors.spec.ts modules/retention/retention.spec.ts` → **4 files / 20 tests passed**.
- `packages/capabilities`: `bun --bun vitest run src/s3-client/s3-client.buckets.spec.ts
src/s3-client/s3-client.spec.ts` → **2 files / 33 tests passed**.
- `apps/api/tier/runtime`: `bun --bun vitest run
src/modules/trace-store/{trace-store.rules.spec.ts,trace-store.service.spec.ts,trace-store.controller.spec.ts}
src/modules/deployment/storage/buckets/bucket/bucket.rules.spec.ts
src/modules/deployment/storage/buckets/storage-bucket.service.spec.ts
src/modules/deployment/storage/buckets/storage-bucket.controller.spec.ts
src/modules/deployment/storage/buckets/storage-bucket.repository.spec.ts` → **7 files / 78 tests passed**.
- `apps/api/tier/bff`: `bun --bun vitest run` on the 20 added/changed feature specs
  (traces 3, connectors 4, monitoring 6, retention 5, storage-buckets 2) plus
  `src/authz-declarations.spec.ts` → **21 files / 246 tests passed**.
- `apps/dashboard`: `bun --bun vitest run src/domains/{traces,connectors,monitoring,retention,storage}/model.spec.ts`
  → **5 files / 44 tests passed**.
- Total targeted feature specs: **45 files / 444 tests passed**.
- `bun --bun scripts/check-access-requirements.ts` → **OK** (2366 served procedures, 2319 declared,
  47 legacy in 4 known legacy controllers, 0 new violations).
- Scoped `bun check --no-script` run once per affected workspace (`packages/schema`,
  `packages/contracts/bff`, `packages/capabilities`, `apps/api/tier/runtime`, `apps/api/tier/bff`,
  `apps/dashboard`, `apps/cli`): `packages/capabilities` clean (47 files); all other workspaces fail
  only on pre-existing unbuilt workspace package dist/type resolution (`@deployer/orpc-utils`,
  `@deployer/auth`, `@deployer/contracts-entities`, `@deployer/contracts-common`, etc.) and, for
  dashboard/CLI, on new `orpc.{traces,connectors,retention}` / `client.{connectors,retention}`
  namespaces pending §2/SDK regeneration. No H08 syntax/type error isolated beyond those dependencies.
- CLI: new connector/retention command files formatted; no CLI tests added (optional commands depend on
  SDK namespace wiring above).
- Formatting: `bun fmt` run only on H08-touched TS/TSX files per worker; SQL migrations left as written.
- Post-audit remediation: fixed dialect-aware SQL comment/escape bypass, DB-layer row cap + timeout
  close, retention NULL-safe exclusions/lease cleanup/renewal/rotation, object-storage create-conflict
  adoption, measurement ordering/guards/lease renewal/usage honesty/streamed maxBytes/If-Match delete,
  monitor tenant binding/UTF-8 detail/ping throttle+prune, and trace UTF-8 byte cap/audit persistence.
- Not run: `table-ownership.spec.ts`/`service-barrels.spec.ts` (expected to fail until §1 shared
  snippets are applied); BFF OpenAPI snapshot regen (primary-owned); dashboard coverage/literal
  allowlist regeneration (no new literals from new modules; storage page added only copy-module refs).

## Blockers / primary follow-ups

1. Apply §1 schema global barrels + runtime service barrel + ownership entries + shared trace reader;
   apply §2 BFF contract barrel/namespace/exports and optional package subpaths; apply §3 root module
   imports; apply §5 CLI registrations.
2. Regenerate BFF OpenAPI snapshot, SDK/client types/docs; dashboard endpoints for traces/connectors/
   retention require `orpc.*` namespace wiring from §2; CLI services require SDK namespace.
3. Mount dashboard panels/routes/nav per §4; update `storage/[bucketId]/route.info.ts` tab enum to add
   `'objects'` and `'sweeps'`; add en/de catalog keys only if new nav labels are introduced (no literal
   allowlist entries expected for new TSX).
4. Optional follow-ups: schedule OTLP trace `pruneExpired`; wire real heartbeat notification transport;
   runtime_logs ownership note/possible delegation; live Postgres/MySQL connectivity not exercised.
   Audit-identified medium/low gaps were fixed in feature-owned paths (see §Validation post-audit note);
   remaining operational limits: heartbeat ping throttle is DB-count based 120/min + 500-ping prune
   (not a distributed edge rate limiter), connectors timeout relies on awaited client close after
   bounded outer LIMIT query, object-storage measure lease is renewed per bucket (not mid-bucket).
5. Pre-existing worktree noise to ignore: unbuilt `@deployer/*` dist causes package-local `bun check`
   failures (and existing schema project-deployment specs); ensure primary's normal build/type pipeline
   runs after snippets. No H08 code blocker.

## Commit plan

None — H08 workers and manager never commit or push; primary integrates, validates and commits.
Suggested grouping if useful:

1. **Schema** → migrations 0353–0357 + new schema/spec files + shared schema barrel/ownership snippets
   → `feat(schema): add H08 trace, connector, storage, monitor and retention tables`.
2. **Contracts/protocol** → `packages/contracts/bff/modules/{traces,connectors,monitors,retention}/**`,
   `packages/contracts/runtime/modules/storage-buckets.ts`, BFF storage contract re-export, contract
   barrel snippets, regenerated OpenAPI/SDK/docs → `feat(contracts): add H08 observability and data contracts`.
3. **Runtime** → `apps/api/tier/runtime/src/modules/trace-store/**`,
   `apps/api/tier/runtime/src/modules/deployment/storage/buckets/**`,
   `packages/capabilities/src/s3-client/**` + runtime module snippet →
   `feat(runtime): add OTLP trace ingest and object-storage browser measure`.
4. **BFF** → `apps/api/tier/bff/src/modules/{traces,connectors,monitoring,retention,storage-buckets}/**`
    - bff module snippet → `feat(bff): add H08 trace explorer, connectors, monitors and retention`.
5. **Dashboard/CLI** → `apps/dashboard/src/domains/{traces,connectors,monitoring,retention,storage}/**`,
   storage bucket page/route/tabs, `apps/cli/src/commands/client/{connectors,retention}/**`, CLI
   registration snippets → `feat(dashboard,cli): add H08 observability and data operator surfaces`.
   (Storage usage contract nullable `measuredAt` + sample `truncated` require OpenAPI/SDK regen.)
6. **Docs** → `docs/feature-wave/H08-integration.md` → `docs(feature-wave): record H08 integration handoff`.
