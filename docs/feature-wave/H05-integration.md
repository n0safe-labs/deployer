# H05 — Observability, config durability & event streams: integration handoff

Bundle **H05** of the H-wave (`docs/feature-wave/H00-roadmap.md`): live workload logs
debug/text/fields tail; app metric emit/stream + scrape-config self-service; scheduled metric
history/rollups/prune + K8s/Nomad log/metric collectors; app log emit→log-drain delivery +
multi-source access-log adapters; durable config/flags watch history + typed conditional headers

- batch flag evaluation.

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, base `363c03050`.
No manager or worker commits or pushes. H01–H04 and H06–H10 work in the tree is preserved.

## Status

**Done** in tree for all five features (persisted state, typed refusals, idempotency, quota/rate
limits, audit, tenant isolation, protocol vectors/fake-agent/SDK, targeted tests). No
manager/worker committed or pushed. Primary applies the shared barrel/ownership/env/literal
snippets below, regenerates BFF OpenAPI/SDK artifacts, and integrates/commits.

## Slots, tables and migrations

H05 owns slots **0338–0342** (`20261216013900`–`20261216014300`).

| Slot | Migration                                            | Change                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0338 | `20261216013900_0338_runtime_app_metrics`            | New `runtime_app_metric_emit_requests` (idempotency/fingerprint/response ledger), `runtime_app_scrape_configs` (per-org/service scrape config, reference-only `auth_secret_ref`, optimistic version). Adds `notify_service_metric_samples_changes()` trigger/function and LISTEN channel `deployer_service_metric_samples_changes`, plus `service_metric_samples_emit_scope_observed_idx`. Drizzle `runtime-app-h05-metrics.ts`. |
| 0339 | `20261216014000_0339_metric_history_collectors`      | New `runtime_metric_history_state` (singleton lease/checkpoint, seeded `metric-history`), `runtime_metric_history_runs`, `runtime_collector_state` (per-collector lease/cursor/refusal), `runtime_collector_runs` (run ledger/counts/refusal). Drizzle `runtime-app-h05-collectors.ts`.                                                                                                                                          |
| 0340 | `20261216014100_0340_runtime_app_access_log_sources` | `request_events` gains `source text NOT NULL DEFAULT 'traefik'` + `request_events_source_occurred_idx`; new `runtime_app_log_drain_state`, `runtime_app_log_drain_runs`, `runtime_access_log_source_state`, `runtime_access_log_source_runs`. Drizzle `runtime-app-h05-access-log.ts` + `request-events.ts` mirror.                                                                                                              |
| 0341 | `20261216014200_0341_runtime_app_watch_history`      | New `runtime_app_watch_heads`, `runtime_app_watch_events`, `runtime_app_watch_cursors` (durable config/flags watch history + server-issued opaque cursors). Drizzle `runtime-app-h05-watch.ts`.                                                                                                                                                                                                                                  |
| 0342 | unused / reserved                                    | No schema needed; record unused.                                                                                                                                                                                                                                                                                                                                                                                                 |

Migration specs: `packages/schema/src/global/runtime/runtime-app-h05-{metrics,collectors,access-log,watch}-migrations.spec.ts`
(idempotent SQL, Drizzle parity, checks/indexes, no plaintext secret columns).

## Features and API surface

### Feature 1 — Live workload logs debug/text/fields tail

- New contracts in `packages/contracts/runtime-app/modules/logs`: `runtimeLogsTailContract` (router key
  `runtimeLogsContract.tail`), GET `/v1/logs/tail` SSE (`eventIterator(runtimeLogTailEventSchema)`),
  feature `logs`, scope `logs.read`, servedBy `agent`, stream.
- Query `runtimeLogTailQuerySchema`: `mode: text|structured|json|fields` (default structured),
  `level: trace|debug|info|warn|error|fatal`, `stream`, `text` grep (1..512), `fields` dotted selectors
  (max 32, 128/path, 2048 total), `after` cursor, `since`/`until`, `tail` 0..5000 default 200,
  `follow` default true, `maxBuffer` 1..10000.
- Events discriminated union: `line` (`id`, `cursor` `tail_…`, `at`, container identity, `source`,
  `stream`, `level`, `format`, `text?`, `message?`, `fields?`, `truncated?`), `error`
  (`log_source_unavailable|log_stream_failed|cursor_expired|cursor_invalid|backpressure` + details),
  `end` (`completed|until_reached|source_closed|cancelled|backpressure` + cursor).
- Node-agent: `runtime-log-tail.{rules,source,service}.ts` + `RuntimeH05LogsController`.
  Real Docker live source (deployment-label containers, `containerLogs` follow/tail/since/timestamps,
  cancellation propagation); real bounded local-file tail when `RUNTIME_LOG_TAIL_SOURCE=local-file`
    - `RUNTIME_LOG_TAIL_LOCAL_FILE`; `kubernetes`/`nomad` source modes refuse typed
      `log_source_unavailable` naming `kubernetes-api`/`nomad-api` + manual path. JSON line parsing
      (malformed stays raw, no throw), recursive secret-key/JWT/Bearer/Basic/assignment redaction,
      dotted/indexed field projection, bounded ring (default 1000) with drop-oldest→typed
      `backpressure` error+end, cursor resume scoped to deployment, mid-stream typed errors + audit via
      `RuntimeAuditService`/injected sink.
