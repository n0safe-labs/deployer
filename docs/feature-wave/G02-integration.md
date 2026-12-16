# G02 integration — observability, metering & health

Bundle **G02** of the G-wave roadmap (`docs/feature-wave/G00-roadmap.md`): structured log emit + queryable structured
fields; persisted log history query + resumable history SSE; app metrics own-series query + scrape descriptor; app
usage/quota consumption + runtime door request metering; app health/readiness report + own health history.

Worktree: `/Users/mathis/.local/share/opencode/worktree/gwave`, branch `gwave`, HEAD `c34e7c23c` (includes F01–F10 +
applied G01 foundation and G07). Nothing committed or pushed. G02-owned files only were edited; primary applies the
shared-file snippets below and regenerates root OpenAPI snapshot / lockfile / CI gates.

## Status

- **Done** for the five G02 runtime-app features (contracts/protocol/SDK, schema migrations, runtime-tier domain routes,
  health-tier domain routes, node-agent runtime door + metering + gateway, BFF usage/health views + pure dashboard
  models, protocol vectors/fake agents, typed refusals, tests). No commits or pushes.
- **Primary follow-ups** remain only where the G-wave split reserves shared root files (schema ownership registry,
  workspace package dependencies, BFF OpenAPI snapshot, literal allowlist if TSX pages are added, lockfile).

## Slots and tables claimed

- **0273** `packages/schema/migrations/global/20261216003400_0273_runtime_logs_structured/migration.sql`
    - Alters `runtime_logs` (Drizzle `packages/schema/src/global/runtime/logs.ts`): adds `fields` jsonb, `traceparent`,
      `trace_id`, `span_id`, `organization_id`, `source` (default `'container'`). Existing container-log rows and
      operator queries keep working (all new columns nullable except `source` with default).
    - Adds keyset/paging indexes `runtime_logs_deployment_occurred_id_idx`,
      `runtime_logs_service_env_occurred_idx`, `runtime_logs_org_service_occurred_idx`, and GIN `runtime_logs_fields_gin_idx`
      (`jsonb_path_ops`).
    - Adds `deployer_notify_runtime_logs_change()` + statement-level trigger `runtime_logs_change_notify` notifying
      `deployer_runtime_logs_changes` (event-driven history SSE; no polling).
- **0274 is reserved and intentionally unused** (no global migration): persisted history query/SSE reuse `runtime_logs`
  rows and the 0273 trigger; cursors are opaque `hist_<base64url([occurredAt, id])>` values computed in the contract
  helper, no table needed.
- **0275 is reserved and intentionally unused** (no metadata table needed): app metrics catalog/series read the
  existing BFF-owned `metric_samples` / `metric_rollups` tables for the workload's own service; scrape descriptors
  reuse the saved service settings (`observability.metrics.*`) through `@deployer/capabilities`.
- **0276** `packages/schema/migrations/global/20261216003600_0276_runtime_usage_samples/migration.sql`
    - `runtime_usage_samples` (Drizzle `packages/schema/src/global/runtime/metering.ts`): `sample_key` unique,
      tenant/service/deployment/environment context, `bucket_start`, `procedure`, `requests`, `mutations`,
      `stream_opens`, `rate_limit_refusals`, `bytes_in`, `bytes_out`, non-negative CHECKs and org/service/deployment
      bucket indexes. Node-agent flushes absolute per-minute counters under deterministic sample keys so retries
      upsert (no double counting).
- **0277** `packages/schema/migrations/global/20261216003700_0277_runtime_health_reports/migration.sql`
    - `runtime_health_reports` (Drizzle `packages/schema/src/global/health/health.ts`): tenant/service/deployment/
      environment context, `runner`, `liveness`, `readiness`, `previous_readiness`, `transition`, `components` jsonb
      array, `dependencies` jsonb array, `details`, `reported_at`, `received_at`, state/array CHECKs and org/service/
      environment indexes. Transition history is persisted per report; the health tier still reads latest probe rows
      from `health_checks` and reports honest `unknown`/`none` when neither exists.
