# F07 integration — observability retention, log drains & log explorer

Bundle **F07** of the F-wave roadmap (`docs/feature-wave/F00-roadmap.md`): three features —
retention scope expansion + metric retention controls; runtime/service log drain delivery with
manual flush, paged ledger and error redaction; log explorer project filter, structured search
and server-saved views for logs/audit.

Worktree `/Users/mathis/.local/share/opencode/worktree/fwave`, branch `fwave`. Workers ran on
disjoint paths; nothing was committed or pushed. Other managers' changes in the shared tree
(e.g. `platform-audit.mapper.ts` runbook/secret-rotation rules from F06) were left intact.

## Slots and tables claimed

- Migration **0257** — `packages/schema/migrations/global/20261216001800_0257_retention_scope_expansion/migration.sql`
  (altered existing tables, **no new tables**):
    - `retention_policies` — adds nullable `retention_hours integer` (`> 0` check); extends
      `retention_policies_scope_check` to all eight scopes.
    - `retention_enforcement_runs` — adds `not_checked jsonb NOT NULL DEFAULT '[]'::jsonb`;
      extends scope check; adds `'degraded'` to status check.
- Migration **0258** — **unused** (no migration needed for log drains; no schema table changes).
- Migration **0259** — `packages/schema/migrations/global/20261216002000_0259_saved_view_log_screens/migration.sql`:
    - no table/CHECK change (`saved_views.screen` remains plain text so stale unknown-screen rows
      stay representable and renamable/deletable; contract now names the five screens);
    - adds idempotent index `runtime_logs_service_occurred_id_idx` on
      `runtime_logs (service_id, occurred_at DESC, id DESC)` for explorer keyset ordering
      (mirrored in the `runtimeLogs` Drizzle table in `packages/schema/src/global/runtime/logs.ts`).

No schema barrel or `table-ownership.ts` edit is needed (`retention.ts`, `saved-view.ts`,
`runtime/logs.ts` are already exported). There are no new tables to register.

## What is real

### 1. Retention scope expansion + metric retention controls

- **Schema/contracts**: `RetentionScope` is now `platform_audit | auth_audit | runtime_logs |
metric_samples | metric_rollups | docker_activity | request_events | log_drain_deliveries`;
  legal holds stay audit-only. Contract adds `retentionHours` on policy reads, scope-aware
  update validation (audit/runtime_logs min 7 days; new store scopes min 1 day; `retentionHours`
  1..720 only for `metric_samples`; `maxRows` only `runtime_logs`), `degraded` run status +
  `notChecked: string[]`, additive `POST /audit/retention/enforce-all` returning `{ runs }`, and
  `POST /audit/retention/enforce` accepts optional BFF-owned `scope`. Metric store status
  contract adds `rawRetentionSource`/`rollupRetentionSource` (`policy|environment|default`) and
  `configurationError`.
- **BFF enforcement** (`platform-audit` module): scheduled worker loops the BFF-owned scopes
  (`platform_audit`, `metric_samples`, `metric_rollups`, `docker_activity`, `request_events`,
  `log_drain_deliveries`) via `enforceAll`; `platform_audit` keeps legal-hold/checkpoint/lock
  semantics; the other five delete from their tables using the resolved policy cutoff. A
  disabled policy records `succeeded` with `deleted: 0` (parked). An invalid stored row records
  `failed` with the reason. A missing target table (PG 42P01 or nested relation-missing cause)
  records `degraded` with `notChecked: ['<scope>:<table>']` and an error naming the missing
  table — never a clean success. The manual enforce-all endpoint reports every run including
  failed/degraded outcomes. `auth_audit` stays enforced by identity and `runtime_logs` by the
  runtime collector; the BFF never prunes either trail.
- **Metric retention policy** (`platform-metrics/observability/metric-retention.ts` shared by
  `MetricStoreService` and BFF enforcement): a stored `metric_samples`/`metric_rollups` row wins
  over env; env is fallback only when no row exists (`OBSERVABILITY_RAW_RETENTION_HOURS` default
  48h, `OBSERVABILITY_ROLLUP_RETENTION_DAYS` default 30d); invalid rows report
  `configurationError` and keep the safe default; `metric_samples` prefers `retentionHours` else
  `retentionDays * 24`. `querySeries`, `status`, `maintain` use resolved values; disabled scopes
  park pruning.
