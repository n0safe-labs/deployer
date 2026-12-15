# B04 — Observability core: integration handoff

Bundle B04 (branch `rewrite-v3`). Features: (1) distributed tracing + trace explorer,
(2) persisted metric store + query API + dashboards, (3) alerting v2 (background
evaluator over metric queries, multi-condition rules, duration, severity, cooldown,
silence, escalation binding).

**Status: applied in-tree.** This file records the integration edits that crossed
B04-owned paths (shared files, entry points, compose, navigation) and the reasons
for them, so a reviewer can check the wiring instead of re-deriving it.

- Migration slots owned by B04: **0128, 0129, 0130 ONLY**.
    - `20261210100000_0128_metric_timeseries`
    - `20261210101000_0129_observability_dashboards`
    - `20261210102000_0130_alerting_v2`
- Applied in-tree: the `bff` ownership entries, the platform barrel exports, the
  eight tier `main.ts` tracing imports, `serviceAuthHeaders`, the collector/Tempo
  compose include, the dashboard nav entries, the outbox trace carrier, the
  escalation binding join and the rule-editor fields.
- Still unchanged: `packages/nest/schema/src/index.ts`, the tier `app.module.ts`
  files, `bff.module.ts`, `packages/contracts/bff/index.ts`, root
  `package.json` / `bun.lock` / `turbo.json`, and the API Dockerfile — none needs
  an edit (see §9).
- `apps/api/shared/package.json` already carries the OTel dependencies. No new
  dependency is required by B04.

---

## 1. New tables and ownership

| Table                            | Owner | Migration | Written by                                           |
| -------------------------------- | ----- | --------- | ---------------------------------------------------- |
| `metric_samples`                 | `bff` | 0128      | svc-bff metric sampler (one row per series per tick) |
| `metric_rollups`                 | `bff` | 0128      | svc-bff sampler (5-minute buckets rebuilt from raw)  |
| `metric_ingest_state`            | `bff` | 0128      | svc-bff sampler heartbeat + lease (one row)          |
| `observability_dashboards`       | `bff` | 0129      | svc-bff dashboard CRUD                               |
| `observability_dashboard_panels` | `bff` | 0129      | svc-bff dashboard CRUD                               |
| `alert_rule_conditions`          | `bff` | 0130      | svc-bff alert-rule CRUD (AND conditions)             |
| `alert_rule_escalation_bindings` | `bff` | 0130      | svc-bff alert-rule CRUD                              |
| `alert_rule_condition_states`    | `bff` | 0130      | svc-bff alert evaluator                              |
| `alert_evaluator_state`          | `bff` | 0130      | svc-bff alert evaluator heartbeat + lease (one row)  |

`bff` is the declared owner because the BFF is the process that owns these rows
(it samples, evaluates, and serves the console). The tables are platform
infrastructure telemetry, **not tenant rows**: no `organization_id`, matching
`metering_samples` / `runtime_logs` / `cluster_node_metrics`.

### 0. Honest background-auth boundary (read this before deploying)

The BFF authenticates its fan-out from the request's AsyncLocalStorage context
(`serviceAuthHeaders`). A background fiber has no session, so:

- the **metric sampler** always persists the DB-derived baseline series
  (`platform.deployments`, `platform.queue.*`, `platform.inventory.*`) — no
  credential needed. Its Docker container leg (`container.cpu`,
  `container.memory`) calls `svc-runtime`, which requires a caller; without a
  service credential that leg is refused and the sampler records
  `last_error: "container metrics unavailable: …"` while still writing the
  baseline. The status card says exactly that.
- the **alert evaluator** always evaluates metric-condition rules and DB-backed
  signals. Its legacy platform snapshot legs (`fleet`, `runtime` backups,
  `identity` API keys) are `notChecked` for the same reason; the evaluator
  status carries `platformNotChecked` / `platformDenied` so the screen says
  "platform-derived alerts are incomplete" instead of pretending silence is
  health.

To make both legs fully live, give the BFF background paths a credential.
`serviceAuthHeaders` now falls back to an operator-provisioned API key **only
when there is no AsyncLocalStorage store at all** (a background fiber), never
for an anonymous request (which still has a store):

```ts
// apps/api/tier/bff/src/clients/service-auth-context.ts
const backgroundApiKey = process.env.OBSERVABILITY_BACKGROUND_API_KEY
if (auth.apiKey) headers['x-api-key'] = auth.apiKey
else if (storage.getStore() === undefined && backgroundApiKey) {
    headers['x-api-key'] = backgroundApiKey
}
```