- Tests: contracts `modules/logs/tail.spec.ts`; node-agent `runtime-log-tail.{rules,service}.spec.ts`,
  `runtime-h05-logs.controller.spec.ts`.

### Feature 2 — App metric emit/stream + scrape-config self-service

- Contracts `modules/metrics`: `runtimeMetricsContract.{emit,stream,scrapeConfig.{get,set,delete}}`
    - `registry.ts` (`METRICS_H05_PROCEDURE_REGISTRY_ADDITIONS`), `domain.ts` (domain app contracts).
      New scope `metrics.write`.
    * `metrics.emit` POST `/v1/metrics/emit` (mutation) — points 1..500 `{name,kind,value,labels?,at?}`;
      name regex, labels ≤32 keys/64/256, finite value ≤1e15, kind gauge|counter, timestamp skew
      future ≤5m / past ≤24h, body ≤256KiB; result accepted/duplicates/rejected/firstAt/lastAt/sampleIds.
    * `metrics.stream` GET `/v1/metrics/stream` SSE — `metric?`, `labels?`, `after?`, `tail?`,
      `follow?`, `mode raw|histogram`, `bucketSeconds?`, `since?`, `until?`; sample/histogram/error/end.
    * `metrics.scrapeConfig.get` GET, `.set` POST, `.delete` DELETE `/v1/metrics/scrape-config` —
      config view `{configured,enabled,path,port,scheme,intervalSeconds,timeoutMs,labels,
authSecretConfigured,authSecretRefMasked,version,updatedAt,source,applied,provider}`; set validates
      path/port/scheme/interval/timeout/labels, optimistic version 409, auth secret ref write-only
      (stored reference only, masked `****<last4>`, never raw/audited), provider honest refusal
      `scrape_provider_unavailable` dependency `metrics-scraper` + manual path (injectable
      `RuntimeAppScrapeProviderPort` success path tested).
- Runtime-tier `runtime-app.h05-metrics.{rules,repository,service,controller,providers}.ts`:
  emit persists into runtime-owned `service_metric_samples` (`source='service'`, tenant from claims,
  onConflictDoNothing dedupe, 48h retention env, idempotency replay/conflict in
  `runtime_app_metric_emit_requests`, rate 120 emits/min + 50k points/hour env → 429
  `metrics_emit_rate_limited`, bounded audit `metrics.emit` without label values); stream replays
  persisted samples then LISTEN on `deployer_service_metric_samples_changes` (event-driven wake,
  bounded backpressure error, cancel closes listener once, typed error+end, histogram bucketing);
  scrape config CRUD + audit + provider port.
- Node-agent `RuntimeH05MetricsController` + service + `RuntimeH05MetricsDomainPort` (idempotency
  wrapper on mutations, scope/feature gate). Runtime-app + node-agent modules wired in tree.
- Tests: contracts `h05-metrics.spec.ts`; schema migration spec; runtime
  `runtime-app.h05-metrics.{service,controller}.spec.ts`; node-agent controller/service specs.

### Feature 3 — Scheduled metric history/rollups/prune + K8s/Nomad collectors

- New contracts module `packages/contracts/runtime-app/modules/collectors` (exported root):
  `runtimeMetricsCollectorsContract.{list,run}` (`metrics.collectors.list` GET
  `/v1/metrics/collectors` scope `metrics.read`; `metrics.collectors.run` POST
  `/v1/metrics/collectors/{collectorId}/run` scope `metrics.write`, mutation); domain contracts
  `/app/v1/runtime/metrics/collectors` + `/…/{collectorId}/run`.
- Metric history scheduler: `MetricHistoryService` extended with lease CAS on
  `runtime_metric_history_state`, run ledger (`runtime_metric_history_runs`, statuses
  succeeded|partial|failed|skipped|refused, honest counts/errors), checkpoint/resume, env retention
  overrides, bounded batches; new `MetricHistoryWorker` sleep-first `ServiceLifecycle` (disabled env
  no-op, injected clock/workerId/ticks) wired in `ObservabilityModule`.
