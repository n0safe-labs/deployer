# 34 — Platform operational metrics

> **Status:** implemented in `apps/api/tier/bff/src/modules/platform-metrics` and the
> dashboard's `/metrics` route. **Answers:** what is this deployment doing, and which
> threshold has an operator crossed? **Not:** a time-series database, an alert router or an
> inventory of every entity in the product.

## 34.1 Two surfaces, one snapshot

| Surface | Method and path | Format | Auth |
| --- | --- | --- | --- |
| Console summary | `GET /platform/metrics/summary` | JSON (`PlatformOperationalSummary`) | session or API key with `analytics:read` |
| Prometheus scrape | `GET /metrics` (BFF origin, outside the oRPC prefix) | Prometheus text `0.0.4` | session or API key with `analytics:read` |

Both read the same `PlatformMetricsService.snapshot()`. The text endpoint is a plain Nest
controller because Prometheus does not speak the JSON contract; the JSON endpoint is an
oRPC procedure under the `metrics` namespace, kept separate from the user-WIP platform readiness contract.
A count shown on the dashboard and a count scraped by Prometheus therefore cannot disagree
about what was read.

### Why `/metrics` is not public

The BFF is the platform's only public HTTP surface, so `/metrics` would otherwise be reachable
through the ingress. It requires `analytics:read` — the catalogue's "see platform metrics, usage
and activity" capability, held by the platform-read bundle.

The snapshot fans out to the services **as the caller** (`serviceAuthHeaders`). The derived
ingress token (`X-Deployer-Ingress-Token`) identifies Traefik, not a person or a key; a scrape
presenting only that token has no actor, so every service leg would be anonymous. A machine
scrape therefore uses an **API key** — the platform's existing machine-token convention, sent as
`Authorization: Bearer dk_…` or `x-api-key` — and a person may use a session cookie. The same
`SessionResolver` and `AccessPolicy` the procedures use decide the request.

A missing or invalid credential is `401` (with `WWW-Authenticate: Bearer`); a valid caller
without `analytics:read` is `403`. Both bodies are `text/plain`, not a metric body. A defect
while composing an authorised scrape answers `200` with one `deployer_platform_metrics_error 1`
series, matching the node agent: a `500` is recorded by Prometheus as a gap and is
indistinguishable from "the endpoint was never there".

`analytics:read` gates the endpoint, not every service leg. The runtime's platform-backup read
needs a platform operator/admin role, so a viewer key gets `denied: ['backups']` and no backup
alert. Use an operator/admin API key when the scrape must include backup signals; the response
says which blocks a narrower key could not read.

Example scrape configuration (the credential file contains the API key):

```yaml
scrape_configs:
  - job_name: deployer-platform
    metrics_path: /metrics
    authorization:
      credentials_file: /etc/prometheus/deployer-api-key
    static_configs:
      - targets: ['deployer-api:3007']
```

## 34.2 What is read, and from where

| Block | Source | Shape |
| --- | --- | --- |
| deployments | global `deployments` table | one `GROUP BY status` count |
| deployment alerts | global `deployments` table + `services` names | one bounded recent window (`200`) for the failure streak and scanner verdict |
| queue | global `deployment_queue_jobs` + `deployment_dead_letter_jobs` | one status count + one dead-letter count |
| inventory | global `groups`, `projects`, `services` tables | three `count(*)` queries |
| fleet registry | `fleet` service `nodes.listServers` | the registry rows |
| fleet engine | `fleet` service `cluster.listNodes({ includeDown: true })` | the engine inventory |
| backups | `runtime` service `platformDbBackup.list` | destination, newest attempt, newest completed, last drill |
| certificates | `fleet` service `reachability.listCertificates` | the fleet's last probe per verified domain |
| API keys | `identity` service `apiKey.list` | **the caller's own keys only** (see §34.6) |

The counts are platform-wide, read-only queries over the global tables; the project/runtime
service lists are scoped to the caller's membership and would report `0` for a populated
platform to a viewer with no projects. The BFF is already a reader of these tables (platform
audit, incidents, status page), and the counts define no entity rule and write nothing.

