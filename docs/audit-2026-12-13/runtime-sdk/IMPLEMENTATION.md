# Implementation status — foundation slice

> **Date:** 2026-12-13, updated 2026-12-16. **Scope:** the Runtime API
> foundation, the Effect/Nest refactors, the app door wired into the node agent
> (disabled by default), and the bounded P0 remediations.
>
> The door is **not enabled by default**: it requires
> `NODE_AGENT_RUNTIME_ENABLED=true`. P0-3 (secrets in the shared local DB) and
> the remaining domain contracts are still open; see the end of this page.

## What was built

| Package                           | Path                             | What it is                                                                                                                                                                                                                                                                                           |
| --------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@deployer/runtime-app-contracts` | `packages/contracts/runtime-app` | The app-facing oRPC contract: `meta.info`, `meta.whoami`, `discovery.resolve`, `discovery.list`                                                                                                                                                                                                      |
| `@deployer/effect-unix`           | `packages/effect/unix`           | Framework-free Effect Unix transport (`Context.Service` + `static live`): `OpenAPIHandler`, workload auth port before the handler, per-request context port, body limit, request id, health, optional spec, bind/stale-socket/chown/chmod/drain/unlink. Its Nest binding lives in the consuming app. |
| `@deployer/runtime-sdk`           | `packages/runtime-sdk`           | Typed TypeScript client: oRPC `OpenAPILink` over a Unix-socket `fetch`, `whoami`, `info`, `discovery`, normalized errors, token redaction, `isAvailable()`, `close()`                                                                                                                                |

Also:

- `examples/runtime-raw-protocol/` — the SDK-less example: `whoami.ts` with
  `node:http` + `socketPath`, and `curl.sh`. No SDK import.
- An end-to-end test in `packages/effect/unix/src/runtime-sdk.spec.ts`: the real
  transport serves the real contract to the real SDK over a real Unix socket.

## Design as implemented

- **One protocol on the socket:** oRPC's `OpenAPIHandler` at `/api`.
- **TypeScript still uses oRPC:** `OpenAPILink` with a custom `fetch`
  (`node:http` + `socketPath`), typed by the contract. No RPC handler.
- **No BFF:** the transport is a local agent module; the SDK never calls the
  web BFF.
- **Auth is mandatory:** the core has no allow-all default; the
  `UnixAuthProvider` tag's `verify` port runs before the handler, and apps
  provide its implementation.
- **The socket lives at the path the host configures**, with the documented
  default `/run/deployer-runtime/runtime.sock` on the app door. The package
  itself has no hardcoded path.
- **Lifecycle is fail-closed:** a live socket is never unlinked, chown failure
  is fatal, the ready marker is written after permissions, and `close()` drains
  then unlinks idempotently.

## Validation

All commands were run in the package directory, one workspace at a time. This table is the
foundation-slice snapshot; current targeted validation is in the integration table below.

| Package                    | `type-check` | Tests                | `lint` | `build`     | `format:check` |
| -------------------------- | ------------ | -------------------- | ------ | ----------- | -------------- |
| `runtime-app-contracts`    | pass         | **34** pass          | pass   | pass        | pass           |
| `effect-unix`              | pass         | **27** pass          | pass   | pass        | pass           |
| `runtime-sdk`              | pass         | **48** pass          | pass   | pass        | pass           |
| `schema` (moved)           | pass         | **135** pass         | pass   | pass        | pass           |
| `mesh-router` (moved)      | pass         | **14** pass          | pass   | pass        | pass           |
| `svc-node-agent` (binding) | pass (Turbo) | **651** pass (Turbo) | pass   | (via Turbo) | —              |

The effect-unix 22 include the cross-package end-to-end test. The expected
error line in the test log is the "unknown provider failure" fixture; it does
not indicate a failing test.

### Framework-boundary refactor (same day)

`packages/nest/` previously held three packages that violated the operator
rule (nothing Nest-related in `packages/*`; packages are Effect-first).
`packages/nest/effect` (`@deployer/nest-effect`) is the sanctioned bridge and
is untouched. The other three were dissolved, each deleted in the same change
that moved its last consumer — no shims remain:

1. **`@deployer/nest-schema` → `@deployer/schema`** (`packages/schema`).
   Verbatim move; 62 self-referencing imports converted to relative; the sole
   Nest import (a `Logger` in `codecs/codec-registry.ts`) replaced by a
   `SchemaCodecLogger` port on the existing `configureSchemaCodecs` registry
   (default `console.error`; apps may wire structured logging). All 9 consumer
   workspaces swept. Commit: `feat(schema): move nest/schema to framework-free
@deployer/schema with codec logger port`.
2. **`@deployer/nest-mesh` → `@deployer/mesh-router`** (`packages/mesh/router`)
   plus an app-owned Nest binding in the node agent (`mesh-discovery.ts`,
   rewritten `mesh-transport.module.ts` with `declareModule` claims; the
   options token and intervals moved app-local). `MeshController`/
   `declareProcedures` and the pure `buildMeshRouters` are framework-free;
   `MeshRouterResolver` is a `Context.Service` class with `static live` and a
   deferred entries thunk.
3. **`@deployer/nest-unix` → `@deployer/effect-unix`** (`packages/effect/unix`).
   Effect-first core: `UnixTransport` tag + named `UnixTransportImpl` class
   (`Effect.gen({ self: this }, …)`), with collaborators as yielded services —
   `UnixAuthProvider` and `UnixContextBuilder` tags, plus `SocketProbe` and
   `SocketFiles` tags whose live impls wrap the `node:net`/`node:fs` helpers;
   `Clock` drives ready-file timestamps and the drain timeout (`Deferred`
   idle-wait); `bind`/`close`/pipeline are Effect programs and the `run`
   bridge survives only at the `node:http` callback boundary. Explicit
   `bind`/`close` plus `onApplicationBootstrap`/`onModuleDestroy` aliases (no
   `run` loop member). `Layer.effect` + finalizer (installed Effect v4 has no
   `Layer.scoped`). Five fake-port unit tests cover bind failure paths
   (live-socket refusal, permission failure cleanup), typed auth rejection,
   and fixed-clock timestamps without real sockets. The Nest binding is
   intentionally **not** created yet: it belongs in the node-agent app and
   needs the workload-token verifier, which is unbuilt.

Validation notes: `packages/schema/tsconfig.json` now extends `base.json`
with ES2022 target/lib (mirroring only the lib settings, not Nest).
Pre-existing failures **unrelated** to this refactor remain in the dirty tree
and were left untouched: `@deployer/swarm` (Effect Logger API), `svc-project`
(untracked declarative WIP), `svc-fleet` (untracked previews WIP), `svc-runtime`
(schedules/storage/database WIP), `@deployer/bff` (`ai/` + schedules WIP).
Zero schema/mesh/unix module-resolution errors occurred in any consumer.
Repo guards passing: `check:contract-errors` (1,587 procedures),
`check:package-subpath-imports`, `check:repo-scope`, `check:self-contained`.
`packages/nest/` now contains only `effect`.

## Integration milestone (2026-12-14)

The app door is wired into the node agent, **disabled by default**, and the
bounded security remediations that had to precede it are in:

### Door security

- **P0-1 (bounded):** `node.state`/`node.settings`/`roster.setting` removed from
  the service-door allowlist; new redacted `node.statePublic`
  (`{agentId, configured, nodeId, setupState, strategy}`) on the service door;
  full-state consumers migrated to the admin door in shared wiring.
- **P0-2 (bounded):** door identity (`service`/`admin`/`peer`) in transport
  context; service-door relay to `roster`/`node` groups refused — including the
  contract-id-prefixed production path form, with a regression test.
- **P0-4:** manifest volume sources are constrained at two layers — the contract
  (`manifestVolumeSchema`: named volumes or absolute paths under `/srv`,
  `/data`, `/cache`; Docker socket, agent dirs, `/proc`/`/sys`/`/dev`,
  traversal and NUL always refused) and the runners (deny-only guard before
  `Mounts`/`Binds` in both Docker and Swarm).
- **P0-5:** the boot access audit now defaults to `strict` at the
  `createApiServerApp` funnel. Node-agent passes strict explicitly. The only
  bounded exceptions are fleet enrollment (`accessPublic` on the two
  join-token procedures, matching its own doc comment) and the orchestrator
  (`accessAudit: 'report'`, documented: its 47 setup/onboarding procedures
  declare no access and strict would stall the platform gate; declarations are
  a follow-up decision).
- **P1-1 / admin mounts:** provisioner matches `ADMIN_DOOR_APPS` by
  `bareName`; the set widens to `{'fleet','runtime'}` based on which apps host
  the migrated admin consumers. Docker-socket mount behavior is unchanged.

### Workload identity and injection

- **Minting:** `mintWorkloadToken` (HS256, header
  `{alg:'HS256',typ:'DEPLOYER-WORKLOAD'}`, claims
  `{aud,sub,deployment,project,environment,scopes,iat,exp}` in fixed order,
  seven-day expiry, raw platform-secret key). Fail-closed: missing secret
  fails the deployment loudly.
- **Injection:** both runners mount the `deployer-node-runtime` volume at
  `/run/deployer-runtime`, and the deployment env gains
  `DEPLOYER_RUNTIME_TOKEN`, `DEPLOYER_RUNTIME_SOCKET`,
  `DEPLOYER_PLATFORM`, `DEPLOYER_RUNTIME_PROTOCOL` and the service/project/
  environment ids. A spoofed `DEPLOYER_*` value is overwritten, not trusted.
- **Verification:** the agent verifies the HS256 signature in constant time,
  checks `aud`/`typ`/`exp` against `Clock`, and derives the principal from the
  claims; the platform secret comes from `NodeState`. The interim token-file
  registry is deleted. The door stays off unless
  `NODE_AGENT_RUNTIME_ENABLED=true`.
- **Compose:** the dev/prod compose agent services mount the runtime volume,
  and the volume is declared literally (same rule as the other door volumes).

### Example

`apps/examples/nest-runtime` demonstrates the same binding in a standalone Nest
app: 19 tests with **raw `node:http` calls** proving the SDK-less
promise in CI.

## Validation

Foundation and refactor packages (all gates):

| Package                 | Type-check | Tests                                    | Lint | Build | Format |
| ----------------------- | ---------- | ---------------------------------------- | ---- | ----- | ------ |
| `runtime-app-contracts` | pass       | **56**                                   | pass | pass  | pass   |
| `effect-unix`           | pass       | **27**                                   | pass | pass  | pass   |
| `runtime-sdk`           | pass       | **54**                                   | pass | pass  | pass   |
| `schema`                | pass       | **831** (ownership + migration targeted) | pass | pass  | pass   |
| `mesh-router`           | pass       | **14**                                   | pass | pass  | pass   |
| `example-nest-runtime`  | pass       | **19**                                   | pass | pass  | pass   |

Integration (targeted, sequential):

| Area                                           | Result                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node-agent runtime/verifier/door/relay         | 60 pass targeted; boot spec 9/9 alone; verifier 18 cases                                                                                                                                                                                                                                                                                                                               |
| Logs vertical (contract/parser/service/SDK)    | contracts 22; agent 58; token/injection 52; SDK 44                                                                                                                                                                                                                                                                                                                                     |
| Metrics vertical (contract/service/door/SDK)   | contracts 28; agent 64; token/injection 52; SDK 45                                                                                                                                                                                                                                                                                                                                     |
| Log streaming vertical (contract/mux/door/SDK) | contracts 34; agent 78; SDK 48                                                                                                                                                                                                                                                                                                                                                         |
| Workload minting / injection                   | 5 + 46 pass                                                                                                                                                                                                                                                                                                                                                                            |
| Runner mounts / agent-container                | 68 + 38 pass                                                                                                                                                                                                                                                                                                                                                                           |
| Provisioner admin mounts                       | 25 pass                                                                                                                                                                                                                                                                                                                                                                                |
| Manifest contract / runner guard               | 10 + 12 pass                                                                                                                                                                                                                                                                                                                                                                           |
| Boot gating (strict)                           | 5 pass                                                                                                                                                                                                                                                                                                                                                                                 |
| Fleet authz declarations                       | 5 pass                                                                                                                                                                                                                                                                                                                                                                                 |
| Identity + health Turbo                        | 102 tasks pass                                                                                                                                                                                                                                                                                                                                                                         |
| Orchestrator type-check                        | pass                                                                                                                                                                                                                                                                                                                                                                                   |
| P0-3 projection (phases 1–2 + ring verifier)   | env 156; node-state 43; agent-container 38; supervisors 142; shared 42; node-agent 113 + verifier 27 + transport 14; orchestrator 94 (provisioner 46); compose guard 44                                                                                                                                                                                                                |
| P0-3 phase 3/4 cutover + blockers              | shared mesh/setup/node-state 279; bff setup 24; orchestrator setup-wizard 77 (provisioner 46); compose guard 75; runtime type-check 1,156; fleet 8                                                                                                                                                                                                                                     |
| Protocol artifacts / example / SDKs            | `check:protocol` 23 artifacts + 40 vectors (13 procedures, 22 schemas); protocol 7 tests; example 19 tests (real conformance 40/40); `@deployer/orpc-utils` errorMap regression 11; Python 52; Go test/vet/gofmt pass                                                                                                                                                                  |
| Per-purpose keys (projection v2)               | shared node-state/auth/drizzle 138; node-agent projection/node-state/verifier/boot 71 (+ transport 14); type-check/lint/format clean                                                                                                                                                                                                                                                   |
| Live rotation e2e + publishing                 | `apps/e2e-runtime` local 8 pass and Docker variant 4 pass after dev image rebuild (real agent process/container, real sockets/projection/tokens, real project/runtime owner fixtures, conformance 40/40, 0 skipped); `pack:prepare` import smoke + consumer type-check + `npm pack --dry-run` pass                                                                                                                 |
| P0-3 remaining (per-app v3 + consumers)        | shared 651; runtime 267 + 117; node-agent 80 + 109; provisioner 48; agent-container 38; supervisors 142; compose guard 93                                                                                                                                                                                                                                                              |
| Config/flags/jobs + delegated auth             | contracts runtime-app 56, project workload-config 4, runtime flags/workload 8; schema ownership/migrations 831; shared workload-auth 46; project type-check 541 + contract-surface/env-variable 46; runtime 142 targeted + type-check 1,242; BFF flags 4 + type-check 964; node-agent 112 targeted + type-check 390; SDK 54; Python 52; Go pass; protocol 40 vectors; compose guard 93 |
| External WIP contract-surface gates            | project nullable `createdBy` matches nullable DB columns; project `contract-surface.spec.ts` pass; runtime `contract-surface.spec.ts` includes real `buildsContract`, `projectRegistryContract`, `projectRegistryImagesContract`, `runtimeFlagsContract` and passes; both service type-checks pass                                                                                     |
| Guards                                         | contract-errors 1,640; module-claims; repo-scope                                                                                                                                                                                                                                                                                                                                       |

### Logs vertical (own deployment)

`GET /v1/logs` (query `since?`, `limit`, default 300) returns the merged tail
of **the caller's own deployment** — the deployment comes from the workload
token, never from a request parameter. The agent lists containers by
`deployer.deployment_id`, reads Docker logs with timestamps, parses
timestamp/stream/level, sorts ascending and slices the tail (`truncated` when
older lines were dropped). `logs.read` is required (403 before any Docker
call). The bounded page is history; the followed stream is the next subsection.

### Log streaming (own deployment)

`GET /v1/logs/stream` (`since?`, `tail` default 200) returns an SSE
`eventIterator` of the same line shape. The agent snapshots the caller's
containers once, opens `follow: true` on each with timestamps, and multiplexes
them through one queue: per-container order is preserved, containers interleave
by arrival, and consumer pull is the only buffer (backpressure). A failed open
closes every already-opened engine stream; `return()` closes all readers when
the consumer stops early. Zero local containers ends the stream immediately.
`logs.read` is required before any engine call. `unix-fetch`'s deadline now
bounds response headers only, so an SSE body outlives `timeoutMs` while a
caller abort still tears it down; the SDK exposes `logs.stream(...)` as a lazy
`AsyncIterable`.

### Metrics vertical (own deployment)

`GET /v1/metrics` returns one resource snapshot per container of **the
caller's own deployment** (again fixed by the workload token, no request
parameter): `{ containers: [{ containerId, containerName, cpuUsage,
memoryUsage, memoryLimit, at }], at }`. CPU percent uses the same
`cpu_stats`/`precpu_stats` delta formula as the Docker health helper, rounded
to 2dp; memory is bytes from the cgroup. A container without a sample (just
started) is omitted rather than failing the read, and zero local containers is
an empty snapshot. `metrics.read` is required (403 before any Docker call).
The agent's engine port gained one `containerStats` call, so metrics uses the
same door as every other engine read.

### P0-3 secret projection (phases 0–2)

The agent now publishes `node-secrets.json` v1 (root ring, DSN, public node
fields; **no** join token, peer token, cluster tokens or edge credentials) to
the dedicated `deployer-node-secrets` volume at `/var/lib/deployer/node-secrets`,
atomically with mode `0600` (dir `0700`) on open and after every mutation, before
the store/verifier switch. `NodeStateModule` selects the source with
`NODE_CONFIG_SOURCE=off|prefer|projection` (default `prefer`: projection file →
agent admin door → local SQLite; invalid file fails closed; `projection` is
read-only/no-write and fails boot if missing/invalid/identity unavailable).
`NODE_LOCAL_DB_ENABLED=false` (or `projection`) disables `LocalDatabaseModule`
so no empty `local.db` is created. `svc-health` was the canary; phase 2 moved `identity` and `project` to the
same projection RO mount at `/run/deployer-secrets` with no `/app/data` and
`NODE_CONFIG_SOURCE=projection` + `NODE_LOCAL_DB_ENABLED=false`. Phase 3 moved
`bff`, `fleet`, and `runtime` too: BFF's post-setup-hint write delegates to the
orchestrator setup gate (which persists locally and mirrors through admin
`node.configure`); `/setup/trigger` runs initialization in the orchestrator
(`SetupNodeConfigWriter` local row + admin projection write) and BFF projection
mode accepts without a local upsert; fleet/runtime use admin-backed projection
writes and process-local cluster state when the local DB is disabled. Mesh
configuration is projection-safe (agent record wins; defaults from `APP_URL` /
`meshUrlsSnapshot` / `MESH_BOOTSTRAP_PEERS`, mirrored to the agent; no local DB
error). `PROJECTION_ENABLED_APPS` is every scheduled tier app (`health`,
`identity`, `project`, `bff`, `fleet`, `runtime`); only `orchestrator` keeps
`/app/data` as the documented phase-4 setup-writer exception. The orchestrator
backfills only missing agent fields on boot/setup completion/setup-gate. The
workload-token verifier accepts the full platform-secret ring (current +
`platformSecretPrevious`, timing-safe) so rotation does not cut live 7-day
tokens; unknown/retired values remain 401, missing current stays 500.
`RouteBuilder.build()` now attaches its declared error map, so contract errors
serialize `defined:true` with validated `data`. Compose guards
(`check:tier-mounts`, 75 checks) assert the matrix.

### Per-purpose keys (projection v2)

The agent derives five purpose keys (`session`, `column`, `claim`, `ingress`,
`workload`) per generation with domain-separated HKDF-SHA256 and writes
projection **v2**; the raw platform root never leaves `agent.db`. Auth/claim/
column consumers use `PurposeSecrets`; legacy `PlatformSecret` maps to `claim`
in v2; column ciphertext stays byte-compatible (same HKDF key/AAD/format);
workload verification accepts purpose `workload` + `claim` rings and the legacy
raw root transitionally. Strict `projection` rejects v1 (agent upgrade first);
`prefer`/`off` keep legacy compatibility. See
[11-purpose-keys](./11-purpose-keys.md).

**Per-app v3 segmentation + consumers:** the agent now writes per-app projection
v3 files (`apps/<app>/node-secrets.json`, `0600`/`0700`) plus the legacy combined
v2 file for rollback, and each tier app mounts only its own per-app volume
(`deployer-node-secrets-<app>`) with `NODE_CONFIG_PROJECTION_APP`:

| App      | Purposes                                         |
| -------- | ------------------------------------------------ |
| health   | session, column, claim                           |
| identity | session, column, claim, sso, sso-legacy          |
| project  | session, column, claim, workload                 |
| bff      | session, column, claim, sso, sso-legacy, ingress |
| fleet    | session, column, claim                           |
| runtime  | session, column, claim, workload, backup         |

Reader strict v3 validates app match + exact purpose set and fails closed on
missing/cross-purpose keys; v1/v2 single-file is accepted only without an explicit
app role (legacy gate). Out-of-own consumers migrated: runtime workload-token
mint uses `workload`; Traefik ingress verifies the `ingress` ring; backup seals
with `backup` and opens `backup` → `claim` (v2-era) → bounded admin-only legacy
raw-root; SSO seals with `sso` and opens `sso` → `session` → `sso-legacy`
(`sha256(root+label)` matching pre-v2 ciphertext); admin-backed repository reads
omit `platformSecret`. Compose guard now 93 checks.

**Honest limits still open:** direct admin `node.state`/peer `roster` raw-root
exposure remains; orchestrator setup-writer keeps local root; all apps still
need `session` while `AUTH_PROVIDER` defaults to `local`; setup global-DB
password derivation and per-purpose rotation are not implemented; legacy v1/v2
gates and pre-v2 backup/SSO compatibility remain until re-seal; old backup/SSO
artifacts require the bounded legacy path. The app door stays disabled by
default.

### Live rotation e2e

`apps/e2e-runtime` boots the real node-agent child process on temp dirs/real
Unix sockets, configures through the admin door, verifies projection `0600`
without credentials, signs real tokens, rotates/retires the platform secret
(accepted ring then 401), boots the real shared `NodeStateModule` in projection
mode with no SQLite, starts real `joinServiceMesh` project/runtime owner-fixture
replicas over the real agent service socket (verifying the forwarded workload
HS256 token and required scopes), and runs `scripts/runtime-conformance.ts`
against the live socket (`PASS real: 40 passed, 0 skipped`; the example app also
serves fixtures and passes 40/40). The owner fixtures implement the config,
flags, jobs/jobRuns reads and durable `jobEnqueue`/`jobGet` handlers, so the
skipped-vector gap is closed. The opt-in Docker variant (`E2E_RUNTIME_DOCKER=1`)
requires the dev workspace image `deployer-svc-node-agent:dev` built with
`docker build -f infra/docker/builder/app/Dockerfile.app.dev --build-arg
APP=@deployer/svc-node-agent --build-arg APP_SRC_DIR=api/tier/node-agent
--build-arg APP_DEPS_MODE=baked -t deployer-svc-node-agent:dev .`; the 4 Docker
tests are skipped in default runs. The dev image was rebuilt and the Docker
spec passed 4/4, with in-container conformance `PASS real: 40 passed, 0
skipped`.

### Config / flags / jobs (delegated workload auth)

- **Delegated auth:** shared HS256 workload-token verifier + `requireWorkloadScope`
  middleware (verifies `workload` then `claim` accepted rings with purpose
  secrets; maps missing/invalid token 401, missing scope 403, missing secret
  424); minted scopes are `identity, discovery, logs.read, metrics.read,
config.read, flags.read, jobs.read, jobs.run`.
- **Node-agent gateway:** `RuntimeGateway` calls only `project`/`runtime` over
  the existing node mesh/service-client with the caller's bearer token; owner
  401/403/404/400/409 preserved, unavailable/timeout → 502 `BAD_GATEWAY`; no BFF
  path, no open proxy. The mesh `serviceLink` direct-grant path replays the
  contract-id prefix and caller credentials on the replica socket.
- **Config:** `GET /v1/config` → project owner `GET /workload/config` resolves
  own-service/deployment non-secret variables via the project environment
  service; secrets are metadata with `value: null`; principal fixes project/
  service/environment; scope `config.read`.
- **Flags:** runtime owns `feature_flags` and `feature_flag_events`, flag
  storage, writes and audit (table ownership moved from BFF to runtime).
  `GET /v1/flags` (optional `keys`/`subjectId`) → runtime owner evaluation using
  the existing schema + `evaluateFeatureFlag` scope ranking; scope `flags.read`.
  The BFF screen API is now a delegation layer (`FlagsClientsPort` →
  `runtimeFlagsContract`), keeping its platform-role check while runtime owns
  the rows, optimistic versioning, scopes and audit trail.
- **Jobs (read):** `GET /v1/jobs` + `GET /v1/jobs/{id}/runs` (limit 1..200
  default 50) → runtime schedules owner own-service schedules/runs, step env
  stripped; scope `jobs.read`.
- **Jobs (durable one-shot):** `app_jobs` table (migration
  `20261216090000_0183_app_jobs`, owned by runtime). `POST /v1/jobs`
  (`jobs.enqueue`) and `GET /v1/jobs/{id}` (`jobs.get`) require `jobs.run`, derive
  service/project/deployment only from the verified workload principal, and map
  to runtime owner `workload.jobEnqueue`/`workload.jobGet`. Enqueue validates
  command (1..1024), JSON object payload ≤16 KiB, optional idempotency key
  (1..200), timeout 1..3600s; persists `queued` and returns HTTP 200, or the
  existing row on a duplicate `(serviceId, idempotencyKey)`. Active quota is 100
  per service (409 `CONFLICT`), TTL is timeout + 60s. `AppJobsWorker` claims rows
  atomically and executes through the schedule runner/executor in a fresh
  one-shot container, recording bounded result and redacted error; period/TTL
  sweeps recover/expire rows. No wait/retry/cancel API and no schedule write
  endpoints in this slice.
- **SDKs/protocol:** TS `client.config/flags/jobs` (including `jobs.enqueue` and
  `jobs.get`), Python and Go methods, READMEs, 40 vectors total (13 procedures,
  22 schemas) after 7 durable-job vectors; `runtime-v1.md` sections; generated
  artifacts regenerated (23 files).
  Owner-backed live conformance runs all 40/40 with 0 skipped locally and in
  the rebuilt Docker dev image.

Known external-WIP interference (not caused by this workstream, left
untouched): full node-agent type-check is blocked by two modified external WIP
spec fixtures missing `containerStats` on their fake Docker engines
(`src/modules/mesh/services/node-logs/node-logs.service.spec.ts` and
`src/network/doors/door-converger/door-converger.spec.ts`); full node-agent test
runs still flake at ~60 s under suite load (`plug-and-play`, `node-door` pass
standalone); package-wide format/`check:package-subpath-imports` flag external
WIP files; `check:self-contained` flags an untracked
`scripts/reorg/bff-report.json`. An untracked external WIP file
`packages/contracts/identity/modules/governance/internal.ts` (created after the
earlier local e2e pass) declares `standard.zod(...).create()` on a non-object
governance schema and makes a host node-agent start fail; the Docker image had
already been built before that file appeared, and the local e2e pass above
predates it. Also, `template.service.install.spec.ts` has 4 pre-existing
failures unrelated to this workstream (type-check and contract-surface pass).
Some files were swept into concurrent external commits (`994d078d3`,
`7812401b4`); the worktree remains heavily dirty from parallel refactors.

## What is intentionally not done

- **P0-3 (secrets in the shared local DB).** Designs in
  [10-p0-3-secret-projection](./10-p0-3-secret-projection.md) and
  [11-purpose-keys](./11-purpose-keys.md); implemented: agent writer/root
  agent-only, all scheduled tier apps (`health`, `identity`, `project`, `bff`,
  `fleet`, `runtime`) on per-app RO projection v3 volumes with no `/app/data`,
  orchestrator phase-4 exception, backfill, accepted-ring verifier,
  projection-safe mesh config, setup-trigger routing, per-app purpose matrix,
  workload/ingress/backup/SSO purpose migration, legacy backup/SSO compatibility.
  **Still open:** direct admin `node.state`/peer `roster` raw-root exposure,
  orchestrator setup-writer exception, per-purpose rotation, all apps needing
  `session` under local auth, removal of v1/v2 + raw-root gates. Door stays off.
- **Runtime API follow-ups.** Config/flags/jobs verticals, durable one-shot job
  enqueue/get and worker, flags ownership rehome, delegated workload auth,
  node-agent gateway, SDKs, protocol artifacts and owner-backed live conformance
  are in. **Still open:** job schedule CRUD/run-now/trigger, job wait/retry/
  cancel, config/flag writes on the workload socket, and a deployment-level
  Docker runtime run beyond the conformance container.
- **Publishing.** `packages/runtime-sdk` prepared via `pack:prepare` (bundled
  ESM + vendored declarations, public manifest), version `0.1.0`; source stays
  private guard. `.github/workflows/publish-runtime-sdk.yml` covers npm
  (provenance), PyPI trusted publishing, Go module (`sdks/go` repo path) tag
  verification. Actual uploads require npm/PyPI credentials/trusted-publisher
  config; `license`/`author` + root `LICENSE` remain maintainer decisions.
  Docs site + protocol artifacts remain as above.
- **Enabling the door by default.** It stays opt-in until per-app key isolation
  and the delegation layer land.

## Commands

```bash
cd packages/contracts/runtime-app && bun run type-check && bun run test && bun run lint && bun run build
cd packages/effect/unix && bun run type-check && bun run test && bun run lint && bun run build
cd packages/runtime-sdk && bun run type-check && bun run test && bun run lint && bun run build
cd apps/examples/nest-runtime && bun run type-check && bun run test && bun run lint && bun run build
bun run protocol:generate && bun run check:protocol && bun run protocol:test
bun --bun --cwd apps/e2e-runtime run test:e2e
bun x turbo run type-check test --filter=@deployer/svc-node-agent
```