- K8s/Nomad collectors under `observability/collectors/`:
    - K8s: additive `KubernetesApiClient` `pods` kind + `listPodMetrics` (`metrics.k8s.io/v1beta1`);
      log collector uses pod list + `getPodLogs`; metrics collector parses CPU millicores/memory bytes,
      timestamps/staleness, labels→tenant via `services` table (unknown/cross-tenant skipped), writes
      `runtime_logs` (`source='kubernetes'`) / `service_metric_samples` (`source='service'` +
      provider/node/pod labels), dedupe, persisted state/run ledger/lease/checkpoint.
    - Nomad: additive `NomadApiClient` `listJobs`, `getAllocationLogs`, `getAllocationStats`, `/v1/metrics`;
      real fetch adapters, logs→`runtime_logs` (`source='nomad'`), stats→`service_metric_samples`,
      tenant mapping/staleness/dedupe, state/run ledger/lease.
    - Missing config refused typed `collector_dependency_missing` (412) naming
      `kubernetes-cluster|kubernetes-cluster-credentials|kubernetes-namespace` or
      `NOMAD_ADDR|NOMAD_TOKEN|nomad-config` + manual path, persisted as refused run; lease conflict
      409 `collector_lease_conflict`; upstream failure 503 `collector_upstream_failed` retryable;
      partial counts honest; no fabricated metrics/logs.
    - `RuntimeMetricCollectorsWorker` sleep-first lifecycle wired in `ObservabilityModule`.
- Runtime-app `runtime-app.h05-collectors.{rules,repository,service,controller,providers}.ts`
  exposes list/run with audit and honest availability/refusal; node-agent
  `RuntimeH05CollectorsController`/service/domain port wired.
- Tests: contracts collectors spec; schema migration spec; runtime `metric-history.scheduled.spec.ts`,
  `collectors.spec.ts`, `runtime-app.h05-collectors.controller.spec.ts`, runner client specs;
  node-agent controller spec.

### Feature 4 — App log emit→log-drain delivery + multi-source access-log adapters

- App log emit uses existing G02 `logs.emit` (redacted persisted `runtime_logs` source `'emit'`).
  New `runtime-app.h05-log-drain.{rules,repository,service,worker,providers}.ts`:
  persisted `(received_at,id)` cursor/lease in `runtime_app_log_drain_state`, bounded batches,
  run ledger `runtime_app_log_drain_runs`, maps `runtime_logs` rows to extended `LogDrainRecord`
  (`source`, `stream`, `fields`, `traceId`, `traceparent`, tenant ids), enqueues into existing
  `LogDrainDispatcher` (real `log_drains` filters/retry/backoff/dead-letter/`log_drain_deliveries`
  ledger); extended log-drain types/rules/batcher/payloads (`source`/`stream` filters + additive
  webhook/Loki/OTLP fields, redacted/bounded); no drains → honest skipped/zero; dispatcher absent →
  typed refusal `log_drain_unavailable` dependency `log-drains` + manual path, never fake delivery.
  Wired `DeploymentDomainModule` dispatcher into runtime-app module.
- Access-log contracts `modules/access-log`: query adds `source` filter + additive response `sources`;
  new `accessLog.sources` GET `/v1/access-log/sources` (servedBy runtime), domain contract
  `/app/v1/runtime/access-log/sources`; registry additions updated.
- Access-log adapters `runtime-app.h05-access-log.{rules,parsers,adapters,repository,service,worker,controller,providers}.ts`:
  parser matrix Traefik JSON, K8s/Contour/Envoy JSON, generic JSON, GELF, combined/common log;
  malformed/non-access skipped; 64KiB line cap; query/fragment/JWT/jsessionid/secret redaction;
  source-inclusive fingerprint. Sources: Traefik (Docker ingress), Docker/Swarm labelled container
  logs, Kubernetes ingress pods (narrow fetch runtime over cluster config), Nomad allocation logs
  (narrow fetch runtime over Nomad config); bounded lines/bytes; typed refusals naming
  `traefik-access-log`/`docker-engine`/`kubernetes-namespace|kubernetes-cluster-credentials|kubernetes-cluster`/
  `NOMAD_ADDR|NOMAD_TOKEN|nomad-config` + manual paths; persisted `request_events` with `source`,
  state/run ledger per source, optional drain port (honest `configured:false` + dependency when
  absent); sleep-first `RuntimeAccessLogCollectorWorker`; query source filter/sources aggregation
  preserving G05 412 `access_log_source_unconfigured` semantics.
- Node-agent `RuntimeH05AccessLogController` + access-log service/peer gateway `sources` delegation.
- Tests: contracts access-log spec; schema migration spec; runtime parser matrix spec,
  `runtime-app.h05-access-log.spec.ts`, `runtime-app.h05-access-log.controller.spec.ts`,
  `runtime-app.h05-log-drain.spec.ts`, log-drain/mapping specs; node-agent controller specs.

### Feature 5 — Durable config/flags watch history + conditional headers + batch flag evaluation

- Contracts `modules/config` + `modules/flags`: new `config.history` GET `/v1/config/history`,
  `config.watchPoll` GET `/v1/config/watch/poll`, `flags.history` GET `/v1/flags/history`,
  `flags.watchPoll` GET `/v1/flags/watch/poll`, `flags.evaluateBatch` POST `/v1/flags/evaluate-batch`
  (mutation true); registry additions; domain contracts in `config/domain.ts`/`flags/domain.ts`.
  Exported conditional helpers/constants (`RUNTIME_IF_NONE_MATCH_HEADER`,
  `RUNTIME_IF_MODIFIED_SINCE_HEADER`, `RUNTIME_ETAG_HEADER`, `RUNTIME_LAST_MODIFIED_HEADER`,
  `RUNTIME_WATCH_CURSOR_PREFIX='wcur_'`, strong/weak/list/`*` ETag matching, HTTP-date
  If-Modified-Since 1s resolution, If-None-Match precedence; malformed headers ignored → 200).
