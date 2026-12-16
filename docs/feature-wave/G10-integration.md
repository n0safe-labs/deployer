# G10 integration — Runtime operator workspace, network & fleet ops

Bundle **G10** of the feature wave. Worktree `/Users/mathis/.local/share/opencode/worktree/gwave`,
branch `gwave`. No manager or worker committed or pushed. Shared files listed below were not
edited by workers.

## Slots and tables claimed

- **0313** `packages/schema/migrations/global/20261216011400_0313_container_metric_history/migration.sql`
  adds `container_metric_samples`.
- **0314** `packages/schema/migrations/global/20261216011500_0314_terminal_and_dev_session_history/migration.sql`
  adds `terminal_sessions`, `terminal_session_events`; widens `dev_session_events_event_type_check`
  with `command` and `exit`.
- **0315** intentionally unused (DNS credential validation persists on existing
  `dns_providers.credentials/config/state` JSONB; provider capability derived from
  `apps/api/tier/fleet/src/shared/dns/dns-provider-capabilities.ts`).
- **0316** `packages/schema/migrations/global/20261216011700_0316_cloud_fleet_lifecycle/migration.sql`
  adds `cloud_account_validations`; `cloud_servers.adoption_proof_hash/adopted_at/adopted_by`;
  `runtime_logs.node_id` + index; `docker_task_history.source`.
- **0317** `packages/schema/migrations/global/20261216011800_0317_schedule_placement_runbook_handlers/migration.sql`
  adds `service_schedules.placement`; widens `runbook_actions_kind_check` with `approval`, `wait`;
  adds `runbook_approvals.action_run_id` with partial unique indexes.

New tables needing ownership entries: `container_metric_samples`, `terminal_sessions`,
`terminal_session_events`, `cloud_account_validations` (see §1). No existing migration edited.

## What is real

### 1. Container operator controls

- Process signals: runtime `containers.processes.signal` (validated signal allowlist + pid) runs a
  real `kill -s <SIG> -- <pid>` exec inside the container; failures map `RuntimeNotFound` (no such
  process) / `RuntimeInvalid` (exec/daemon); BFF passthrough; Processes tab signal control replaces
  the unsupported alert.
- Terminal resize: runtime `containers.terminal.resize` validates cols/rows and resizes when the
  session transport exposes a real resize handle; current `packages/docker` `ExecShape.interactive`
  returns only a raw stream with no Docker `Exec` resize handle, so the manager returns a typed
  `RuntimeInvalid` naming `docker-exec-resize` and the manual `stty rows <r> cols <c>` path (never
  fake success). UI explains the refusal and shows errors.
- File edit + binary upload: `dockerContainerWriteFileBodySchema` accepts optional `encoding`
  (`utf8` default, `base64` binary-safe, bounded/invalid refused typed); BFF passes encoding; Files
  tab supports editing/saving text files and uploading binary files (base64 conversion/limits in
  `domains/containers/models.ts`).
- Persisted metric history: metrics stream writes throttled measured samples to
  `container_metric_samples` (pruned retention; failed writes log and never invent zero rows);
  runtime `containers.metricsHistory` reads persisted rows (DB failure → typed `RuntimeConflict`);
  BFF read + Overview tab history chart alongside live samples.

### 2. Durable terminal/exec & dev-session history

- Terminal history: `TerminalSessionManager` persists session open/close metadata and bounded
  redacted events (input/output/status/error/exit with truncation + redaction flags) to
  `terminal_sessions` / `terminal_session_events` via a Drizzle repository; replay survives restart.
  Query APIs `containers.terminal.sessions`, `containers.terminal.history` (+ BFF/UI) enforce
  container read/exec access and tenancy; DB failure is typed (`RuntimeConflict`), missing session
  `RuntimeNotFound`.
- Dev-session history: `dev_session_events` check/constants widened for `command`/`exit`; service
  exposes bounded redacted event + command/exit timeline (`devSessions.history`, BFF + panel);
  repository stores metadata for command/exit rows.
- Keepalive heartbeat: dashboard `dev-session-panel` schedules bounded heartbeats while it holds
  the one-time reveal token (interval < heartbeat timeout, stops on unmount/stop/session change,
  never persists/logs token, errors surfaced); pure decision helper in `domains/dev-sessions/keepalive.ts`.