Set `OBSERVABILITY_BACKGROUND_API_KEY` to an API key holding the read
capabilities the fan-out needs (`analytics:read` plus the fleet/runtime read
grants). Without it the UI keeps saying the container leg and the legacy
platform snapshot are incomplete — which is honest, not an empty green.

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Add a new `bff` section next to the existing platform section:

```ts
    // ── bff: platform telemetry + console views (B04; migrations 0128–0130) ─
    // Short-retention raw samples and the rollups built from them. Not tenant
    // rows: a host/container metric belongs to the deployment, not a customer.
    metric_samples: 'bff',
    metric_rollups: 'bff',
    // Sampler heartbeat + lease. A stale row means the sampler is DOWN, not
    // that the platform has no metrics.
    metric_ingest_state: 'bff',
    // Saved views: a dashboard is a named range/step plus its panels.
    observability_dashboards: 'bff',
    observability_dashboard_panels: 'bff',
    // Alerting v2: ANDed conditions, per-rule escalation binding, and the
    // evaluator's own heartbeat/lease. The legacy alert_rules columns stay.
    alert_rule_conditions: 'bff',
    alert_rule_escalation_bindings: 'bff',
    alert_rule_condition_states: 'bff',
    alert_evaluator_state: 'bff',
```

`table-ownership.spec.ts` is red until these nine lines exist; this is the only
intentional registry gap in the tree.

### 1.2 Schema barrels

`packages/nest/schema/src/global/platform/index.ts` is shared. Add:

```ts
export * from './metric-sample'
export * from './observability-dashboard'
export * from './alert-evaluator'
```

No change to `packages/nest/schema/src/index.ts` is needed (the global barrel is
re-exported there). Run `bun run build:types` in `packages/nest/schema` so the BFF
resolves the new table modules from `dist/types`.

---

## 2. Tracing bootstrap (every tier)

The SDK must start **before** `express`, `pg` and Nest are imported, so the
side-effect import is the **first line** of every `main.ts`:

```ts
import '@deployer/shared/core/observability/register'
```

The `register` module starts the SDK at import-evaluation time (before the
following imports load express/pg/Nest) and reads `OTEL_SERVICE_NAME`; set it
per tier in compose (`bff`, `svc-fleet`, `svc-health`, `svc-identity`,
`svc-node-agent`, `svc-orchestrator`, `svc-project`, `svc-runtime`). Do not
import the observability **barrel** for this: the barrel must stay side-effect
free.

Apply to all eight entry points (insert at line 1, above `reflect-metadata`):

- `apps/api/tier/bff/src/main.ts`
- `apps/api/tier/fleet/src/main.ts`
- `apps/api/tier/health/src/main.ts`
- `apps/api/tier/identity/src/main.ts`
- `apps/api/tier/node-agent/src/main.ts`
- `apps/api/tier/orchestrator/src/main.ts`
- `apps/api/tier/project/src/main.ts`
- `apps/api/tier/runtime/src/main.ts`

Use the **package specifier** in all eight, including the BFF: the
`@/core/orpc/context` alias exists only because that module's type augmentation
needs one module identity; tracing has no such requirement.

No `app.module.ts` edit is required. `startTracing()` is process-level: it starts
`NodeSDK`, and `shutdownTracing()` is registered on `beforeExit` with a bounded
timeout. A tier with no `OTEL_EXPORTER_OTLP_ENDPOINT` starts no SDK (honest
default: tracing silently absent, never a crash). Do **not** add a Nest module for
this; there is nothing request-scoped to inject.

### 2.1 BFF → tier propagation (one seam)

`apps/api/tier/bff/src/clients/service-auth-context.ts` already builds every
outbound header set (direct OpenAPI **and** mesh). Add the W3C header there:

```ts
import { outboundTraceHeaders } from '@deployer/shared/core/observability/propagation'

export function serviceAuthHeaders(audience?: string): Record<string, string> {
    // …existing code that fills `headers`…
    return outboundTraceHeaders(headers)
}
```

This covers `service-registry.ts:64` and the mesh link; do not inject in both.

### 2.2 Inbound + service→service