- Durable history in runtime: `runtime-app.h05-watch.{rules,repository,service}.ts` +
  `runtime-app.watch/model/repository/service/controller` updated. Heads/events persisted
  transactionally per claims-derived scope (org/deployment/service/project/environment + flags
  subject); same revision/etag dedupes; initial event persisted; SSE `config.watch`/`flags.watch`
  replay persisted events then live LISTEN fan-out (hub no longer sole history); server-issued
  opaque `wcur_*` cursors persisted in `runtime_app_watch_cursors` bound to kind/scope/org/sequence/TTL
  (malformed/unknown/foreign → 400 `invalid_cursor`; expired/pruned → 412 `cursor_expired`; legacy
  structured cursors rejected); lazy bounded prune on append + `prune(now)` honoring retention hours,
  max events/scope, cursor TTL.
- `watchPoll`: typed 200/304 conditional response `{httpStatus, notModified, timedOut, cursor,
revision/version, etag, lastModified, event?, snapshot?, changedKeys?}`; bounded `waitMs` (server
  cap env) event-driven wait via shared waiter + LISTEN wake, timeout returns current unchanged state
  with `timedOut:true`, abort/cancel cleanup, no polling loop. Typed body remains HTTP 200 (oRPC
  transport); SDK/consumers read `httpStatus`/`notModified`.
- `flags.evaluateBatch`: bounded 1..100 items, deterministic input order, single workload flags
  read grouped by key (no N+1), per-item evaluation or typed partial error
  (`invalid_flag_key`/`invalid_subject`/`evaluation_failed`), top-level etag/version/generatedAt;
  unknown/disabled/kind-mismatch keep evaluator semantics; tenant scoped from claims.
- Node-agent `RuntimeH05ConfigController`/service/domain port + `RuntimeDomainGateway` methods
  (conditional header forwarding, long-poll timeout `max(default, waitMs+1000)`, subject header).
  Existing node-agent config/flags services gained additive conditional helpers.
- Tests: contracts config/flags specs; schema migration spec; runtime
  `runtime-app.h05-watch.spec.ts` + updated `runtime-app.{watch,service,controller,model}.spec.ts`;
  node-agent `runtime-h05-config.{controller,service}.spec.ts` + config/flags service specs +
  gateway spec.

## Procedure / domain-route map (14 new procedures)

Wire paths are under `/api/v1/...`; domain routes under `/app/v1/runtime/...`.

| Procedure                   | Method + wire path                              | Feature    | Scope           | Mutation    | servedBy | Domain route key            |
| --------------------------- | ----------------------------------------------- | ---------- | --------------- | ----------- | -------- | --------------------------- |
| logs.tail                   | GET `/v1/logs/tail`                             | logs       | logs.read       | no (stream) | agent    | — (local node-agent source) |
| metrics.emit                | POST `/v1/metrics/emit`                         | metrics    | metrics.write   | yes         | runtime  | `metricsEmit`               |
| metrics.stream              | GET `/v1/metrics/stream`                        | metrics    | metrics.read    | no (stream) | runtime  | `metricsStream`             |
| metrics.scrapeConfig.get    | GET `/v1/metrics/scrape-config`                 | metrics    | metrics.read    | no          | runtime  | `metricsScrapeConfigGet`    |
| metrics.scrapeConfig.set    | POST `/v1/metrics/scrape-config`                | metrics    | metrics.write   | yes         | runtime  | `metricsScrapeConfigSet`    |
| metrics.scrapeConfig.delete | DELETE `/v1/metrics/scrape-config`              | metrics    | metrics.write   | yes         | runtime  | `metricsScrapeConfigDelete` |
| metrics.collectors.list     | GET `/v1/metrics/collectors`                    | metrics    | metrics.read    | no          | runtime  | `metricsCollectorsList`     |
| metrics.collectors.run      | POST `/v1/metrics/collectors/{collectorId}/run` | metrics    | metrics.write   | yes         | runtime  | `metricsCollectorsRun`      |
| accessLog.sources           | GET `/v1/access-log/sources`                    | access_log | access_log.read | no          | runtime  | `accessLogSources`          |
| config.history              | GET `/v1/config/history`                        | config     | config.read     | no          | runtime  | `configHistory`             |
| config.watchPoll            | GET `/v1/config/watch/poll`                     | config     | config.read     | no          | runtime  | `configWatchPoll`           |
| flags.history               | GET `/v1/flags/history`                         | flags      | flags.read      | no          | runtime  | `flagsHistory`              |
| flags.watchPoll             | GET `/v1/flags/watch/poll`                      | flags      | flags.read      | no          | runtime  | `flagsWatchPoll`            |
| flags.evaluateBatch         | POST `/v1/flags/evaluate-batch`                 | flags      | flags.read      | yes         | runtime  | `flagsEvaluateBatch`        |