Fleet, backup and certificate facts come from the services that own them. This module does not
re-derive "is a node up?", "is a backup valid?" or "is a certificate expiring?" from raw rows; it
uses the state the owner reports and only applies the alert threshold.

Every family is bounded: one query per family where the database can answer it, at most nine
parallel reads per snapshot. There is no per-service or per-node read.

## 34.3 Prometheus series

Cardinality is fixed. No label is a node, service, host, token or release id — a subject belongs
in the JSON summary, where the console can link to it. A changing fleet must not fill a scraper
with dead series.

| Series | Type | Meaning |
| --- | --- | --- |
| `deployer_platform_summary_generated_timestamp_seconds` | gauge | when the snapshot was composed |
| `deployer_platform_source_checked{source}` | gauge | `1` read, `0` not checked or denied |
| `deployer_platform_deployments{status}` | gauge | release attempts by status |
| `deployer_platform_deployments_total` | gauge | every release attempt |
| `deployer_platform_queue_jobs{state="ready\|running\|dead"}` | gauge | durable deployment jobs |
| `deployer_platform_inventory{kind="groups\|projects\|services"}` | gauge | stored platform entities |
| `deployer_platform_fleet_registry_nodes{state}` | gauge | registry rows by status |
| `deployer_platform_fleet_engine_nodes{state}` | gauge | engine inventory by state |
| `deployer_platform_fleet_engine_roles{role}` | gauge | engine inventory by swarm role |
| `deployer_platform_backup_destination_configured` | gauge | off-host destination configured |
| `deployer_platform_backup_destination_healthy` | gauge | destination probe passed; omitted when unprobed |
| `deployer_platform_backup_last_success_timestamp_seconds` | gauge | newest completed archive |
| `deployer_platform_backup_last_drill_timestamp_seconds` | gauge | most recent restore drill |
| `deployer_platform_certificates{status}` | gauge | probed certificates by fleet status |
| `deployer_platform_certificates_expiring_soon` | gauge | parsed `notAfter` within 14 days |
| `deployer_platform_api_tokens{scope="caller",state}` | gauge | the caller's own API keys |
| `deployer_platform_alerts_complete` | gauge | `1` only when every alert source was checked |
| `deployer_platform_active_alerts{code,severity}` | gauge | active alert signals |

`deployer_platform_source_checked` is the honesty contract: a family is emitted only when its
source was checked, and a missing family is not a zero. `deploymentAlerts` is a separate source
from `deployments`: missing release counts do not make the alert list incomplete, while a failed
recent-window read does. `deployer_platform_alerts_complete` says whether the zero-count alert
series is meaningful; when it is `0`, only active alert series are emitted.

## 34.4 Alert codes and thresholds

Severity uses the same two levels as the inbox and the status page:

- **blocking** — the platform is down, or data loss / an outage is already in progress;
- **action** — an operator should act before it becomes one.

Every alert is `{ code, severity, subject, message, since }`. `since` is the instant the data
proves the condition began; `null` means the transition time is not recorded, never "it began
now".

| Code | Severity | Trigger | `since` |
| --- | --- | --- | --- |
| `node-down` | blocking | a `cluster.listNodes` row reports `state: down` | `null` (the engine reports current state) |
| `deployment-failure-streak` | blocking | **3** consecutive `failed` releases at the head of the recent window, per service | the oldest failure in the streak |
| `backup-failed` | blocking | the newest archive has `status: failed` | the archive's `createdAt` |
| `backup-overdue` | action | no completed archive, or the newest completed one is **more than 7 days** old | seven days after the last completed archive (`null` when none exists) |
| `certificate-expiring` | action | a parsed `notAfter` is **within 14 days** | the later of `notBefore` and the 14-day window start |
| `certificate-expired` | blocking | a parsed `notAfter` is in the past, or fleet reports `expired` without a time | `notAfter`, or `null` when not recorded |
| `api-token-expiring` | action | an **enabled** API key expires **within 14 days** | the later of the key's `createdAt` and the 14-day window start |
| `api-token-expired` | blocking | an enabled API key is past its expiry | the key's `expiresAt` |
| `scanner-gate-blocked` | action | the newest release of a service recorded `metadata.securityScan.status = "blocked"` | the release's `createdAt` |