- **Unused reserved slots:** 0274, 0275 (no migration folders created).
- Ownership registry needs (primary applies, exact lines below): `runtime_health_reports → health` (shared reader
  `bff`), `runtime_usage_samples → runtime` (shared reader `bff`); `metric_samples`/`metric_rollups` gain shared
  reader `runtime` (writer stays `bff`); existing `runtime_logs` / `metering_samples` / `health_checks` ownership
  unchanged.

## Shared-file snippets (primary applies)

### 1. Schema ownership (`packages/schema/src/ownership/table-ownership.ts`)

In `TABLE_OWNERSHIP`:

```ts
// G02: runtime app usage samples (runtime is sole writer; BFF reads the usage view).
runtime_usage_samples: 'runtime',
// G02: runtime app health/readiness reports (health is sole writer; BFF reads history).
runtime_health_reports: 'health',
```

In `SHARED_TABLES` (add these entries):

```ts
{
    table: 'runtime_usage_samples',
    writer: 'runtime',
    readers: ['bff'],
    reason: 'G02: the runtime domain records node-agent door usage counters; the BFF reads them to render the org-scoped app usage/quota view without ever writing.',
},
{
    table: 'runtime_health_reports',
    writer: 'health',
    readers: ['bff'],
    reason: 'G02: the health tier records workload liveness/readiness reports and history; the BFF reads them for the app health history view and never writes.',
},
{
    table: 'metric_samples',
    writer: 'bff',
    readers: ['runtime'],
    reason: 'G02: the runtime app metrics route reads the platform metric samples for the workload own service; the BFF sampler remains the only writer and operator metric queries are unchanged.',
},
{
    table: 'metric_rollups',
    writer: 'bff',
    readers: ['runtime'],
    reason: 'G02: the runtime app metrics series route reads platform metric rollups for the workload own service; the BFF rollup builder remains the only writer.',
},
```

### 2. Root OpenAPI snapshot / BFF contract snapshot

- Regenerate BFF OpenAPI snapshot (`bun --bun scripts/generate-openapi.ts`) because `runtimeAppContract` gained
  `usage.get` (`GET /runtime-app/usage`) and `health.history` (`GET /runtime-app/health/history`) procedures
  (rooted in `packages/contracts/bff/modules/runtime-app/index.ts`, already mounted through G01's
  `bffContract.runtimeApp` and `export * from './modules/runtime-app'` — no barrel edit needed).
- Public runtime protocol artifacts `protocol/openapi.json`, `protocol/schema/*.json` (38 files + manifest),
  `packages/runtime-sdk/API.md` are already regenerated by G02 scripts and drift-clean.

### 3. Workspace package dependencies / lockfile

- `package.json` / `bun.lock` untouched. The BFF usage/health module imports only `@deployer/bff-contracts/modules/runtime-app`,
  `@deployer/schema/global/*` and `@deployer/shared` (already declared in `apps/api/tier/bff/package.json`); no new
  dependency entries are required. `apps/api/tier/{runtime,health}/package.json` already declare
  `@deployer/runtime-app-contracts`/`@deployer/schema`; no new packages added.

### 4. Dashboard

- Dashboard changes are pure `.ts` models/hooks/endpoints only (`domains/usage/{app-usage.model.ts,endpoints.ts,hooks.ts}`
  and new `domains/health/{model.ts,endpoints.ts,hooks.ts}`) plus specs. No `.tsx` copy was added, so no literal
  allowlist change is required. Primary may wire the new usage-quota and health-history sections into the existing
  `settings/usage` and `platform-health` pages (no nav/route registry change is needed; the endpoints are
  `orpc.runtimeApp.usage.get` and `orpc.runtimeApp.health.history`).

### 5. BFF module registration

- No root module edit needed: `RuntimeAppModule` is already registered in `apps/api/tier/bff/src/bff.module.ts`
  (G01 snippet), and G02 added the usage/health controllers/services/repositories to that same module. Root app
  modules for runtime/health (`RuntimeAppRouteModule`, `HealthRuntimeAppRouteModule`) and node-agent
  `RuntimeTransportModule` are also already wired.

