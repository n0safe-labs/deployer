# 29 — Real-business capability plan

The Affluences import (`28`) left five blocking gaps and a tail of smaller ones. This is the
implementation plan, in the order a customer hits them, with the acceptance test for each.

A capability is "done" when it is: representable (schema/storage), configurable (settings/API, with
tiers and enforcement), validated (refusals with reasons), visible (impact/explain/preview), and
reversible (rollback or unset). Anything less is marked partial.

## Status at this build

| #   | Capability                     | Status                                                                                                                                                                            |
| --- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Scheduled workloads            | **implemented** — schema 0069, multi-step runs, cron/interval + DST + overlap, Docker + Swarm one-shot executors, leader-lease loop, runtime API, console screen                  |
| 2   | Groups in config-as-code       | **implemented** — schema, plan/diff/generate, transactional apply, non-empty removal refused                                                                                      |
| 3   | Per-environment image          | **implemented** — `runtime.image` (environment scope) + runtime mapping + tests                                                                                                   |
| 4   | External secret stores         | **partial** — `secret://` refs resolved at deploy via `env`/`file`/`gcp`/`vault`/`aws` providers; provider storage pending                                                        |
| 5   | Metrics scrape config          | **implemented** — settings + pure descriptor + `GET /observability/scrape`; no BFF screen                                                                                         |
| 6   | Per-environment group settings | **implemented** — read query, patch body, UI selector                                                                                                                             |
| 7   | Namespace isolation            | **decided** — Kubernetes namespaces in the repo carry no NetworkPolicy, so logical groups are faithful; per-group networks are optional hardening                                 |
| 8   | Sidecars                       | **implemented** — sidecars + config-file mounts on the compose path; single-container runners refuse them; multi-node needs shared storage for files                              |
| 9   | UDP routes                     | **implemented** — compiler `udp` document, route protocol, migration 0068, fleet publish, BFF contract                                                                            |
| 10  | Split-route UI                 | **implemented** — `/network/routes` with weighted split editor + external origins                                                                                                 |
| 11  | Chat/webhook notifications     | **implemented** — operator-wide webhook (env-configured, HMAC, bounded retry/dedupe) on deployment success/failure and schedule failure; project Slack/webhook settings unchanged |

## 1. Scheduled workloads

The vocabulary exists in `component.schema.ts` (`runner.kind: 'schedule'`, cron, timezone,
overlap, retries, timeout, TTL) and nothing persists or executes it.

Design:

- `service_schedules` table: `service_id`, `name`, `enabled`, `cron`/`interval`, `timezone`,
  `overlap` (`skip|allow|replace`), `command`, `retries`, `timeout_seconds`, `ttl_seconds`,
  `concurrency`, `row_version`.
- `service_schedule_runs`: `schedule_id`, `started_at`, `finished_at`, `exit_code`, `status`,
  `container_id`, `log_ref`, `trigger` (`clock|manual|webhook`).
- Executor: reuse the runner's image/env resolution; start a **one-shot** container with restart
  `none`, wait for exit, record the run. Swarm and docker runners each get a `runOnce` method.
- Scheduler: one Effect fiber per runtime node owning due schedules (leader lock in the DB), with
  overlap enforced server-side and catch-up policy.
- API: CRUD + `run-now` + `runs` + signed `POST /schedules/:id/trigger` for delegated schedulers
  (k8s CronJob/Argo/Temporal). One schedule record, three ways to fire it.
- UI: schedule list per service, cron/interval builder, overlap, history with exit codes.
- Acceptance: Affluences' 65 CronWorkflows/CronJobs import as schedules; a missed run is visible as
  missed; a failed run reaches the inbox; pause/resume and run-now work; a CronWorkflow with a DAG
  is explicitly refused (job-step model is a separate capability).

## 2. Groups in config-as-code

`deployer.yaml` has project/env/services only; the group tree is API-only.

Design:

- `groups: [{ name, parent?, settings? }]` at project level; a service gains `group`.
- `manifest.plan` diffs groups (create/update/remove), rejects deleting a group with services, and
  detects a service moved between groups.
- `apply` creates groups in parent order, assigns services, then writes group settings through the
  same validated path as the API.
- Drift: a group or membership that differs from the file is reported, never auto-deleted.
- Acceptance: the Affluences 27-group tree round-trips (generate → apply → plan = empty); a renamed
  group is a rename, not delete+create; the file cannot delete a non-empty group.

## 3. Per-environment image (implemented)

- `runtime.image`, scope `environment`, `consumer: plan`, validated as an image reference.
- `applySettingsToSavedService` maps it onto `providerConfig.image`; unset is a no-op so the base
  image is revealed, never deleted.
- Tiers: a group can default it, an environment overrides, `enforced` locks it.
- Acceptance: two environments run different tags; impact names the image change; clearing the
  environment value returns to the base image. Tests cover set and unset.

## 4. External secret stores

- `secret_providers` table (kind `gcp|vault|aws|azure|env|file`, config, credentials encrypted).
- `SecretProvider` port in capabilities: `exists(ref)`, `resolve(ref)`; refs are
  `secret://<provider>/<key>[#version]` in env values. Parsing and the `env`/`file` providers live
  in `packages/capabilities/src/secret-ref.ts`; `file` reads
  `${DEPLOYER_SECRET_FILE_ROOT:-/run/secrets}/<key>` and cannot escape that root.