- **Dashboard**: the Audit retention panel lists all eight scopes (metric_samples edits hours,
  max rows only runtime_logs), shows degraded/`notChecked` runs honestly, and "Run enforcement
  now" calls the enforce-all endpoint and lists each run (toast is failure/warn when any scope
  failed/degraded). Stored metrics copy shows effective raw/rollup windows plus source and any
  policy configuration error.

### 2. Runtime/service log drain delivery

- **Runtime logs fed into drains**: `RuntimeLogsCollector` calls new
  `insertLogsNew(lines)` (conflict-ignore insert returning only newly persisted lines), maps
  those lines to `LogDrainRecord` (`runtime-log-drain.mapping.ts`; `id=fingerprint`, nullable
  deployment/environment/service/project, phase/step/stage null) and records them through the
  new `RuntimeLogDrainSink` Effect tag wired in `ObservabilityModule` to the exported Nest
  `LogDrainDispatcher`. Replayed overlap lines are not sent twice; sink failure is logged and
  never fails storage/prune.
- **Nullable metadata**: `LogDrainRecord.deploymentId/environment` are nullable; webhook
  emits explicit JSON null, Loki omits absent environment/deployment metadata, OTLP omits
  absent attributes; drain filters handle nullable metadata (a non-null environment filter only
  matches equal non-null environment).
- **Manual flush**: `LogDrainDispatcher.flushNow()` forces due batches regardless of saved
  interval, waits for in-flight deliveries and returns `{ batches, queue, at }` — it never
  claims receiver success. Exposed as `POST /log-drains/flush` in the runtime contract,
  `LogDrainService.flush`, controller procedure (one `accessDelegated` middleware beside auth/role
  guards), BFF forward/controller, dashboard endpoint/hook/button "Flush now" with honest toast
  pointing at the delivery ledger, invalidating list/status/deliveries.
- **Status/UI/hooks**: new `useLogDrainStatus` reads the existing status procedure; page shows
  enabled drain count, queue depth/capacity/dropped, and latest recorded delivery (status,
  drain, time, HTTP code). Copy now states deployment AND service/container logs are forwarded
  and that delivery errors are stored redacted.
- **Fan-out delivery ordering**: manual flush can send partial batches; scheduled cadence
  still respects batch size/flush interval. Delivery ledger stays keyset-paginated
  (`Load older`), receiver failures are recorded `retrying`/`failed`/`dead-letter` with bounded
  redacted errors (never target URL/host/path/query, token or configured header values; sender
  and dispatcher both redact).
- **Header/token clearing**: update `{ headers: null, token: null }` persists nulls and returns
  `headerNames: []`, `tokenConfigured: false` (added spec).

### 3. Log explorer parity

- **Project filter**: `/logs` adds a `project` URL filter and a project selector fed by
  `orpc.projects.list`; project change resets service/deployment. `projectId` flows into
  `useLogExplorer` and saved views. BFF `LogsService.explore` already resolves
  `listProjectServices(projectId)` and forwards `projectId`; a deep-linked service from another
  project is now refused as unresolved when a project filter is active. Specs cover project
  forwarding and cross-project denial.
- **Structured search**: `parseLogSearchQuery` + `matchesParsedLogSearch` exported from the
  runtime logs contract: bare terms and `"quoted phrases"` (case-insensitive message substring),
  `-term` / `-"phrase"` negation, field filters `level:`, `stream:`, `environment:`,
  `deployment:<uuid>`, `project:<uuid>`, `container:<id|name>`; unknown/invalid `key:value` and
  unclosed quote degrade safely to literal terms (parser never throws). `runtimeLogSearchConditions`
  turns parsed input into AND-ed escaped ILIKE/NOT ILIKE + equality conditions and is applied in
  `RuntimeLogsRepository.explore()` inside the `serviceIds` authorization boundary. `page()`
  keeps its literal search. Specs compile the Drizzle SQL and assert terms/negations/fields,
  service/project/deployment/time bounds and 0259 index rationale.
  Dashboard highlights the first positive term (`logHighlightTerm`, skipping negations/filters)
  and the hint documents the grammar.