### 6. Node-agent runtime transport

- `apps/api/tier/node-agent/src/transport/runtime-transport.module.ts` was updated in place to compose the `metrics`,
  `usage`, `health` routers and the new log procedures, register the new services/meter, and wrap the quota provider
  with the usage metering decorator (`meterRuntimeQuota`, preserving the bound `release` method). Node-agent keeps no
  root-module edit.
- `packages/effect/unix/**` untouched (no transport hook needed; metering rides the node-agent services/provider).

## Feature summaries

### 1. Structured log emit + queryable structured fields (0273)

- Contract: `POST /v1/logs/emit` (`runtimeLogsEmitContract`, feature `logs`, scope `logs.write`, mutation) — batched
  JSON lines (1..1000) with `level` (`debug|info|warn|error`), `stream`, `message`, structured `fields`, optional
  `traceId`/`spanId`/`at`/`traceparent`; per-line message 16 KiB, fields 16 KiB, batch 256 KiB; service/deployment/
  environment/organization/context derived strictly from the verified workload principal.
- Node-agent: scope/feature gate -> body validation/size limits (400 `INVALID_ARGUMENT` / 413 `PAYLOAD_TOO_LARGE`
  mapped to wire 413 `RESOURCE_EXHAUSTED` reason `payload_too_large`) -> server-side `Idempotency-Key` replay/conflict
  (400 invalid key, 409 `idempotency_conflict`, 503 store unavailable) -> transport quota (429 `RESOURCE_EXHAUSTED`
  `TOO_MANY_REQUESTS`/`QUOTA_EXCEEDED`) -> mutation audit admission/outcome (`action: logs.emit`, traceparent) ->
  domain runtime gateway call (`POST /app/v1/runtime/logs/emit`).
- Domain runtime: redacts secret-like keys and credential assignments in message/fields before persistence; derives
  deterministic fingerprint (sha256) for conflict-ignoring insert (`duplicates` count); stores `organization_id` from
  claims, `source: 'emit'`, nullable trace columns; returns `{accepted, duplicates, firstId, lastId, receivedAt}`;
  store failure -> 503 `UNAVAILABLE` `store_unavailable`.
- SDK `logs.emit(input, options)`.
- Vectors: `unary-logs-emit`, `unary-logs-emit-malformed`, `auth-logs-emit-missing-scope`.

### 2. Persisted log history query + resumable history SSE (0274 reserved)

- Contracts: `GET /v1/logs/history` (`runtimeLogsHistoryContract`, scope `logs.read`) with `cursor`/`limit`/`since`/
  `until`/`level`/`stream`/`text`/`fields` (JSON object exact-match subtree filter), returns `{lines, nextCursor,
truncated, retentionFrom, generatedAt}`; `GET /v1/logs/history/stream` (`runtimeLogsHistoryStreamContract`, SSE,
  scope `logs.read`) with `after`/`tail`/filters for resumable history replay and history→live handoff. Scope is
  strictly the principal's `serviceId`/`deploymentId`/`environment` (+ org-null or own-org rows for collector rows);
  no caller-supplied service/deployment.
- Opaque cursor helpers `encodeRuntimeLogHistoryCursor`/`decodeRuntimeLogHistoryCursor` in the contract package;
  malformed cursor -> 400 `INVALID_ARGUMENT` reason `invalid_cursor`; cursor older than effective retention ->
  412 `FAILED_PRECONDITION` reason `cursor_expired`.
- Domain runtime: reads effective `runtime_logs` retention policy/env; forward keyset paging `(occurred_at, id)` with
  since/until/level/stream/text/fields filters; event-driven history SSE (LISTEN `deployer_runtime_logs_changes`, no
  polling) with clean cancellation.
- Node-agent: history delegates to domain; `logs.historyStream` replays persisted history via bounded pages then
  hands off to the node's live engine log stream (mapped to history line shape; live lines skipped when a structured
  fields filter is active; Docker unavailable ends cleanly after replay; cancellation closes iterators; slow consumer
  is pull-based). SDK `logs.history`, `logs.historyStream`, `logs.resume` (alias with cursor).