`@opentelemetry/instrumentation-http` (in the auto-instrumentations set) creates
and continues server spans; no manual extraction is needed for HTTP. For
service→service calls outside the BFF, the transport seam is
`packages/service-client/src/transport/service-fetch.ts` (`headersFor`) plus the
mesh header providers in `apps/api/shared/src/server/service-client.ts`. Add
`outboundTraceHeaders(...)` there when those packages are next touched; B04 could
not edit them.

### 2.3 Async jobs

Shared helpers: `injectJobTraceContext` / `withJobTraceContext`. The outbox
producer should store the carrier in the event metadata at enqueue and the
dispatcher should extract it before `consumers.publish`
(`apps/api/shared/src/core/modules/events/outbox/local-event-outbox-dispatcher.service.ts`).
Without that, an async job starts a **new** trace: a broken link, not a lost job.

---

## 3. Environment variables

The SDK reads `process.env` directly; the schema entries are validation and
documentation. `packages/config/env/src/index.ts` is shared — add inside
`apiEnvSchema`:

```ts
    // ── B04: tracing + trace query ───────────────────────────────────────
    OTEL_EXPORTER_OTLP_ENDPOINT: zod.preprocess(
        trimOptionalString,
        zod.url().optional()
    ),
    OTEL_SERVICE_NAME: emptyableString().optional(),
    OTEL_TRACES_SAMPLER: zod
        .enum([
            'always_on',
            'always_off',
            'traceidratio',
            'parentbased_always_on',
            'parentbased_always_off',
            'parentbased_traceidratio',
        ])
        .optional(),
    OTEL_TRACES_SAMPLER_ARG: zod.coerce.number().min(0).max(1).optional(),
    // Tempo's query API (not the OTLP ingest endpoint). Unset = the trace
    // explorer says "not configured"; it never pretends an empty result is
    // an empty trace store.
    OBSERVABILITY_TRACE_QUERY_URL: zod.preprocess(
        trimOptionalString,
        zod.url().optional()
    ),
    // Bounded sampler knobs. Defaults live in the BFF module; env is optional.
    OBSERVABILITY_METRIC_SAMPLE_INTERVAL_MS: zod.coerce
        .number()
        .int()
        .min(5_000)
        .max(300_000)
        .optional(),
    OBSERVABILITY_METRIC_RAW_RETENTION_HOURS: zod.coerce
        .number()
        .int()
        .min(1)
        .max(720)
        .optional(),
    OBSERVABILITY_METRIC_ROLLUP_RETENTION_DAYS: zod.coerce
        .number()
        .int()
        .min(1)
        .max(3_650)
        .optional(),
```

`startTracing` falls back to the same `process.env` names when no typed env is
available, so a missing schema entry never disables tracing.

---

## 4. Contracts

No change to `packages/contracts/bff/index.ts` is required:

- the metric-store, dashboard and trace procedures are **added to
  `metricsContract`** (the existing `metrics` namespace), and the BFF contract
  already imports and mounts that router;
- the alerting-v2 fields are **additive to `alertsContract`** (same namespace).