Protocol totals: **134 procedures** (was 120), **349 vectors** (was 314), **1 new scope**
(`metrics.write`, catalogue 42), **22 features unchanged**. OpenAPI: 116 paths / 134 operations /
216 component schemas; schema manifest 206 schemas; protocol artifacts generated.

## Shared wiring snippets (primary applies; NOT edited by H05)

### Schema barrels / service barrels / ownership

`packages/schema/src/global/runtime/index.ts` append:

```ts
export * from './runtime-app-h05-metrics'
export * from './runtime-app-h05-collectors'
export * from './runtime-app-h05-access-log'
export * from './runtime-app-h05-watch'
```

`packages/schema/src/service/runtime/index.ts` append:

```ts
export {
    runtimeAppMetricEmitRequests,
    runtimeAppScrapeConfigs,
} from '../../global/runtime/runtime-app-h05-metrics'
export {
    runtimeCollectorRuns,
    runtimeCollectorState,
    runtimeMetricHistoryRuns,
    runtimeMetricHistoryState,
} from '../../global/runtime/runtime-app-h05-collectors'
export {
    runtimeAccessLogSourceRuns,
    runtimeAccessLogSourceState,
    runtimeAppLogDrainRuns,
    runtimeAppLogDrainState,
} from '../../global/runtime/runtime-app-h05-access-log'
export {
    runtimeAppWatchCursors,
    runtimeAppWatchEvents,
    runtimeAppWatchHeads,
} from '../../global/runtime/runtime-app-h05-watch'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add:

```ts
    // H05: runtime-app metrics, collectors, access-log/log-drain ledgers, durable watch history.
    runtime_app_metric_emit_requests: 'runtime',
    runtime_app_scrape_configs: 'runtime',
    runtime_metric_history_state: 'runtime',
    runtime_metric_history_runs: 'runtime',
    runtime_collector_state: 'runtime',
    runtime_collector_runs: 'runtime',
    runtime_app_log_drain_state: 'runtime',
    runtime_app_log_drain_runs: 'runtime',
    runtime_access_log_source_state: 'runtime',
    runtime_access_log_source_runs: 'runtime',
    runtime_app_watch_heads: 'runtime',
    runtime_app_watch_events: 'runtime',
    runtime_app_watch_cursors: 'runtime',