- Vectors: `unary-logs-history`, `unary-logs-history-invalid-cursor`, `unary-logs-history-expired-cursor`,
  `sse-logs-history-stream`, `sse-logs-history-handoff` (history `hist_2`,`hist_3` → live `hist_4`).

### 3. App metrics own-series query + scrape descriptor (0275 reserved)

- Contracts: `GET /v1/metrics` catalog, `GET /v1/metrics/series` (`metric`, `range` `1h|6h|24h|7d|30d`, optional
  `stepSeconds`, `from`, `to`, `labels` JSON object), `GET /v1/metrics/scrape`; feature `metrics`, scope
  `metrics.read`. Catalog/series echo the principal's service/deployment/environment; rows are scoped to the own
  service (`serviceId`), labels filter is exact-match JSON subtree. Raw `metric_samples` aggregated on the requested
  step when in raw window, rollup `metric_rollups` fallback; empty range -> `source:'none'`, `coverage:'none'`,
  `sampleCount: 0`, `points: []` (never zero-filled); unknown metric (never catalogued for service) -> 404 `NOT_FOUND`
  reason `unknown_metric`; invalid labels/range -> 400.
- Scrape descriptor: reuses saved `observability.metrics.*` settings via `@deployer/capabilities` `scrapeDescriptor`;
  missing/disabled/invalid config -> 412 `FAILED_PRECONDITION` reason `scrape_unconfigured` (details preserve the
  descriptor refusal reason). Runtime app route `GET /app/v1/runtime/metrics/scrape`; existing operator scrape contract
  `/observability/scrape` and BFF platform-metrics series/catalog are unchanged (runtime app reads the same metric
  tables as a declared shared reader).
- SDK `metrics.catalog`, `metrics.series` (accepts `labels` object or JSON string), `metrics.scrape`.
- Vectors: `unary-metrics-catalog`, `unary-metrics-series`, `unary-metrics-series-empty`,
  `unary-metrics-series-unknown`, `unary-metrics-scrape`, `unary-metrics-scrape-unconfigured`.

### 4. App usage/quota consumption + runtime door request metering (0276)

- Contracts: `GET /v1/usage` (`range` `1h|24h|7d|30d`, default `24h`) returns 60-second buckets, totals, sampleCount
  and `quota` (defaults from `RUNTIME_USAGE_QUOTA_DEFAULTS`, source `runtime_defaults`, `used`/`remaining` for request
  and mutation windows); no samples -> `series: []`, `totals: null`, `sampleCount: 0`, `used`/`remaining` null (never
  fabricated zero). Feature `usage`, scope `usage.read`. Designated scope source: `runtime_defaults` (node-agent
  quota defaults exist in `RuntimeQuotaService`; no persisted capability/policy quota yet — noted as degraded path).
  The runtime app route has no BFF policy-quota table; cap source is the node-agent default, echoed verbatim.
- Node-agent metering: `RuntimeUsageMeter` batches counters per workload/minute (requests, mutations, stream opens,
  rate-limit refusals, bytes in/out); `RuntimeQuotaService` is wrapped with `meterRuntimeQuota` so admitted requests,
  mutation/stream/request failures and rate-limit refusals are counted through the transport's existing quota port
  (bound `release` preserved); controller sync byte counters record body/response sizes; flush is event-driven
  (threshold/time or explicit before `GET /api/v1/usage`, no timer loop), sends absolute samples under deterministic
  sample keys via node-signed assertion (`POST /app/v1/runtime/usage/record`), retries keep pending; domain upserts
  by unique `sample_key` (idempotent, no double counting). `GET /api/v1/usage` flushes first then merges domain read
  with computed quota used/remaining (null when `sampleCount=0`); domain/store failure -> 503
  `usage_store_unavailable`/`domain_unavailable`.
- BFF: `runtimeApp.usage.get` (`GET /runtime-app/usage?range&projectId&serviceId`) tenant-scoped via
  `currentOrganizationId()`, aggregates `runtime_usage_samples` by bucket, defense-in-depth org filter, null totals
  and null quota on empty store; typed `RuntimeAppUsageUnavailableError` (standard domain error `dependency_missing`,
  HTTP 424) on store failure; cross-tenant rows filtered.