- Capability-aware dev sessions: Docker runner probe performs a real engine ping/info + exec
  capability check plus provisioner isolation fact; explicit facts only — missing exec/isolation
  refuses `dev_sessions_unsupported` naming the missing fact; Kubernetes/Nomad/Compose refused.

### 3. Network & edge operations parity

- Cloudflare/named tunnel detail: fleet `getTunnel` returns real ingress routes
  (`configurations.get`), connectors (`connections.get`), health count and explicit
  `traffic: { available: false, detail }` (Cloudflare exposes no traffic counters here) with
  `notChecked`/soft errors on provider failures; BFF `network.tunnelDetail`; dashboard tunnel
  detail sheet.
- Docker networks: runtime `dockerNetworks` create/remove/connect/disconnect via `DockerHost`
  raw dockerode (`bridge|overlay`, built-ins refused, engine ping checked, errors mapped to
  `DockerNotFound/DockerInvalid/DockerConflict/DockerUnavailable`); new
  `DockerNetworksController` (`requireAuth` + `accessRequired` + operator platform role); BFF
  network procedures with operator role + delegated access + audit; dashboard `/fleet/networks`
  create/connect/disconnect/remove UI.
- Multi-provider DNS credentials + `replaceToken`: capability table + live credential validation
  before persist for Cloudflare (token verify) and Route53 (SigV4 `ListHostedZones`); unsupported
  providers/missing required fields refused typed (`FleetInvalid`) naming capability/fields; secrets
  redacted; write-only credential fields in BFF/dashboard; `replaceToken` accepts Cloudflare token
  or Route53 credential pair.
- Middleware `envKind`: fleet ingress validates against `production|staging|development|custom`
  (DB CHECK enum) before store calls with typed `FleetInvalid`; BFF ingress contract enum;
  dashboard select constrained.
- ACME HTTP-01: checklist and issuance return typed `CertificateIssuanceRefused` code
  `challenge_unavailable`, dependency `traefik-http-01-solver` (non-wildcard; wildcard names DNS-01)
  because no fleet-side Traefik HTTP-01 token solver exists; DNS-01 unchanged.

### 4. Cloud & fleet lifecycle

- Unowned server adoption: fleet `cloudContract.servers.adopt` + BFF
  `provisioning.adoptServer` + dashboard adopt sheet. Ownership proof is an operator-supplied nonce
  written at the provider (`deployer-adopt-proof` label on Hetzner; `deployer-adopt-proof:<proof>`
  tag on DigitalOcean); `hasAdoptionProof` verifies it against provider-reported labels before any
  row is written; SHA-256 proof hash stored on `cloud_servers` (`adoption_proof_hash`, `adopted_at`,
  `adopted_by`) and re-verified on reconcile/destroy. Missing/mismatched proof → typed
  `FleetConflict`/`FleetInvalid` naming proof label + manual path; provider labels/tags are never
  mutated during adoption; DigitalOcean list is unfiltered so unowned droplets are visible.
- Cloud account validation history: `cloud_account_validations` table; every explicit probe and
  create/update token check appends redacted `valid/detail/checkedAt/actorId`; fleet
  `cloudContract.accounts.validations` + BFF `provisioning.accountValidations` + dashboard timeline
  panel; invalid provider probes persist `valid:false` with redacted detail.
- Live task-history recorder: `FleetTaskHistoryRecorder` subscribes to `DockerEngine.events.stream`
  as primary capture, mapping container events carrying swarm task labels
  (`com.docker.swarm.task.id/service.id/service.name/task.slot/node.id`, image) to persisted rows
  with `source: 'docker-event'`, `previousState`, `image` and state mapping (reconnect loop + retry;
  fingerprint unique index dedupes replay); listTasks polling remains startup/30s reconcile fallback
  with `source: 'poll'`; `docker_task_history.source` added; UI shows image/source and allows
  filtering.