```

No new `SHARED_TABLES` readers needed: `services`, `feature_flags`, `deployments`,
`environment_variables` already list `runtime` as reader; `request_events`, `runtime_logs`,
`service_metric_samples`, `log_drains`, `log_drain_deliveries` are runtime-owned.

### Env schema (`packages/config/env/src/index.ts` optional additions)

```ts
// H05 logs tail
RUNTIME_LOG_TAIL_SOURCE: z.string().optional(),
RUNTIME_LOG_TAIL_LOCAL_FILE: z.string().optional(),
RUNTIME_LOG_TAIL_MAX_BUFFER: z.string().optional(),
// H05 app metrics emit/stream/scrape
RUNTIME_APP_METRICS_EMITS_PER_MINUTE: z.string().optional(),
RUNTIME_APP_METRICS_POINTS_PER_HOUR: z.string().optional(),
RUNTIME_APP_METRICS_MAX_FUTURE_SKEW_MS: z.string().optional(),
RUNTIME_APP_METRICS_MAX_PAST_AGE_MS: z.string().optional(),
RUNTIME_APP_METRICS_RAW_RETENTION_HOURS: z.string().optional(),
// H05 metric history + collectors
OBSERVABILITY_METRIC_HISTORY_ENABLED: z.string().optional(),
OBSERVABILITY_METRIC_HISTORY_INTERVAL_MS: z.string().optional(),
OBSERVABILITY_METRIC_HISTORY_BATCH_SIZE: z.string().optional(),
OBSERVABILITY_METRIC_HISTORY_LEASE_MS: z.string().optional(),
OBSERVABILITY_METRIC_HISTORY_RAW_RETENTION_HOURS: z.string().optional(),
OBSERVABILITY_METRIC_HISTORY_ROLLUP_RETENTION_DAYS: z.string().optional(),
OBSERVABILITY_METRIC_HISTORY_BUCKET_SECONDS: z.string().optional(),
RUNTIME_COLLECTORS_ENABLED: z.string().optional(),
RUNTIME_COLLECTORS_INTERVAL_MS: z.string().optional(),
RUNTIME_COLLECTORS_LEASE_MS: z.string().optional(),
RUNTIME_COLLECTORS_STALE_SECONDS: z.string().optional(),
RUNTIME_COLLECTORS_MAX_FUTURE_SKEW_SECONDS: z.string().optional(),
RUNTIME_COLLECTORS_MAX_LOG_LINES: z.string().optional(),
RUNTIME_COLLECTORS_MAX_LOG_LINE_CHARS: z.string().optional(),
RUNTIME_COLLECTORS_MAX_RESPONSE_BYTES: z.string().optional(),
RUNTIME_COLLECTORS_METRIC_RETENTION_HOURS: z.string().optional(),
// H05 app log drain worker
RUNTIME_APP_LOG_DRAIN_ENABLED: z.string().optional(),
RUNTIME_APP_LOG_DRAIN_INTERVAL_MS: z.string().optional(),
RUNTIME_APP_LOG_DRAIN_BATCH_SIZE: z.string().optional(),
RUNTIME_APP_LOG_DRAIN_LEASE_MS: z.string().optional(),
RUNTIME_APP_LOG_DRAIN_SOURCE: z.string().optional(),
// H05 multi-source access-log adapters/collector
RUNTIME_ACCESS_LOG_COLLECTOR_ENABLED: z.string().optional(),
RUNTIME_ACCESS_LOG_COLLECTOR_INTERVAL_MS: z.string().optional(),
RUNTIME_ACCESS_LOG_COLLECTOR_LEASE_MS: z.string().optional(),
RUNTIME_ACCESS_LOG_MAX_LINES: z.string().optional(),
RUNTIME_ACCESS_LOG_MAX_BYTES: z.string().optional(),
RUNTIME_ACCESS_LOG_TRAEFIK_ENABLED: z.string().optional(),
RUNTIME_ACCESS_LOG_DOCKER_ENABLED: z.string().optional(),
RUNTIME_ACCESS_LOG_KUBERNETES_ENABLED: z.string().optional(),
RUNTIME_ACCESS_LOG_NOMAD_ENABLED: z.string().optional(),
RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE: z.string().optional(),
RUNTIME_ACCESS_LOG_KUBERNETES_LABEL_SELECTOR: z.string().optional(),
RUNTIME_ACCESS_LOG_DOCKER_FORMAT: z.string().optional(),
// H05 durable watch history / conditional poll
RUNTIME_APP_WATCH_RETENTION_HOURS: z.string().optional(),
RUNTIME_APP_WATCH_MAX_EVENTS_PER_SCOPE: z.string().optional(),
RUNTIME_APP_WATCH_CURSOR_TTL_SECONDS: z.string().optional(),
RUNTIME_APP_WATCH_WAIT_MAX_MS: z.string().optional(),
```

### Runtime-app / node-agent wiring (applied in tree)

- `ObservabilityModule`: imports `EnvModule`; provides `RuntimeDb`, `RunnerEnvPort`,
  `KubernetesClusterRepository`, `KubernetesClusterRegistry`; spreads
  `RUNTIME_METRIC_HISTORY_PROVIDERS` + `RUNTIME_COLLECTORS_PROVIDERS`; registers
  `serviceLifecycle(MetricHistoryWorker)` + `serviceLifecycle(RuntimeMetricCollectorsWorker)`;
  exports `MetricHistoryService`, `RuntimeCollectorsService`, `CollectorRepository`,
  `KubernetesCollectorAdapter`, `NomadCollectorAdapter`, K8s registry/repo, `RunnerEnvPort`, `RuntimeDb`.
- `RuntimeAppRouteModule`: imports `ObservabilityModule` + `DeploymentDomainModule` (existing
  `LogDrainDispatcher` token, no second dispatcher); spreads H05 metrics/collectors/access-log
  controllers + providers and log-drain providers. `RuntimeAppController` already serves new
  config/flags domain routes.
- Node-agent `RuntimeModule`: registers 5 H05 controllers (`RuntimeH05LogsController`,
  `RuntimeH05MetricsController`, `RuntimeH05CollectorsController`, `RuntimeH05AccessLogController`,
  `RuntimeH05ConfigController`) and services (`RuntimeLogTailService`, `RuntimeH05MetricsService`,
  `RuntimeH05CollectorsService`, `RuntimeH05ConfigService`).
- Node-agent `RuntimeTransportModule`: contract key `metricsCollectors: runtimeMetricsCollectorsContract`;
  router entries `logs.tail`, `metrics.{emit,stream,scrapeConfig.{get,set,delete}}`,
  `metricsCollectors.{list,run}`, `accessLog.sources`, `config.{history,watchPoll}`,
  `flags.{history,watchPoll,evaluateBatch}`; providers for H05 services + domain ports.
- `RuntimeDomainGateway`: added `emitMetric`, `streamMetrics`, `getMetricScrapeConfig`,
  `setMetricScrapeConfig`, `deleteMetricScrapeConfig`, `configHistory`, `configWatchPoll`,
  `flagsHistory`, `flagsWatchPoll`, `flagsEvaluateBatch` (paths/scopes/query/subject header;
  watchPoll timeout `max(default, waitMs+1000)`; metrics SSE stream cancel/resume).
- Dashboard pure model `apps/dashboard/src/domains/runtime-app/model.ts` adds
  `metrics.write: 'Metrics write'`; `model.spec.ts` updated.

### Protocol / SDK (applied in tree)

- `packages/contracts/runtime-protocol`: `openapi.ts` (collectors router, SSE entries for
  `/api/v1/logs/tail` and `/api/v1/metrics/stream`, conditional params/response headers),
  `json-schemas.ts` (+30 definitions), `fake-agent.ts` (all 14 procedures, `metrics.write`,
  fixtures/errors), regenerated `protocol/openapi.json`, `protocol/schema/**`,
  `scripts/g05/protocol-coverage.json`, `docs/protocol/runtime-v1.md`.
- `packages/runtime-sdk`: client methods/namespaces (`logs.tail`, `metrics.emit/stream/scrapeConfig`,
  `metricsCollectors.list/run`, `accessLog.sources`, `config.history/watchPoll`,
  `flags.history/watchPoll/evaluateBatch`), `RuntimeCallOptions` adds
  `ifNoneMatch`/`ifModifiedSince`/`headers`, public types/constants, `testing/fake-agent.ts` +
  `testing/vectors.ts`, `client.h05.spec.ts`, regenerated `API.md`.

## Typed refusals / external dependencies / degraded paths

- **Logs tail:** `log_source_unavailable` (dependency `docker-engine` / `kubernetes-api` / `nomad-api`
  / `RUNTIME_LOG_TAIL_LOCAL_FILE` + manual path), invalid/foreign cursor 400 `invalid_cursor`,
  invalid query/fields/time range 400, mid-stream typed `error` events
  (`log_stream_failed`, `backpressure`, `cursor_expired`, `cursor_invalid`).
- **Metrics:** `metrics_emit_rate_limited` 429, `idempotency_conflict` 409, validation 400,
  `scrape_config_version_conflict` 409, `scrape_config_not_found` 404, scrape provider refusal
  `scrape_provider_unavailable` dependency `metrics-scraper` + manual path (config persisted,
  never claims healthy), `runtime_store_unavailable` 503 when DB unavailable.
- **Metric history/collectors:** `collector_dependency_missing` 412 naming K8s
  `kubernetes-cluster|kubernetes-cluster-credentials|kubernetes-namespace` or Nomad
  `NOMAD_ADDR|NOMAD_TOKEN|nomad-config` + manual path; `collector_lease_conflict` 409;
  `collector_upstream_failed` 503 retryable; `collector_run_time_skew` 400; honest refused/partial/
  failed run ledger rows, never fabricated samples/logs.
- **Log drains/access logs:** `log_drain_unavailable` dependency `log-drains` + manual path;
  access-log source refusals `traefik_ingress_not_found|traefik_access_log_unconfigured|
traefik_access_log_file_unsupported|traefik_access_log_format_unsupported` (`traefik-access-log`),
  `docker_access_log_source_unconfigured` (`docker-engine`), `kubernetes_namespace_unconfigured`
  (`kubernetes-namespace`), `kubernetes_credentials_missing` (`kubernetes-cluster-credentials`),
  `kubernetes_cluster_unconfigured` (`kubernetes-cluster`), `nomad_addr_unconfigured` (`NOMAD_ADDR`),
  `nomad_token_missing` (`NOMAD_TOKEN`), `nomad_config_invalid` (`nomad-config`); G05
  `access_log_source_unconfigured` 412 preserved.
- **Config/flags watch:** `invalid_cursor` 400, `cursor_expired` 412, malformed conditional headers
  ignored deterministically → 200, batch `invalid_batch_size` 400 + per-item errors, store/listener
  failures 503 `runtime_app_unavailable`/`RuntimeDomainUnavailableError`, node-agent invalid domain
  response 503 `invalid_response`.
- **External/live dependencies not exercised:** live Postgres migrations/triggers/LISTEN, real Docker
  engine, real K8s API/metrics.k8s.io, real Nomad API, real log-drain webhook/Loki/OTLP sinks, real
  scrape provider (none exists; honest refusal + injectable port), TLS/HTTP runtime gateway paths.
  Workers/schedulers run with env defaults (metric history/collectors/log drain/access-log collector
  enabled defaults true; tests inject fakes/clocks).

## Primary follow-ups / out-of-ownership literals

1. Apply schema barrel/service barrel/ownership snippets above, then run
   `packages/schema/src/ownership/table-ownership.spec.ts`, `service-barrels.spec.ts`,
   `global-migrations.spec.ts` (and H05 migration specs).
2. Apply env schema additions (optional; workers read `process.env` directly).
3. Regenerate BFF OpenAPI snapshot/generated SDK/docs after scope enum widening
   (`bun --bun scripts/generate-openapi.ts`; SDK generation as needed). No BFF controller/contract
   code changes required by H05 (workload-facing procedures only; BFF runtime-app enums widen
   automatically).
4. Out-of-ownership literal tests:
    - `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.spec.ts`
      `EXPECTED_SHIPPED_SCOPES` / `WORKLOAD_TOKEN_SCOPES` length: add `metrics.write` (and H04's
      outstanding shipped scopes if still unapplied in primary integration).
    - `workload-credential-lifecycle.service.spec.ts` shipped default scope list likewise.
    - Node-agent `runtime-foundation.spec.ts`/`runtime-transport.spec.ts` and dashboard
      `runtime-app/model.ts` literals already updated in tree by H05.
5. `apps/api/tier/runtime/src/contract-surface.spec.ts` has pre-existing unrelated failures
   (docker stacks H07 routes, `/observability/otlp/v1/traces`, H04 gateway/webhook raw routes); H05
   adds no raw uncontracted routes (all new runtime domain routes are in `runtimeDomainAppContract`).
6. Configure live env: K8s cluster credentials/namespace (`RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE`),
   Nomad `NOMAD_ADDR`/`NOMAD_TOKEN`, access-log collector sources, log-drain worker, metric history
   retention/interval, watch retention/wait caps. No dashboard UI screens added beyond pure model
   label (optional product follow-up).

## Validation actually run (targeted only; no tsc/build/install/turbo/root lint)

Feature workers (during implementation):

- Contracts: `cd packages/contracts/runtime-app && bun --bun vitest run` → **22 files / 178 tests passed**.
- Schema: H05 migration specs → **4 files / 17 tests passed** (4+4+4+5).
- Protocol: `generate.ts` (208 artifacts), `check-drift.ts` exit 0, `conformance.ts --fake-agent --json`
  **349/349 pass**, `check-registry-coverage.ts --json` **134 procedures / 349 vectors / 0 issues**,
  `packages/contracts/runtime-protocol` vitest **5 files / 40 tests passed** (using temp tsconfig
  `/private/var/folders/ww/y_lt5z4s2793_9tr71_1rn0r0000gp/T/opencode/tsconfig.hwave.json` for
  source-mode CLI resolution).
- SDK: `cd packages/runtime-sdk && bun --bun vitest run` → **17 files / 170 tests passed**;
  `generate-api-reference.ts --check` exit 0.
- Runtime tier: H05 specs + affected existing runtime-app/observability/log-drain/runner-client
  specs passed per feature and wiring runs; `authz-declarations.spec.ts` passed; dashboard
  `src/domains/runtime-app` **4 files / 26 tests passed**.
- Node-agent: H05 controller/service specs + `runtime-foundation.spec.ts`,
  `runtime-transport.spec.ts`, `runtime.controller.spec.ts`, config/flags/logs/metrics services,
  gateway spec passed (`--hookTimeout=120000`).
- Final consolidated targeted validation (all green):
    - Schema: `cd packages/schema && bun --bun vitest run src/global/runtime/runtime-app-h05-{metrics,collectors,access-log,watch}-migrations.spec.ts`
      → **4 files / 17 tests passed**.
    - Contracts: `cd packages/contracts/runtime-app && bun --bun vitest run` → **22 files / 178 tests passed**.
    - Protocol: `bun --bun --tsconfig-override /private/var/folders/ww/y_lt5z4s2793_9tr71_1rn0r0000gp/T/opencode/tsconfig.hwave.json packages/contracts/runtime-protocol/scripts/check-drift.ts`
      → exit 0 (`Protocol artifacts are in sync with source.`);
      `... conformance.ts --fake-agent --json` → **349/349 pass, 0 fail**;
      `... scripts/g05/check-registry-coverage.ts --json` → **134 procedures / 349 vectors / 0 issues**;
      `cd packages/contracts/runtime-protocol && bun --bun vitest run` → **5 files / 40 tests passed**.
    - SDK: `cd packages/runtime-sdk && bun --bun vitest run` → **17 files / 170 tests passed**;
      `bun --bun scripts/generate-api-reference.ts --check` → exit 0.
    - Runtime tier: combined H05 + affected existing runtime-app/observability/log-drain/runner-client
      specs → **28 files / 250 tests passed**; `authz-declarations.spec.ts` → **1 file / 5 tests passed**.
      `contract-surface.spec.ts` → 1 passed, 2 pre-existing unrelated failures (docker stacks H07,
      `/observability/otlp/v1/traces`, H04 webhook/gateway verify raw routes); no H05 routes in
      missing/extra lists.
    - Node-agent: combined H05 controller/service + gateway/config/flags/logs/metrics +
      `runtime-foundation.spec.ts`/`runtime-transport.spec.ts` (`--hookTimeout=120000`) →
      **17 files / 157 tests passed**.
    - Dashboard: `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/runtime-app`
      → **4 files / 26 tests passed**.
    - Formatting: touched TS/JSON/doc files formatted with targeted `bun fmt <files>`; no root-wide
      format/lint/tsc/build/install/turbo run.

## Blockers

None in H05-owned scope. Unowned contract-surface failures and shipped-scope literal updates are
listed above for primary integration. No manager/worker committed or pushed.

## Commit plan

None — manager/workers never commit or push; primary integrates, validates, commits and pushes.
Suggested grouping if useful: (1) schema slots 0338–0341 + Drizzle/migration specs + barrel/ownership
snippets; (2) contracts registry/domain + protocol artifacts/vectors/fake-agent/docs + SDK
client/fake-agent/tests/API.md; (3) runtime-tier H05 modules + observability collectors/workers +
log-drain/access-log + config/flags watch + module wiring; (4) node-agent H05 controllers/services +
gateway/transport/module wiring + dashboard label; (5) `docs/feature-wave/H05-integration.md`.