- Dashboard: pure `domains/usage/app-usage.model.ts` + spec (`appUsageHasData`, `appUsageFigures`, `quotaView` with
  null-safe not-reported/exhausted semantics), `runtimeUsageGet` endpoint + `useRuntimeAppUsage` hook.
- SDK `usage.get`.
- Vectors: `unary-usage-get`, `unary-usage-no-samples`.

### 5. App health/readiness report + own health history (0277)

- Contracts: `GET /v1/health` (`limit`, `cursor`) -> own history page `{serviceId, deploymentId, environment, state,
source, latestReport, latestProbe, reports, nextCursor, truncated, generatedAt}`; `POST /v1/health/report` body
  `{runner, reportedAt?, components[], details?}` with feature `health`, scopes `health.read`/`health.report`
  (mutation). Supported runners `node-agent|process|container`; components ≤32, deps/component ≤32, details ≤16 KiB,
  report ≤64 KiB; dependencies deduped by name (last wins). Readiness: any component `not_ready` or unhealthy
  dependency -> `not_ready`; any degraded/unknown component or unknown dependency -> `degraded`; else `ready`.
  Liveness: all alive -> `alive`; any dead -> `dead`; else `unknown`. Transitions `first`/`changed`/`unchanged`
  persisted against the previous report's readiness for the same tenant/service/deployment/environment.
- Health tier domain routes (`/app/v1/health/report` POST, `/app/v1/health/history` GET, audience `health`) insert
  and page `runtime_health_reports` with claims tenant context; history merges latest probe row from `health_checks`
  (service + environment) and reports; missing probe and report -> `state: 'unknown'`, `source: 'none'`,
  `latestProbe: {status:'unknown', checkedAt:null, source:'none'}` (never green); malformed cursor 400
  `invalid_cursor`; unsupported runner 412 `unsupported_runner`; oversize 413 `PAYLOAD_TOO_LARGE`; store failure 503
  `domain_unavailable`.
- Node-agent: `health.report` runs scope/feature gate, local runner/size validation (412 `unsupported_runner`, 413
  `payload_too_large`), server-side idempotency, quota, audit, gateway POST to health audience; `health.get` maps
  gateway errors and returns the page. SDK `health.get`, `health.report`.
- BFF: `runtimeApp.health.history` (`GET /runtime-app/health/history?serviceId&deploymentId&environment&limit`)
  tenant-scoped, verifies service belongs to caller organization (404 typed `RuntimeAppHealthServiceNotFoundError`),
  merges reports + latest probe honestly; typed store failure `RuntimeAppHealthUnavailableError` (standard
  dependency error). Dashboard pure `domains/health/model.ts` + spec (`healthHistoryRows`, `healthVerdict` with
  `healthy` true only when state `ready` and source not `none`; missing evidence stays honest unknown) +
  `orpc.runtimeApp.health.history` endpoint/hook.
- Vectors: `unary-health-get`, `unary-health-report`, `unary-health-report-unsupported-runner`.

## New procedures / features / scopes

- **Features added to registry/served features:** `metrics`, `usage`, `health` (plus existing `logs`).
- **Scopes added to token catalogue/policy vocabulary:** `logs.write`, `metrics.read`, `usage.read`, `health.read`,
  `health.report`.
- **Runtime procedures added** (`packages/contracts/runtime-app/modules/meta/protocol.ts` registry; all `servedBy:
runtime`): `logs.emit`, `logs.history`, `logs.historyStream`, `metrics.catalog`, `metrics.series`, `metrics.scrape`,
  `usage.get`, `health.get`, `health.report` (9 new procedures; 22 total).