- Node attribution + selector: BFF `FleetContainer/FleetVolume/FleetNetwork` carry nullable
  `nodeId/nodeName`; `nodeId` query filter on containers/volumes/networks. Containers/networks are
  attributed to the local node only when the mesh proves a single node; multi-node/unavailable/mesh
  merged rows stay null (`not recorded`, never fabricated); volumes keep local target `nodeId` with
  resolved `nodeName`. Dashboard node selector + node column on containers/volumes.
- Fleet-wide durable logs: `runtime_logs.node_id` stamped by collector from real mesh node identity
  (`NODE_AGENT.selfNodeId`, null when unbound) with index; runtime log read/explore queries support
  `nodeId` filter and return `nodeId`; new runtime `logsContract.stream` persists-stream across
  services/nodes with keyset `after/afterId`, `follow`, terminal `end`, and DB failure failing the
  stream; BFF `serviceObservability.logsStream` merges durable persisted stream + local Docker live
  tail; BFF service logs/history and `/logs` explorer resolve `nodeName`; dashboard service logs
  show node labels/selector.

### 5. Scheduling & runbook automation parity

- Schedule placement: `service_schedules.placement` (`docker|kubernetes|nomad`) persisted through
  runtime/BFF contracts, repositories, UI form; plan builds real K8s `batch/v1 Job` / Nomad batch
  specs and refuses missing placement fields; executor returns persisted failed-run refusal naming
  `kubernetes schedule executor` / `nomad schedule executor` as not wired in this runtime
  (no fake success; Docker/Swarm path unchanged).
- Validate/next-occurrence UI: schedule form calls server validate and shows parser refusal + next
  occurrences; placement inputs wired.
- Runbook handlers: extensible handler registry (`runbook.handlers.ts`) with existing six kinds;
  new `approval` gate (persisted action-scoped approval in `runbook_approvals.action_run_id`, run
  parked `pending_approval`, resumes only on listed-approver approve; reject/cancel/expire settles
  action; empty approvers persist failed `approval_unavailable`) and `wait` (real sleep/dry-run).
  `runbook_actions_kind_check` widened in Drizzle + migration + contracts + dashboard.
- Wildcard/org dedupe match: linear glob matcher for configured `dedupeKey`, bounded candidate
  query (50), mandatory org scope derived from service/project or explicit organizationId; org-wide
  runbooks match same org only; cross-tenant/org-less requests match nothing; active-run dedupe
  remains exact incoming key.
- Runbook delete control added to detail page wired to `useDeleteRunbook` with confirmation and
  typed denial/error display.

## Shared-file integration snippets (NOT applied — primary-owned)

### 1. Schema barrels, ownership, package exports

`packages/schema/src/global/runtime/index.ts` add:

```ts
export * from './container-metrics'
export * from './terminal-history'
```

`packages/schema/src/service/runtime/index.ts` add:

```ts
export { containerMetricSamples } from '../../global/runtime/container-metrics'
export {
    terminalSessionEvents,
    terminalSessions,
} from '../../global/runtime/terminal-history'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add:

```ts
    container_metric_samples: 'runtime',
    terminal_sessions: 'runtime',
    terminal_session_events: 'runtime',
    cloud_account_validations: 'fleet',