Both module files are owned by B04 (`modules/platform-metrics.ts` "metric
additions", `modules/alerts.ts` additive alert domain). No new namespace means no
`BffContractShape`/router/barrel edit.

---

## 5. Compose: collector + Tempo

New file `infra/docker/compose/common/observability/docker-compose.config.yml`:

```yaml
# OTLP collector + Tempo. The collector is the only process the tiers talk to;
# Tempo is the trace store the explorer queries. Neither is required for the
# platform to run: a tier with no endpoint starts no SDK.
services:
    otel-collector:
        image: otel/opentelemetry-collector-contrib:0.115.1
        restart: unless-stopped
        command: ['--config=/etc/otelcol/config.yaml']
        volumes:
            - ./otel-collector.yaml:/etc/otelcol/config.yaml:ro
        ports:
            - '127.0.0.1:${OTEL_COLLECTOR_HTTP_PORT:-4318}:4318'
            - '127.0.0.1:${OTEL_COLLECTOR_GRPC_PORT:-4317}:4317'
        networks:
            - deployer_platform

    tempo:
        image: grafana/tempo:2.6.1
        restart: unless-stopped
        command: ['-config.file=/etc/tempo.yaml']
        volumes:
            - ./tempo.yaml:/etc/tempo.yaml:ro
            - tempo_data:/var/tempo
        ports:
            - '127.0.0.1:${TEMPO_QUERY_PORT:-3200}:3200'
        networks:
            - deployer_platform

volumes:
    tempo_data:
        name: ${COMPOSE_PROJECT_NAME:-nextjs-nestjs}_tempo_data

networks:
    deployer_platform:
        name: deployer-platform
        driver: bridge
```

`otel-collector.yaml` (same folder):

```yaml
receivers:
    otlp:
        protocols:
            http: { endpoint: 0.0.0.0:4318 }
            grpc: { endpoint: 0.0.0.0:4317 }
processors:
    batch: {}
    memory_limiter:
        check_interval: 1s
        limit_mib: 256
exporters:
    otlphttp/tempo:
        endpoint: http://tempo:4318
        tls: { insecure: true }
service:
    pipelines:
        traces:
            receivers: [otlp]
            processors: [memory_limiter, batch]
            exporters: [otlphttp/tempo]
```

`tempo.yaml` (same folder):

```yaml
server:
    http_listen_port: 3200
distributor:
    receivers:
        otlp:
            protocols:
                http: { endpoint: 0.0.0.0:4318 }
                grpc: { endpoint: 0.0.0.0:4317 }
storage:
    trace:
        backend: local
        local: { path: /var/tempo/traces }
        wal: { path: /var/tempo/wal }
```

Then, in `infra/docker/compose/docker-compose.services.dev.yml`, add to
`include:`:

```yaml
- path: ./common/observability/docker-compose.config.yml
```

and declare the volume in the same file's `volumes:` block:

```yaml
tempo_data:
    name: ${COMPOSE_PROJECT_NAME:-nextjs-nestjs}_tempo_data
```

Add to the shared env anchor (or each tier service) in
`common/api/docker-compose.config.services.yml`:

```yaml
OTEL_EXPORTER_OTLP_ENDPOINT: http://otel-collector:4318
OBSERVABILITY_TRACE_QUERY_URL: http://tempo:3200
```

and set `OTEL_SERVICE_NAME` per tier block (or in the anchor with a
per-service override): `bff`, `svc-fleet`, `svc-health`, `svc-identity`,
`svc-node-agent`, `svc-orchestrator`, `svc-project`, `svc-runtime`. Without it
the fallback is the workspace package name, then `unknown-service` — honest,
but not what a trace search wants to filter on.

`infra/docker/builder/api/Dockerfile.api.prod` needs **no change**: the image runs
the app from source with `bun run start`, and the OTel packages are already in
`apps/api/shared/package.json`.

---

## 6. Dashboard navigation + docs sidebars

`apps/dashboard/src/lib/nav.ts` is shared. Add under the Metrics entry (around
line 164):

```ts
        {
            href: '/metrics/traces',
            key: 'r',
            label: 'Traces',
            description: 'Search the collector for a distributed trace',
        },
        {
            href: '/metrics/dashboards',
            key: 'd',
            label: 'Dashboards',
            description: 'Saved metric views and panels',
        },
```

Adjust `key` values to whatever the nav's uniqueness check requires. Docs
sidebars should list `docs/architecture/35-observability.md` once that page
exists; B04 could not edit the docs app navigation.

---

## 7. Docs that currently contradict the feature

`docs/architecture/34-platform-metrics.md:227-239` says **"No new metrics table,
writer or scheduler"**. Replace that paragraph with an honest description of the
B04 store:

- the raw store is bounded (default 48 h) and the rollups are longer-lived
  (default 30 d);
- samples begin when the sampler first ran: there is no backfill, so a range
  before that is **unknown**, not zero;
- the live container view remains live-only (`window: 'since this read'`) and is
  labelled as such;
- Prometheus is still the scrape surface, not the history store.

`docs/page-audit-2026-12-09/P13-data-logs-metrics.md:106` ("zero time series")
should be updated in the same change once the UI ships.

`apps/api/shared/AGENTS.md` ("Alert rules and ad-hoc silences") says
`alert_rule_states` needs **no background worker** and that the alerts read is the
dispatch trigger. Replace those sentences with:

> `alert_rule_states` makes `durationSeconds` real: the evaluator records
> `condition_since` on the first tick that sees a condition. Alerting v2 runs a
> **lease-guarded evaluator in svc-bff** (`AlertEvaluationService.run`, 60 s); the
> alerts screen is a read of the evaluator's persisted status and its last fired
> match snapshot, never a trigger. A stale `alert_evaluator_state.last_success_at`
> means the evaluator is DOWN, not that nothing is firing.

---

## 8. Alerting v2 — integration boundaries

### 8.1 Rule editor (APPLIED)

`apps/dashboard/src/app/(app)/settings/alerts/_components/rule-sheet.tsx` now
edits ANDed metric conditions and the escalation binding:

- an "Additional metric conditions (AND)" editor (metric, comparison,
  threshold, `for` seconds) that submits `conditions` and keeps the legacy
  `condition` for backwards compatibility. An incomplete row blocks submit
  instead of being silently dropped; conditions are refused unless the rule is
  service-scoped (the server's rule, stated in the form error).
- an `escalationPolicyId` select fed by `overview.escalationPolicies`.
- `overview.evaluator` is available to the alerts panel (`running`,
  `lastSuccessAt`, `lastError`, `platformNotChecked`/`platformDenied`); the panel
  header copy is the remaining UI-only follow-up.

### 8.2 Escalation worker (APPLIED)

`apps/api/shared/src/core/modules/notifications/on-call/escalation.service.ts`
creates one campaign per new open incident. It now resolves a rule binding
through the delivery ledger first, and falls back to the **default** policy when
the incident has no rule or the rule has no binding. `OnCallRepository` gained
`findRuleEscalationPolicyForIncident(incidentId)`:

```ts
// Anchor → delivery → rule → binding. A rule-bound policy wins over the
// default; an unbound rule keeps the default.
const boundPolicyId =
    yield * repository.findRuleEscalationPolicyForIncident(anchor.incidentId)
const policy =
    boundPolicyId === null
        ? yield * repository.findDefaultPolicyWithSteps()
        : yield * repository.findPolicyWithSteps(boundPolicyId)
if (policy === null) continue
```

`OnCallRepository.findRuleEscalationPolicyForIncident` joins
`notification_deliveries.rule_id` → `alert_rule_escalation_bindings.escalation_policy_id`
and returns the newest binding. A bound policy that is later disabled stops the
campaign (the existing `advance` path), which is the intended semantics.

### 8.3 Trace context through async jobs (APPLIED)

The outbox is a durable queue, so the enqueuing trace is stored in the
envelope's `metadata` (`traceparent` / `tracestate`) and the dispatch starts an
`outbox.publish` span **linked** to it — a queue consumer is not a synchronous
child of the request that produced the row. Applied in
`local-event-outbox-dispatcher.service.ts` (`withOutboxTraceContext`,
`traceCarrierOf`, `startLinkedSpan`). Notification jobs that already call
`injectJobTraceContext` keep working; a payload with no carrier dispatches as a
root, which is a broken link, not a lost job.

---

## 9. No-change checklist (verified)

| File                                           | Why no edit                                                                                                                                                                                                             |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/nest/schema/src/index.ts`            | it re-exports the `global` barrel; only the platform barrel changes (§1.2)                                                                                                                                              |
| `apps/api/tier/*/src/app.module.ts`            | tracing starts at process import (`register`); there is no request-scoped tracer to inject and no module to import                                                                                                      |
| `apps/api/tier/bff/src/bff.module.ts`          | `PlatformMetricsModule` and `AlertsModule` are already imported; the new controllers, providers and `serviceLifecycle` live inside them                                                                                 |
| `packages/contracts/bff/index.ts`              | the metric/trace procedures extend the existing `metricsContract`, and the alert fields extend `alertsContract`; both are already imported and mounted. No new namespace, no `BffContractShape` entry, no barrel export |
| root `package.json`, `bun.lock`, `turbo.json`  | no dependency or task changed; the OTel packages were already in `apps/api/shared/package.json`                                                                                                                         |
| `infra/docker/builder/api/Dockerfile.api.prod` | the image runs the app from source (`bun run start`); the new modules are picked up by the existing pruned workspace, no preload seam is needed                                                                         |

## 10. Validation performed (B04-owned work)

Run from the worktree, one workspace at a time:

| Command                                                                                                                                                                                                                                                                 | Result                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd apps/api/shared && bun check --no-script`                                                                                                                                                                                                                           | ✓ no type errors (580 files)                                                                                                                    |
| `cd apps/api/shared && bun lint`                                                                                                                                                                                                                                        | ✓ 0 errors                                                                                                                                      |
| `cd apps/api/shared && bun --bun x vitest run src/core/observability src/core/modules/notifications/alert-rules.spec.ts src/core/modules/notifications/on-call/escalation.service.spec.ts src/core/modules/events/outbox/local-event-outbox-dispatcher.service.spec.ts` | ✓ 6 files, 70 tests                                                                                                                             |
| `cd packages/nest/schema && bun check --no-script`                                                                                                                                                                                                                      | ✓ no type errors (116 files)                                                                                                                    |
| `cd packages/nest/schema && bun --bun x vitest run src/ownership/table-ownership.spec.ts src/__tests__/global-migrations.spec.ts`                                                                                                                                       | ✓ 17 tests                                                                                                                                      |
| `cd packages/nest/schema && bun run build:types`                                                                                                                                                                                                                        | ✓ 105 entries                                                                                                                                   |
| `cd apps/api/tier/bff && bun check --no-script`                                                                                                                                                                                                                         | ✓ no type errors (743 files)                                                                                                                    |
| `cd apps/api/tier/bff && bun lint`                                                                                                                                                                                                                                      | B04 files clean; the workspace still exits 1 on **out-of-scope** pre-existing errors in `modules/access-review` / `modules/platform-audit` (11) |
| `cd apps/api/tier/bff && bun --bun x vitest run src/modules/alerts src/modules/platform-metrics src/clients/service-registry.spec.ts`                                                                                                                                   | ✓ 13 files, 116 tests                                                                                                                           |
| `cd apps/dashboard && bun check --no-script`                                                                                                                                                                                                                            | ✓ no type errors (1,214 files)                                                                                                                  |
| `cd apps/dashboard && bun lint`                                                                                                                                                                                                                                         | ✓ 0 errors                                                                                                                                      |
| `cd apps/dashboard && bun --bun x vitest run src/domains/platform-metrics 'src/app/(app)/settings/alerts'`                                                                                                                                                              | ✓ 4 files, 45 tests                                                                                                                             |
| `docker compose config -q`                                                                                                                                                                                                                                              | ✓ valid after the collector/Tempo include                                                                                                       |

Formatting: `bun fmt --check` clean on every B04-touched path.

Intentionally not run: the repo-wide gate. No migration was executed against
the running dev database; the dev stack was not restarted.

## 11. What is honestly unsupported after this bundle

1. **Collector down / no endpoint.** A tier with no `OTEL_EXPORTER_OTLP_ENDPOINT`
   starts no SDK; spans are not produced. The trace explorer reports
   `configured: false` / `reachable: false` and disables search. It never renders
   an empty result as "no traces".
2. **Sampling.** Default is parent-based 10 % (`OTEL_TRACES_SAMPLER` /
   `OTEL_TRACES_SAMPLER_ARG` override). A sampled-out trace is genuinely absent;
   the UI cannot distinguish it from "not yet exported" and says so.
3. **External trace store.** Trace history lives in Tempo, not Postgres. Deleting
   the Tempo volume deletes history; the metric store and the trace store have
   independent retention.
4. **No backfill.** Metric samples start at the sampler's first successful tick.
   A range before `retentionFrom` is `coverage: none` (unknown), never zeros.
5. **Container metrics need a background credential.** The BFF background sampler
   always writes the DB baseline; its Docker leg needs
   `OBSERVABILITY_BACKGROUND_API_KEY` (§0). The fallback is implemented and
   scoped to background fibers only. Without the key the container series are
   empty and the status says "container metrics unavailable: …".
6. **Legacy platform alerts are incomplete in the background.** The evaluator's
   service fan-out has no caller identity; `platformNotChecked` / `platformDenied`
   name the sources. The live `/metrics` summary still shows those alerts on
   demand, but the background rule engine cannot dispatch them until the
   credential above exists.
7. **Evaluator health is not yet on the alerts screen header.** The overview
   contract carries `evaluator` and `escalationPolicies`; the rule editor uses the
   policies and conditions, but `alert-control-panel.tsx` does not yet render the
   `running` / `lastSuccessAt` / `lastError` line. UI-only follow-up.
8. **Metric-condition rules are service-scoped.** `scope: 'service'` +
   `serviceId` is required, because a platform-wide `container.cpu` would have no
   single subject. A future platform-scoped rule kind would need a subject model.
9. **Trace → logs/requests links are attribute-driven.** A span links to service
   logs, a release, the requests ledger or an incident only when it carries
   `deployer.service_id` / `deployer.deployment_id` / a request id /
   `deployer.incident_id`. Plain auto-instrumented spans carry none; the UI says
   "no linked attributes" rather than inventing a destination.