The thresholds are exported constants in `platform-metrics.model.ts`, so the docs, the tests and
the console copy cannot silently drift.

The failure streak and scanner alerts intentionally look only at the newest release per service.
A later success ends the condition; there is no write to resolve it. The recent window is 200
rows, so a streak that reaches the start of the window is counted only within that window.

## 34.5 Missing data is not a zero

The JSON payload names every source that did not answer:

- `notChecked` — the read failed (timeout, unreachable, 500). A retry may fix it.
- `denied` — the caller's role may not read that source. A retry will not fix it.

The corresponding block is `null` (or its fields are), never `0`. The dashboard renders
`NotChecked` and a "not permitted" notice above the counts; the Prometheus body emits
`source_checked{source="…"} 0` and withholds the family.

A refusal from a service leg is classified by `code: FORBIDDEN` or `status: 403`; everything else
is an outage. This is the same rule the settings and network screens use.

## 34.6 Known limits (honest)

- **API keys are caller-scoped.** The identity service exposes only the caller's own keys
  (`apiKey.list`), so the token alert and `api_tokens` series say `scope="caller"`. There is no
  platform-wide key inventory to read; do not present this as one.
- **Certificates use the fleet's probe.** A certificate the fleet could not read has status
  `missing` and no `notAfter`; it gets no expiry alert because there is no expiry to compare. The
  summary still counts it as missing.
- **Backups are manual.** "Overdue" is a 7-day policy, not a scheduler: the platform does not
  run backups automatically, so the alert says the last successful archive is old rather than
  that a job failed to run.
- **No history.** Every read is a current snapshot; there is no stored time series, no alert
  acknowledgement and no delivery. Prometheus is the history store, the inbox is the
  acknowledgement queue.
- **One node's engine view.** `cluster.listNodes` is the fleet service's inventory; the engine
  state is whatever that read reports. A fleet that cannot answer is `notChecked`, not "no
  nodes".
- **The Prometheus endpoint requires a caller.** There is no token-only scrape, because the
  service fan-out must be authorised as someone. Use an API key with `analytics:read`.

## 34.7 Dashboard

`/metrics` (rail: Metrics, `g o`) renders the summary and the active alert signals:

- alert rows link to the page that can act on them (`/fleet/nodes`, `/releases`,
  `/backups`, `/network/certificates`, `/access/keys`);
- the summary panels show releases, queue, inventory, fleet, backups, certificates and the
  caller's API keys;
- the page refetches at most every **30 seconds** and has a manual Refresh; there is no tighter
  polling and no SSE for this surface.

The page is client-rendered like the other operational screens and reads the oRPC summary, not
the Prometheus body.

## 34.8 Tests

`apps/api/tier/bff/src/modules/platform-metrics` covers:

- Prometheus escaping (`\`, `"`, newline), the trailing newline, and withholding an unchecked
  family;
- summary aggregation for fleet, backups, certificates and API keys;
- every alert threshold (node down, streak of 3, backup failed/overdue, certificate 14-day and
  expired, API key 14-day and expired, scanner block);
- missing-data honesty (failed sources become `null` and `notChecked`; a 403 becomes `denied`);
- `/metrics` behaviour for anonymous (`401`), forbidden (`403`) and authorised (`200`,
  `text/plain; version=0.0.4; charset=utf-8`) callers.

No test starts a live stack; the repository, service clients and session/policy are fakes.

## 34.9 Non-goals

- **No alert delivery or acknowledgement.** This module derives signals; it does not page,
  email, webhook or own incident state. The inbox and the operator webhook relay remain the
  delivery and acknowledgement paths.
- **No history or trends.** A snapshot is current truth, not a time series. Use the scrape and
  Prometheus for history; do not add a metrics table for this surface.
- **No per-service or per-node series.** CPU, memory, container and mesh counters belong to
  service observability, the node agent and the runtime's own feeds. This endpoint reports
  platform aggregates and alert signals only.
- **No new schema, migration or writer.** The counts are read-only queries; the alert list is
  derived on read and disappears when the evidence does.
- **No automatic remediation.** Nothing here restarts a node, retries a backup or renews a
  certificate. The console links to the page where a person acts.
- **No public scrape.** A token-only or anonymous scrape is not supported; see §34.1 for why.