```

`packages/schema/package.json`: the `./*` export wildcard resolves
`@deployer/schema/global/runtime/{container-metrics,terminal-history}` like the other runtime
schema files; add explicit entries only if the build requires every runtime file to be named:

```json
        "./global/runtime/container-metrics": {
            "types": "./dist/types/global/runtime/container-metrics.d.ts",
            "import": "./dist/esm/global/runtime/container-metrics.mjs",
            "require": "./dist/cjs/global/runtime/container-metrics.js"
        },
        "./global/runtime/terminal-history": {
            "types": "./dist/types/global/runtime/terminal-history.d.ts",
            "import": "./dist/esm/global/runtime/terminal-history.mjs",
            "require": "./dist/cjs/global/runtime/terminal-history.js"
        }
```

`packages/contracts/runtime/modules/docker/index.ts` (optional re-export only; procedures are
reachable today via `dockerContract.networks.*`):

```ts
export {
    dockerCreateNetworkContract,
    dockerRemoveNetworkContract,
    dockerConnectNetworkContract,
    dockerDisconnectNetworkContract,
} from './networks'
```

No root contract barrel entries needed: all new procedures live inside existing routers
(`dockerContract.containers.*`, `dockerContract.networks.*`, `devSessionsContract`,
`observabilityContract`, `scheduleContract`, `runbookContract`, BFF `containers`, `devSessions`,
`network`, `fleet`, `provisioning`, `serviceObservability`, `logs`, `schedules`, `runbooks`).
The runtime `docker.module.ts` additive controller/provider registration is applied
(`DockerNetworksController`, `DockerNetworkOpsService`); it is feature-local wiring in the docker
domain module, not a root app registration.

### 2. Identity notification outbox → runbook system-dispatch hook (blocked)

`apps/api/shared/src/core/modules/notifications/notifications.module.ts` constructs
`NotificationDispatcher`; `apps/api/tier/identity/src/app.module.ts` is already modified by G06, so
workers did not touch it. When shared/G06 coordination allows, inject a `RunbookTriggerClient`
(mirroring `apps/api/tier/bff/src/modules/alerts/services/runbook-trigger.client.ts`: signs
`signSystemActorClaim({ source: 'identity-notification-dispatcher', deliveryId: input.eventId, aud:
'runtime' }, secret)`, calls `runbookSystemDispatchContract` with `SYSTEM_ACTOR_HEADER`,
logs/swallows signing/network errors, never logs the secret, zero-match stays no-op) and pass the
8th `NotificationDispatcher` arg:

```ts
;(input) =>
    triggerRunbooks
        .trigger(input)
        .pipe(Effect.provideService(PlatformSecret, secrets))
```

### 3. OpenAPI snapshot / SDK / API reference regeneration

Regenerate snapshot, SDK types/client and docs API manifest after integration for new
runtime/BFF/fleet procedures:

- containers: `processes.signal`, `metricsHistory`, `terminal.resize`, `terminal.sessions`,
  `terminal.history`, filesystem write `encoding`; BFF `containers.*` mirrors.
- dev sessions: `devSessions.history`; BFF `devSessions.history`.
- networks: runtime `dockerContract.networks.{create,remove,connect,disconnect}`; BFF
  `network.{tunnelDetail,dockerNetworks,createDockerNetwork,removeDockerNetwork,connectDockerNetwork,disconnectDockerNetwork}`;
  DNS provider write credential fields (`accessKeyId`, `secretAccessKey`, `sessionToken`, `region`,
  `endpoint`, `hostedZoneId`) and provider capability refusal; ingress `envKind` enum.
- fleet cloud/provisioning: adoption + validation history contracts; task-history `source`;
  service observability/logs `nodeId` attribution and fleet-wide stream.
- schedules: `placement` field on schedule schemas/views/create/update; runbook action kinds
  `approval`/`wait`, action approval `actionRunId`, and task-history source.

### 4. Literal allowlist regen

Run `bun --bun apps/dashboard/scripts/regen-literal-allowlist.ts` (review diff) and dashboard
`bun --bun vitest run src/i18n/messages/coverage.spec.ts` after integrating new dashboard copy
(container processes/files/terminal/overview, dev-session panel keepalive/history, network tunnels
detail / DNS providers / fleet networks create/actions, middleware envKind select, fleet provision
adoption/history, logs node attribution, schedules placement/validate/next-runs, runbooks
approval/wait/delete).

## Typed refusals, external dependencies, degraded paths

- **Containers**: terminal resize `RuntimeInvalid` naming `docker-exec-resize` + manual `stty` path
  (`packages/docker` exposes no retained resize handle); process signal exec failure
  `RuntimeNotFound`/`RuntimeInvalid`; metric/terminal history DB failure `RuntimeConflict`;
  terminal history missing session `RuntimeNotFound`; base64/oversize file write refused before
  exec. Cross-node/mesh propagation for new write/read operations not extended (local node works;
  remote node returns not-found/typed refusal) — primary/mesh follow-up.
- **Dev sessions**: `dev_sessions_unsupported` refusal names missing exec/isolation fact or
  unsupported runner (Kubernetes/Nomad/Compose); no fake support; history DB failure typed.
- **Network**: Cloudflare API errors soft `error`/`routesError`/`health.error` with `notChecked`,
  traffic explicitly `{available:false}`; tunnel detail missing config 404/1055 treated as empty
  routes with error; Docker network errors mapped to Docker typed errors; built-in networks refused;
  DNS validation live failures `FleetInvalid` (4xx/missing) or `FleetUpstreamFailed` (5xx/network),
  secrets redacted; unsupported DNS provider/missing credential field `FleetInvalid`;
  envKind `FleetInvalid` naming allowed values; HTTP-01 `CertificateIssuanceRefused` code
  `challenge_unavailable` dependency `traefik-http-01-solver` (persisted refused attempt), wildcard
  DNS-01 requirement.
- **Cloud/fleet**: adoption proof missing/short/bad id/disabled account `FleetInvalid`, missing
  account/provider server `FleetNotFound`, existing claim/proof mismatch `FleetConflict`, provider
  API failures via `cloudProviderFailure` (typed); validation history/list and log stream DB
  failures propagate/fail stream instead of fake success; unowned/attributed rows stay null when no
  real fact exists. External Hetzner/DigitalOcean/Cloudflare APIs remain dependencies.
- **Schedules/runbooks**: K8s/Nomad plan missing fields persisted failed run refusal; execution
  not wired returns persisted failed run naming `kubernetes schedule executor` / `nomad schedule
executor`; approval action empty approvers persisted failed `approval_unavailable`; wildcard match
  bounded 50, no org → zero match; handler without real adapter returns `unsupported`.

## Validation run

Worker targeted runs (all green):

- `packages/schema`: `bun --bun vitest run src/global-migrations.spec.ts src/global/runtime/g10-migrations.spec.ts src/global/runtime/schedule-runbook-migration.spec.ts` → passed.
- Runtime containers/dev-sessions/schedules/runbooks/observability/network targeted specs → passed
  (see per-worker lists; includes `docker.controller.authz.spec` 47 declared entries).
- Fleet cloud/DNS/tunnel/ingress/certificate/task-history/authz targeted specs → passed.
- BFF containers/dev-sessions/network/ingress/fleet/provisioning/logs/service-observability/runbooks targeted specs → passed.
- Dashboard containers/dev-sessions/network/fleet/schedules/runbooks/log model specs → passed.

Known expected failures until shared snippets are applied:

- `packages/schema/src/ownership/table-ownership.spec.ts` fails until §1 ownership entries land.
- `contract-surface.spec.ts` in fleet/runtime fails on pre-existing uncontracted `/app/v1/*`
  routes (`GET /app/v1/context`, `GET /app/v1/fleet/node`, runtime-app `/app/v1/runtime/*`) from
  concurrent G01 work, unrelated to G10 procedures.

## Blockers / primary actions

1. Apply shared snippets §1 (schema exports/ownership/package exports) before running schema
   ownership/barrel specs; `packages/schema/src/global/runtime/index.ts` and
   `service/runtime/index.ts` are shared.
2. Apply §2 identity outbox hook when G06/shared coordination allows (currently blocked by
   `apps/api/tier/identity/src/app.module.ts` G06 changes and shared notifications module).
3. Regenerate OpenAPI snapshot/SDK/docs (§3) and dashboard literal allowlist (§4); format/lint
   touched files; run full targeted suites after F4 lands.
4. Mesh/cross-node propagation for new container signal/history/resize/base64 write and runtime
   node id wiring for log/task attribution (if not bound at runtime) are follow-ups; see F4 notes.
5. `apps/api/tier/fleet/package.json`, `apps/api/tier/runtime/package.json` and other package.json
   modifications present in worktree are from concurrent G01/G06 work, not G10.

## Commit plan

None. No commits or pushes were made by any worker or manager; primary integrates and commits.
Suggested grouping if useful: (a) schema migrations + tables + contracts; (b) runtime container/
terminal/dev-session/metric services + tests; (c) fleet DNS/network/certificate/cloud/task-history/
logs services + contracts + tests; (d) BFF modules + contracts + tests; (e) dashboard domains/
pages/models + tests; (f) integration doc + docs.