- **Server-saved views**: `savedViewScreens` now includes `logs` and `audit` with exact allowed
  URL filter keys for both; BFF staleness model/tests cover unknown keys. Logs saved views now
  use the shared `SavedViewControls` against `/saved-views` (`screen: 'logs'`, user scope or
  project scope when a project is filtered), replacing localStorage entirely (old localStorage
  parser/upsert removed; mapping helpers `toLogViewFilters`/`fromLogViewFilters` ignore stale
  keys and report them). Audit page header/filter area gets `SavedViewControls` (`screen:
'audit'`) applying only recognised keys. Services/releases/incidents keep their existing
  non-stale-apply default; logs/audit opt into applying recognised keys with the stale warning
  visible.

## Degraded paths / limits accepted

- **BFF enforce-all scope**: manual enforce-all covers only BFF-owned scopes. `auth_audit` is
  enforced by identity's scheduler and `runtime_logs` by the runtime collector; their policies
  remain editable in the panel and are enforced by their owner schedules, not the BFF button.
- **Docker activity dual policy (F04-owned runtime scheduler)**: `docker_runtime_activities` is
  already pruned by F04's hourly scheduler using `docker_event_log_policies` (Fleet events
  retention panel, default 7 days). F07 adds the persisted `docker_activity` scope + BFF prune
  job; effective retention is the shorter of the two windows until the F04 scheduler is wired to
  `retentionPolicies`/the scopes are reconciled (out of F07 ownership; see snippet 4 below).
- **Request events hard cap**: the runtime requests collector still prunes at its internal
  7-day constant and 20k row cap. The F07 `request_events` policy can shorten that window (BFF
  deletes earlier) but a longer policy cannot be honoured until the runtime collector is wired
  to the stored row (out of F07 ownership; snippet 5). The BFF prune itself is real and
  enforced.
- **Runtime logs**: retention remains runtime-owned via `retention_policies.runtime_logs`
  (existing behavior); the BFF enforce-all does not touch it.
- **Log search scaling**: no extension/trigram index is assumed; structured terms are escaped
  ILIKE within the service/time slice backed by existing + 0259 order index. Very broad terms
  over a long window still scan that slice; no fake index claim.
- **Saved-view screen CHECK**: stays a length bound by design so unknown/stale screens remain
  readable for stale reporting; contract enum enforces the five screens at writes.

## Shared-file integration snippets (NOT applied — primary-owned)

### 1. OpenAPI snapshot / SDK declarations

Regenerate the BFF OpenAPI snapshot after all bundles' contract changes (new
`/audit/retention/enforce-all`, `/log-drains/flush`, changed schemas):

```bash
cd /Users/mathis/.local/share/opencode/worktree/fwave && bun scripts/generate-openapi.ts
```

Then rebuild workspace package declaration outputs in the primary's normal pass
(`@deployer/schema`, `@deployer/runtime-contracts`, `@deployer/bff-contracts` `dist/types` are
stale at this tree). `bun check` currently reports only stale-dist errors for the new exports
(`retentionHours`, `RetentionScope`, `notChecked`, `degraded`, `logDrainFlushContract`,
`ParsedLogSearchQuery`); no tsc/build was run by F07 workers/managers per rules.

### 2. Dashboard i18n literal allowlist — `apps/dashboard/src/i18n/messages/literal-allowlist.ts`