- Resolution at deploy, when the runner's env is assembled (`resolveJobEnvironment` in
  `deployment.service.ts`, after the build/runtime split): the stored snapshot keeps the ref, and
  only the resolved value reaches the workload. An unresolvable ref fails the deployment naming the
  env key, the provider and the secret key; no value is logged or read back by the API.
- GCP Secret Manager is implemented against the REST API, with no SDK and no service-account file.
  A ref is `secret://gcp/<secret>[#<version>]` (version defaults to `latest`); the secret id must
  match `[A-Za-z0-9_-]+`, so a nested key is refused. `resolve` calls
  `GET https://secretmanager.googleapis.com/v1/projects/<project>/secrets/<secret>/versions/<version>:access`
  and decodes the base64 `payload.data` as UTF-8; `exists` calls the version resource and maps
  200/404 to true/false. Auth is a bearer token from `GOOGLE_OAUTH_ACCESS_TOKEN`; a missing token is
  refused with that variable named. Tokens are cached only in the provider closure and only until
  the JWT `exp` claim. The provider is registered by `defaultSecretProviders` only when
  `DEPLOYER_GCP_PROJECT` is set; errors name provider/secret/version, never the value or token.
  See `packages/capabilities/src/gcp-secret-provider.ts`.
- Vault is `secret://vault/<path>#<field>[@<version>]`, reading KV v2
  `GET <VAULT_ADDR>/v1/<mount>/data/<path>[?version=N]` (`DEPLOYER_VAULT_MOUNT`, default
  `secret`); the field defaults to `value`. AWS Secrets Manager is
  `secret://aws/<secretId>#<field>` (no field = the raw `SecretString`), calling `GetSecretValue`
  with SigV4 signed by WebCrypto from `AWS_REGION`/`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`
  and optional `AWS_SESSION_TOKEN`. Both providers are registered only when their configuration
  is complete. Errors name provider/secret/field/status, never a value or credential.
  See `packages/capabilities/src/vault-secret-provider.ts` and
  `packages/capabilities/src/aws-secret-provider.ts`.
- Providers ship incrementally: `env` and `file` first (real, testable, implemented), GCP Secret
  Manager next (implemented, REST + OAuth token), then Vault and AWS (implemented, REST + token /
  SigV4). A new backend is one more provider in `defaultSecretProviders`; the runtime path does
  not change.
- Acceptance: the 412 Affluences secret env keys reference GSM; a missing key fails the plan with
  provider/key named; rotation is a redeploy with a diff; no value appears in logs or reads.

## 5. Metrics scrape configuration

- Settings: `observability.metrics.enabled`, `.path`, `.port`, `.intervalSeconds`, `.scheme`.
- Consumer: a resolved scrape descriptor exposed by the runtime (`/internal/telemetry/scrape`) and
  written into the node's discovery for Prometheus/VM/OTLP.
- Validation: path starts with `/`, port is declared, interval > 0; `enabled` requires a port.
- Acceptance: 50 Affluences targets get a descriptor; a target with no port is refused; the
  descriptor changes are visible in impact.

## 6. Per-environment group settings (implemented)

- Read accepts `envKind`; patch accepts `envKind`; unscoped values apply everywhere and a
  matching environment value wins inside the same group.
- Enforcement follows the environment: a production lock does not lock staging.
- The panel has an environment selector; the group schema's env kind is now any environment name.
- Acceptance: a production value does not leak to staging; the ladder and explain name the source.

## 7. Namespace isolation (decision)

Groups are logical: services share the project network. Options: one network per group (cheap,
Docker-native) or a hard isolation tier (separate project, per-tenant networks). Recommend network
per group plus an option to pin a group to a node label; acceptance is "a service in group A cannot
resolve a service in group B unless a dependency edge exists".

## 8. Sidecars

Add a `component.kind: 'sidecar'` to the service model: same pod, its own image/env/resources,
restarted with the main container. The `compose` service type remains the escape hatch. Acceptance:
the `redis + redis-exporter` pod imports without a compose file.

## 9. UDP routes

`ingress_routes.protocol` gains `udp` (migration + check), the compiler emits
`udp.routers/services`, publish includes the UDP document, and route validation requires a host:port
without path/middleware. Acceptance: the Affluences `IngressRouteUDP` compiles and publishes.

## 10. Split-route UI

The compiler and API support weighted backends; the routes screen does not exist yet. Build it with
the chains UI: backends with service/port/weight, sum = 100 enforced in the form.

## 11. Chat/webhook notifications

An outbound transport on deployment/degraded/schedule-failed events: a webhook URL + secret per
project, retries with a dead-letter row, and a test-send. In-app + push already exist; this closes
the "alert channel" expectation.

## Also implemented for the Full Plan

- **External-origin routes** (`externalUrl`) for ExternalName/CDN backends.
- **Config-file mounts** (ConfigMap parity) on the compose path.
- **Multi-step schedules** (ordered steps, per-step results).
- **Full import plan** (`28b`): 98 services, 81+43 routes, 65 schedules, 381+31 secret refs,
  35+17 scrape targets, 1 sidecar, 4 config files — validated with 0 problems.

## Order

1 → 2 → 4 are the customer categories (data, platform teams, regulated). 5 → 11 are follow-ups that
make the product credible but do not block an import. Each ships with its acceptance test; none is
declared done from a schema alone.