- **Domain app procedures added:** `/app/v1/runtime/{logs/emit,logs/history,logs/history/stream,metrics,
metrics/series,metrics/scrape,usage/record,usage}` (8) and `/app/v1/health/{report,history}` (2).
- **BFF procedures added:** `runtimeApp.usage.get`, `runtimeApp.health.history` (2).
- **Protocol vectors:** 19 new files (→ 89 total), covering unary/error/auth/sse categories; conformance 89/89 pass.
- **JSON Schema artifacts:** 21 new schemas + manifest (38 schema files total) plus regenerated OpenAPI (all new
  `/api/v1/...` and SSE paths).

## Typed refusals / degraded paths

- Logs emit/history: malformed body/filters 400 `INVALID_ARGUMENT`; oversize line/batch 413 `PAYLOAD_TOO_LARGE` →
  wire 413 `RESOURCE_EXHAUSTED` reason `payload_too_large`; rate/mutation quotas 429 `RESOURCE_EXHAUSTED`
  (`TOO_MANY_REQUESTS`/`QUOTA_EXCEEDED`) with `retry-after`; idempotency invalid key 400 `invalid_idempotency_key`,
  conflict 409 `idempotency_conflict`/`idempotency_in_progress`, store down 503 `idempotency_store_unavailable`;
  malformed cursor 400 `invalid_cursor`; expired cursor 412 `cursor_expired`; history/emit store down 503
  `UNAVAILABLE` (`store_unavailable`/`domain_unavailable`); cross-tenant rows never returned.
- Metrics: unknown metric 404 `unknown_metric`; empty window/range `source:'none'`, no fabricated zero; invalid
  labels/range 400; missing/disabled/invalid scrape config 412 `scrape_unconfigured` (details carry descriptor
  refusal reason); domain unavailable 503.
- Usage: no samples -> null totals/used/remaining (`sampleCount: 0`); store/domain down 503
  (`RuntimeUsageStoreUnavailableError` reason `usage_store_unavailable`, mapped to wire 503 `UNAVAILABLE`; BFF
  `RuntimeAppUsageUnavailableError` standard domain error HTTP 424); invalid range 400.
- Health: unsupported runner 412 `unsupported_runner`; oversize 413 `payload_too_large`; malformed cursor 400
  `invalid_cursor`; store failure 503 `domain_unavailable` / BFF 424; missing probe/report -> unknown/none (never
  healthy); foreign service 404 in BFF.
- External dependency absent / degraded: usage quota source is the node-agent default (`runtime_defaults`), not a
  persisted per-tenant quota table — clear source reported in API/dashboard; live tail on history SSE degrades to
  clean end when the local Docker engine is unavailable; app metrics depend on the BFF sampler's `metric_samples` /
  `metric_rollups` rows (no data means empty/no-data, not zero).

## Tests run / results (scoped; no tsc/build/lint/install)

- `packages/contracts/runtime-app`: `bun --bun vitest run` — 7 files, 60 tests passed.
- `packages/contracts/runtime-protocol`: `bun --bun vitest run` — 5 files, 34 tests passed; `scripts/check-drift.ts`
  — in sync; `scripts/conformance.ts --fake-agent --json` — 89/89 pass, exit 0.
- `packages/runtime-sdk`: `bun --bun vitest run` — 10 files, 119 tests passed; `generate-api-reference.ts --check`
  exit 0.
- `packages/schema`: `bun --bun vitest run src/global/runtime/logs-structured-migration.spec.ts
src/global/runtime/usage-samples-migration.spec.ts src/global/health/health-reports-migration.spec.ts
src/global-migrations.spec.ts` — 4 files, 20 tests passed.
- `apps/api/tier/runtime`: `bun --bun vitest run src/modules/runtime-app
src/modules/deployment/services/workload-token/workload-token.spec.ts
src/modules/deployment/services/workload-token/workload-token.service.spec.ts` — 8 files, 90 tests passed
  (includes observability/redaction/limits/cursor/history SSE/metrics/usage domain route specs).
- `apps/api/tier/health`: `bun --bun vitest run src/modules/runtime-app` — 4 files, 71 tests passed.
- `apps/api/tier/bff`: `bun --bun vitest run --config vitest.config.mts src/modules/runtime-app` — 5 files, 39
  tests passed.