Not edited (shared file with other managers' concurrent changes). Regenerate with
`cd apps/dashboard && bun --bun scripts/regen-literal-allowlist.ts` after all bundles land, or
apply these F07 deltas (each entry has reason
`Residual English copy not yet extracted to the en/de catalogue; extract it, do not add new entries.`):

Remove (stale old copy):

- `apps/dashboard/src/app/(app)/logs/_components/saved-views.tsx`: `Delete view ${view.name}`, `Name`, `No saved view yet. Set the search, filters and window you want, then save them under a name.`, `Save current view`, `Save this view`, `Saved views`, `Saving under an existing name replaces that view.`, `Stores the search, filters and window in this browser.`, `Views`.
- `apps/dashboard/src/app/(app)/logs/page.tsx`: `Levels are inferred from the message text (error/fatal/panic, warn/warning), not a structured severity.`, `Search log lines`.
- `apps/dashboard/src/app/(app)/audit/_components/retention-section.tsx`: `No stored row; the environment fallback is active.`
- `apps/dashboard/src/app/(app)/metrics/_components/stored-metrics.tsx`: `${String(store.data.rawRetentionHours)} h of raw samples and ${String(store.data.rollupRetentionDays)} d of rollups`.
- `apps/dashboard/src/app/(app)/settings/log-drains/_components/delivery-ledger.tsx`: old `One row per batch attempt chain…` (without redaction wording).
- `apps/dashboard/src/app/(app)/settings/log-drains/_components/log-drain-sheet.tsx`: old `Copy deployment logs to an HTTP endpoint. The local log stays the record; this is an extra.`
- `apps/dashboard/src/app/(app)/settings/log-drains/page.tsx`: old header, `Queue`, old queue description.

Add (new copy; exact strings from `scanLiterals`):

- `logs/page.tsx`: `Project`, `Search: level:error "phrase" -term`, `Search: bare words, "quoted phrases", -term exclusions, and field filters (level:error, stream:stderr, environment:production, deployment:<uuid>, project:<uuid>, container:<name|id>). Levels are inferred from the message text (error/fatal/panic, warn/warning), not a structured severity.`
- `audit/_components/retention-section.tsx`: `Hours`, `Last manual enforcement outcomes`, `No stored row; the environment fallback (or default 48 h) is active.`, `No stored row; the environment fallback or documented default is active.`, `Not checked: ${status.lastRun.notChecked.join(', ')}.`, `Run ${String(status.lastRun.id)} could not check every target.`, `The last enforcement run was degraded`, `deleted`, `· blocked`, `· not checked ${run.notChecked.join(', ')}`, `· not checked ${status.lastRun.notChecked.join(', ')}`.
- `metrics/_components/stored-metrics.tsx`: `Metric retention policy needs attention`, `The safe default window is in use until the policy row is fixed.`, `${String(store.data.rawRetentionHours)} h of raw samples (${retentionSourceWords(store.data.rawRetentionSource)}) and ${String(store.data.rollupRetentionDays)} d of rollups (${retentionSourceWords(store.data.rollupRetentionSource)})`.
- `settings/log-drains/page.tsx`: new header, `Flush now`, `Last delivery:`, `Status`, new status description, `drains enabled`, `none yet`, `of`, `· HTTP ${String( latestDelivery.delivery.statusCode )}`.
- `settings/log-drains/_components/delivery-ledger.tsx`: new redacted description.
- `settings/log-drains/_components/log-drain-sheet.tsx`: new deployment+service description.

No en/de catalog keys were added for these feature copies; migrate to keys later if desired.

### 3. Rebuild/format notes

- No schema/contract barrel edits required. `packages/contracts/runtime-app` was untouched by
  F07 (other managers' changes are in the shared tree).
- `docs/feature-wave/F07-integration.md` is this file.

### 4. Optional reconciliation for F04-owned Docker activity scheduler (out of scope)

To make the stored `docker_activity` scope the single policy instead of sharing with
`docker_event_log_policies`, primary can wire `DockerRuntimeActivities.retentionDays` (F04-owned
`apps/api/tier/runtime/src/modules/docker/repositories/runtime/docker-runtime-activities.store.ts`)
to read `retentionPolicies` scope `docker_activity` (fallback `docker_event_log_policies`), or
remove the F07 BFF prune once `PUT /audit/retention` writes the F04 policy row. Not edited here
because F04 owns those files.

### 5. Optional reconciliation for runtime request-events collector (out of scope)

F07 enforces `request_events` in the BFF; to honour windows longer than 7 days, the primary can
wire `RequestsRepository.prune` / `RequestsCollector` (runtime requests module, outside F07
ownership) to read the stored policy row and use its cutoff instead of
`REQUEST_EVENT_RETENTION_DAYS`. Until then the BFF job is authoritative for shortening and the
runtime hard bound remains a ceiling.

## Files changed

Schema/migrations/contracts:

- `packages/schema/src/global/platform/retention.ts`
- `packages/schema/src/global/platform/saved-view.ts` (comment only)
- `packages/schema/src/global/runtime/logs.ts` (0259 index mirror)
- `packages/schema/migrations/global/20261216001800_0257_retention_scope_expansion/migration.sql`
- `packages/schema/migrations/global/20261216002000_0259_saved_view_log_screens/migration.sql`
- `packages/contracts/bff/modules/platform/platform-audit.ts`
- `packages/contracts/bff/modules/platform/platform-metrics.ts`
- `packages/contracts/bff/modules/saved-views.ts`
- `packages/contracts/bff/modules/logs/logs.ts`
- `packages/contracts/bff/modules/logs/log-drains.ts`
- `packages/contracts/runtime/modules/logs.ts`
- `packages/contracts/runtime/modules/log-drains.ts`

Runtime:

- `apps/api/tier/runtime/src/modules/observability/logs.parse.ts`
- `apps/api/tier/runtime/src/modules/observability/logs.ports.ts`
- `apps/api/tier/runtime/src/modules/observability/observability.module.ts`
- `apps/api/tier/runtime/src/modules/observability/repositories/runtime-logs.repository.ts`
- `apps/api/tier/runtime/src/modules/observability/services/runtime-logs-collector.service.ts`
- `apps/api/tier/runtime/src/modules/observability/runtime-log-drain.{mapping,sink}.ts` (+ mapping spec)
- `apps/api/tier/runtime/src/modules/observability/{logs.search,services/runtime-logs-collector.service,repositories/runtime-logs-repository.{insert,explore}}.spec.ts`
- `apps/api/tier/runtime/src/modules/deployment/log-drains/log-drain/**` (types, rules, payloads, batcher, sender, dispatcher, service + specs; new service spec)
- `apps/api/tier/runtime/src/modules/deployment/controllers/log-drain.controller.ts`
- `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` (export `LogDrainDispatcher`)

BFF:

- `apps/api/tier/bff/src/modules/platform-audit/**` (controller, service, enforcement, repository, mapper 1 line, new error, new `retention-scopes.ts`, specs/contract spec)
- `apps/api/tier/bff/src/modules/platform-metrics/**` (resolver `observability/metric-retention.ts` + spec, metric store repository/service + specs, sampler spec)
- `apps/api/tier/bff/src/modules/logs/services/logs.service{,.spec}.ts`
- `apps/api/tier/bff/src/modules/saved-views/saved-views.model.spec.ts`, `services/saved-views.service.spec.ts`
- `apps/api/tier/bff/src/modules/log-drains/{controllers/log-drains.controller.ts,services/log-drains.service{,.spec}.ts}`

Dashboard:

- `apps/dashboard/src/app/(app)/logs/{page.tsx,route.info.ts,_components/saved-views.tsx}`
- `apps/dashboard/src/domains/logs/{model.ts,model.spec.ts,hooks.ts,endpoints.ts}`
- `apps/dashboard/src/app/(app)/audit/{page.tsx,_components/retention-section.tsx}`
- `apps/dashboard/src/domains/platform-audit/{endpoints.ts,hooks.ts,invalidations.ts}`
- `apps/dashboard/src/app/(app)/metrics/_components/stored-metrics.tsx`
- `apps/dashboard/src/domains/platform-metrics/models/observability.model{,.spec}.ts`
- `apps/dashboard/src/domains/saved-views/components/saved-view-controls.tsx`
- `apps/dashboard/src/app/(app)/settings/log-drains/{page.tsx,_components/delivery-ledger.tsx,_components/log-drain-sheet.tsx}`
- `apps/dashboard/src/domains/log-drains/{endpoints.ts,hooks.ts,invalidations.ts}`

## Commands actually run (manager)

- `cd apps/api/tier/runtime && bun --bun vitest run --config vitest.config.mts src/modules/observability/runtime-log-drain.mapping.spec.ts src/modules/observability/logs.search.spec.ts src/modules/observability/logs.spec.ts src/modules/observability/logs.retention.spec.ts src/modules/observability/repositories/runtime-logs-repository.insert.spec.ts src/modules/observability/repositories/runtime-logs-repository.explore.spec.ts src/modules/observability/services/runtime-logs-collector.service.spec.ts src/modules/observability/services/runtime-logs-read.service.spec.ts src/modules/deployment/log-drains/log-drain/log-drain.batcher.spec.ts src/modules/deployment/log-drains/log-drain/log-drain.dispatcher.spec.ts src/modules/deployment/log-drains/log-drain/log-drain.payloads.spec.ts src/modules/deployment/log-drains/log-drain/log-drain.rules.spec.ts src/modules/deployment/log-drains/log-drain/log-drain.sender.spec.ts src/modules/deployment/log-drains/log-drain/log-drain.service.spec.ts src/modules/deployment/repositories/deployment.repository.log-drain.spec.ts src/contract-surface.spec.ts` → **16 files, 89 tests passed**
- `cd apps/api/tier/bff && bun --bun vitest run --config vitest.config.mts src/modules/platform-audit src/modules/platform-metrics src/modules/logs/services/logs.service.spec.ts src/modules/saved-views/saved-views.model.spec.ts src/modules/saved-views/services/saved-views.service.spec.ts src/modules/log-drains/services/log-drains.service.spec.ts` → **26 files, 309 tests passed**
- `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/logs/model.spec.ts src/domains/saved-views/models.spec.ts src/domains/log-drains/model.spec.ts src/domains/platform-audit src/domains/platform-metrics` → **7 files, 72 tests passed**
- `cd packages/schema && bun --bun vitest run --config vitest.config.mts src/global-migrations.spec.ts` → **1 file, 4 tests passed**
- `bun --bun scripts/check-access-requirements.ts` → **OK** (1981 served procedures, 1934 declared, 47 legacy unchanged, ledger untouched)
- `bun --bun scripts/check-contract-errors.ts` → **OK: all 1843 contract procedures declare `.errors()`**
- `bun --bun scripts/check-contract-implementations.ts` → **OK: 1834 procedures across 7 contract packages are implemented**
- `bun --bun scripts/check-dashboard-polling.ts` → **PASS: no new dashboard polling**
- `bun x prettier --check` on all 83 touched TS/TSX files → **All matched files use Prettier code style** (two SQL migrations excluded — prettier has no SQL parser)
- `bun check --no-script --no-follow-imports packages/schema/src/global/platform/retention.ts packages/schema/src/global/platform/saved-view.ts packages/schema/src/global/runtime/logs.ts packages/contracts/bff/modules/platform/platform-audit.ts packages/contracts/bff/modules/platform/platform-metrics.ts packages/contracts/bff/modules/saved-views.ts packages/contracts/bff/modules/logs/logs.ts packages/contracts/bff/modules/logs/log-drains.ts packages/contracts/runtime/modules/logs.ts packages/contracts/runtime/modules/log-drains.ts` → **3 errors in 1 file**, all stale `@deployer/runtime-contracts` `dist/types` missing new `logDrainFlush*` exports (see snippet 1)
- `bun check --no-script --no-follow-imports <BFF platform-audit retention core files + metric-retention/retention-scopes/logs.parse/mapping/sink>` → errors only from stale `@deployer/schema`/`@deployer/runtime-contracts`/`@deployer/bff-contracts` `dist/types` (`retentionHours`, `RetentionScope`, `notChecked`, `degraded`, `ParsedLogSearchQuery`, `BffRetentionScope`); no distinct source-logic error surfaced before package types are rebuilt (see snippet 1)

## Blockers

- Full `bun check` cannot validate the new schema/contract exports until workspace package
  declaration builds are refreshed (no tsc/build allowed in F07). No functional blocker found;
  all targeted tests, access/contract/polling checks and formatting pass.

Commit plan: **none** (workers/managers never commit or push; primary integrates).