- `apps/dashboard`: `bun --bun vitest run --config vitest.config.mts src/domains/usage src/domains/health` — 3
  files, 58 tests passed.
- `apps/api/tier/node-agent`: targeted G01+new specs (`runtime-foundation.spec.ts`, `runtime-transport.spec.ts`,
  runtime services/controllers/quota/idempotency/audit/gateway/usage meter/health/metrics/logs specs) with
  `--hookTimeout=60000` — 26 files, 239 tests passed. Real Unix-socket integration covers logs.emit
  idempotency/validation/413/audit, mutation-quota 429 + denied audit, usage flush + quota used/remaining, health
  report/history + 412 unsupported runner, metrics catalog/series/scrape + 412, logs history + SSE replay + malformed
  cursor.
- No `tsc`/builds/installs/lint were run. Prettier was run only on touched files.

## Blockers / primary follow-ups

- Primary applies the ownership registry snippets above (new `runtime_usage_samples`/`runtime_health_reports` entries
  and shared reader entries for `bff`/`runtime`; `table-ownership.spec.ts` currently fails until the two new tables
  are claimed — pre-existing G06/G07 entries are also pending per G01 doc).
- Primary regenerates the BFF OpenAPI snapshot for the two new `runtimeApp` BFF procedures; no BFF barrel change is
  needed. Dashboard has pure models/hooks/endpoints only; page TSX wiring for usage-quota and health-history views is
  a product follow-up (no route/nav registry change required).
- Local Postgres migrations are not applied in this worktree (static migration + Drizzle metadata specs only, per
  G01 precedent); LISTEN/NOTIFY live behavior is exercised through fakes/unit specs and pure SQL/trigger assertions.
- Local type-check caveat: workspace packages resolve via ignored prebuilt `dist` artifacts; new source-only schema
  exports (`runtimeUsageSamples`, `runtimeHealthReports`, `runtime_logs` columns) appear stale until primary rebuilds
  packages after `bun install`. Targeted Vitest resolves source and passed.
- `runtime-transport.spec.ts` feature-list expectation and `runtime-foundation.spec.ts` scopes/features/stub routes
  were updated for the new procedures (in G02-owned node-agent runtime/transport test files).

## Commit plan

None from workers/manager (per G-wave rules, primary integrates and commits). Suggested grouping:

1. **Schema migrations** → `packages/schema/migrations/global/20261216003400_0273_runtime_logs_structured/**`,
   `20261216003600_0276_runtime_usage_samples/**`, `20261216003700_0277_runtime_health_reports/**`,
   `packages/schema/src/global/runtime/{logs.ts,metering.ts,logs-structured-migration.spec.ts,usage-samples-migration.spec.ts}`,
   `packages/schema/src/global/health/{health.ts,health-reports-migration.spec.ts}` → `feat(runtime): add G02 log
fields, usage samples and health report tables`.
2. **Contracts / protocol / SDK** → `packages/contracts/runtime-app/**`, `packages/contracts/runtime-protocol/**`,
   `packages/runtime-sdk/**`, `protocol/**`, `docs/protocol/runtime-v1.md` → `feat(runtime): add G02 observability,
metering and health protocol procedures and SDK`.
3. **Runtime & health domain routes** → `apps/api/tier/runtime/src/modules/runtime-app/**`,
   `apps/api/tier/health/src/modules/runtime-app/**` → `feat(runtime): serve app logs, metrics, usage and health
domain routes`.
4. **Node-agent runtime door** → `apps/api/tier/node-agent/src/**` → `feat(runtime): add G02 runtime door procedures,
request metering and gateway calls`.
5. **BFF & dashboard views** → `packages/contracts/bff/modules/runtime-app/index.ts`,
   `apps/api/tier/bff/src/modules/runtime-app/**`, `apps/dashboard/src/domains/{usage,health}/**` →
   `feat(runtime): add app usage/quota and health history BFF/dashboard models`.
6. **Integration doc + ownership snippet** → `docs/feature-wave/G02-integration.md`,
   `packages/schema/src/ownership/table-ownership.ts` → `docs(runtime): record G02 integration follow-ups`.
