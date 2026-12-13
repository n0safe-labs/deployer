# 03 — Capability catalogue

> **What this is:** 37 candidate features for the runtime SDK, grouped by domain,
> each with the existing substrate, the size of the gap, the risk and a
> recommended phase. It is a menu, not a commitment; the delivery plan picks the
> first slice.
>
> **Scoring:** gap S/M/L = how much new work; risk S/M/L = security, abuse and
> operational blast radius; phase = MVP (the first shippable slice), v1 (the first
> stable release), v2 (after the platform has workload identity in production),
> later (only on named demand).

## 1. The one-line verdict

The platform already has the **primitives** for most of this catalogue:

- a per-node agent with a local socket and a service directory;
- a broker (`relay.call`) and mesh directory (`register/resolve/snapshot`);
- container logs, metrics, exec and health probes in the Docker engine;
- deploy-time pod sidecars (up to 8) and config files;
- one-shot scheduled workloads with cron/interval, overlap and TTL;
- a durable event journal with sequence numbers and replay;
- managed databases, Redis, volumes, object storage and backups;
- feature flags with service → env → project → platform scope ranking.

What it does **not** have is the app-facing layer: a workload principal, a
scoped door, an app contract, or runtime child-workload management. The
catalogue is therefore mostly **exposure + policy + a supervisor**, not new
infrastructure.

**Serving rule:** every row below is served either by the **local node agent**
(local capabilities) or by the **owning domain service's app contract** (entity
capabilities). None is served by the web BFF. The agent exposes one oRPC
OpenAPI contract; the TypeScript SDK calls it through `OpenAPILink`, and every
other language calls the same OpenAPI paths with standard HTTP. See
[02a-routing](./02-routing.md) and
[02-transport](./02-transport-and-protocol.md). Flags are the one row that
currently lives in the BFF and must be re-homed to the owning service before it
can ship.

## 2. Identity and discovery

| # | Feature | User story | Substrate | Gap | Risk | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| SDK-01 | **Workload identity** | `whoami()` returns the service, deployment, environment, project, node and granted scopes | authz actor/credential model; deployment labels; per-app token precedent | L | M | **MVP** |
| SDK-02 | **Resolve a peer** | `resolve("worker")` returns a reachable endpoint/port and health for a service in the same project | mesh `directory.resolve/snapshot`; swarm service-name DNS | M | M | **MVP** |
| SDK-03 | **Wait for a dependency** | `await peer.ready({ timeoutMs })` waits until healthy or fails with a named reason | service health probes; directory load | M | L | **MVP** |
| SDK-04 | **Deployment metadata** | The app reads its current release, image, replicas, region and start time | releases/deployment entities | S | L | **MVP** |
| SDK-05 | **Own public URLs** | The app lists its hostnames, lanes and TLS state | ingress lanes/routes | S | L | v1 |
| SDK-06 | **Service-to-service auth** | A peer verifies the caller's workload identity instead of trusting a header | mesh grants; traffic policy | L | H | v2 |
| SDK-07 | **Own access log** | Query request counts/latency for this service's hostnames | ingress request collector | M | M | v2 |

**Why first:** every other feature needs a principal. `whoami` is also the
cheapest way to prove the socket, token and version handshake end-to-end.

## 3. Config, secrets and flags

| # | Feature | User story | Substrate | Gap | Risk | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| SDK-08 | **Typed config snapshot** | `config.all()` returns the current environment's variables and non-secret settings | per-environment variables | S | L | **MVP** |
| SDK-09 | **Config watch** | Subscribe to config changes and reload without a redeploy | config revisions; release-in-force drift | M | M | v1 |
| SDK-10 | **Scoped secret read/rotate** | Read or rotate only this service's secret, with an audit entry | `secretRefs` mounts; rotation; sealed secrets | L | H | v2 |
| SDK-11 | **Flag evaluation** | Evaluate a flag with service/env/subject context and a fallback | pure evaluator + scope ranking | S | L | **MVP** |

**Guardrail:** `config.all()` returns **values the workload already has** (env and
mounted config), not the platform's secret store. Secret values stay mounted
files/env; the SDK exposes metadata and rotation, never a bulk read.

## 4. Telemetry

| # | Feature | User story | Substrate | Gap | Risk | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| SDK-12 | **Structured log emit** | Write JSON lines with level and fields; the platform indexes them | runtime log parser/collector | S/M | L | **MVP** |
| SDK-13 | **Query own logs** | Read history with level/time/text filters and a cursor | runtime log store; `logsHistory` | M | L | **MVP** |
| SDK-14 | **Stream own logs** | Tail own containers over SSE, resumable by cursor | `logsStream`; `logs.stream` | M | L | **MVP** |
| SDK-15 | **Metrics exposure** | Expose `/metrics`; the platform scrapes it; the app can read its own series | Prometheus scrape descriptor | M | L | v1 |
| SDK-16 | **Health/readiness report** | Report component health beyond a single HTTP probe | health probes; `probe.exec` | M | M | v1 |
| SDK-17 | **Trace propagation** | Carry W3C `traceparent` across the platform and peers | deployment trace id; OTLP drain | L | M | v2 |

**Signature:** telemetry is the fastest "this is useful on day one" feature.
A deployed app that can tail its own logs and see its own metrics without a
dashboard login is immediately better than `docker logs`.

## 5. Child processes and containers

| # | Feature | User story | Substrate | Gap | Risk | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| SDK-18 | **Spawn a supervised child** | Start a command/container with env, limits, restart policy and a TTL; it dies with the app | Docker engine create; no process supervisor | L | H | v1 |
| SDK-19 | **List/stop/restart children** | Only the caller's children; no global container list | container actions + ownership labels | L | H | v1 |
| SDK-20 | **Child logs** | Stream a child's stdout/stderr with the same cursor semantics | Docker logs/streams | M | M | v1 |
| SDK-21 | **One-off task** | Run a command in the service's own image, wait, get exit code and output | schedule one-shot executor; deployment command runner | M | M | v1 |
| SDK-22 | **Runtime sidecar create/destroy** | Add a companion container without a redeploy | deploy-time pod sidecars (compose-only) | L | H | v2 |
| SDK-23 | **Child resource quotas** | CPU, memory and pids limits enforced per child | sidecar cpu/memory; NanoCpus/Memory | M | H | v1 (with 18) |
| SDK-24 | **Child port allocation** | Ask the platform for a reachable port | sidecar ports unpublished; no allocator | L | H | v2 |
| SDK-25 | **Exec into self** | Policy-gated command with audit and output capture | terminal/exec + approval | M | H | v2 |

**This is the differentiator**, and the riskiest row in the table. A child
container is code execution with the platform's Docker daemon behind it. It is
only shippable after:

- a workload principal and per-service ownership labels;
- hard resource quotas (CPU, memory, pids, disk, TTL);
- an image allowlist or a registry policy (no `curl | sh` from arbitrary hosts);
- network policy: children join the workload network only; no host ports by
  default; no Docker socket;
- orphan reconciliation on parent crash/redeploy;
- audit on create/stop/exec and a per-service concurrency cap.

`SDK-22`/`SDK-24` are v2 because dynamic sidecars need a port allocator and a
network model that the current compose-only pod does not have.

## 6. Jobs, schedules and events

| # | Feature | User story | Substrate | Gap | Risk | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| SDK-26 | **Durable job enqueue** | Push a payload, get a job id, await the result; idempotent | one-shot executor; deployment queue patterns | L | M | v1 |
| SDK-27 | **Schedule CRUD + run now** | Manage this service's cron/interval jobs and trigger one | schedule contract (cron/interval/overlap) | M | M | v1 |
| SDK-28 | **Publish app events** | Publish a namespaced event with a payload | event journal/outbox | L | M | v2 |
| SDK-29 | **Subscribe lifecycle events** | Receive deployment/scaling/health events for this service | webhook event types + journal replay | M | M | v2 |

**Note:** schedules exist but have no BFF surface and mutate only with a session
or signed system actor (`docs/architecture/scheduled-workloads.md`). The SDK
needs an app-scoped enqueue door, not a new scheduler.

## 7. Storage and data

| # | Feature | User story | Substrate | Gap | Risk | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| SDK-30 | **Volume helpers** | Documented, stable mount paths and free-space checks | stable volume naming | S | L | **MVP** |
| SDK-31 | **Presigned upload/download** | Get a short-lived URL without bucket credentials | `storageBuckets.presign/presignPut` | S/M | M | **MVP** |
| SDK-32 | **Bucket credential redemption** | Exchange the injected ref for short-lived STS credentials | injected ref; no resolver found | M | M | v1 |
| SDK-33 | **Volume backup control** | Trigger/list/restore this service's backup | volume backups + drills | M | H | v2 |
| SDK-34 | **Managed DB connect/rotate** | Read connection info and rotate the password | connection helper; one-shot reveal | S | M | v1 |
| SDK-35 | **Ephemeral DB branch** | Create/expire a branch for tests or previews | database branching | M | M | v2 |

**MVP note:** presign is the highest-value storage feature because it removes
the need to put bucket credentials in the app. `SDK-32` closes the current gap
where the workload gets a credential **ref** with no resolver.

## 8. Edge and networking

| # | Feature | User story | Substrate | Gap | Risk | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| SDK-36 | **CDN purge** | Purge this service's paths after a publish | CDN purge ledger | S | M | v2 |
| SDK-37 | **Public webhook route** | Register a public path routed to the app | ingress lanes/routes | M | M | v2 |

These are useful but not identity-dependent, and they are better delivered as
platform configuration than as runtime calls. Keep them for v2.

## 9. Signature features

1. **Workload identity + zero-config discovery (SDK-01/02/03/04).**
   One injected token makes `whoami`, `resolve`, `ready` and metadata work.
   Every other feature depends on it. This is the MVP's backbone.
2. **Supervised child workloads (SDK-18/19/20/21/23).**
   The strongest differentiator: a deployed app owns short-lived processes and
   containers with limits, logs and a lifecycle, without ever touching the
   Docker socket. It is also the highest-risk feature; the security bar in
   [06-security-and-tenancy](./06-security-and-tenancy.md) decides when it ships.
3. **Telemetry that closes the loop (SDK-12/13/14/15/17).**
   Emit structured logs, query and tail your own history, expose metrics and
   propagate traces. The collector and streams already exist; only the
   app-scoped read path is missing.
4. **Live config, flags and secrets (SDK-08/09/10/11).**
   Turn redeploy-driven configuration into runtime behaviour, with scoped
   rotation and audit.
5. **Durable jobs and schedules (SDK-26/27).**
   The scheduler already runs one-shot containers with timeouts and retries.
   An idempotent enqueue/await API makes the platform useful for workers, not
   just web processes.

## 10. Deliberate v1 exclusions

| Excluded | Why |
| --- | --- |
| Operator/dashboard CRUD (orgs, projects, access, billing, templates, audit, inbox, alerts, settings, upgrade) | Wrong principal (human session), screen-shaped outputs, no app value |
| Container terminal/exec/attach and filesystem writes | Root-equivalent, approval-gated, container-id addressed without app tenancy; revisit as SDK-25 |
| Dynamic sidecars and infrastructure operations (fleet, Kubernetes, swarm, provisioning, registries, cleanup) | No tenancy model for app-created workloads; compose-only today; cluster-level blast radius |
| Destructive data operations (DB PITR/HA, volume restore, platform backups) | Data-loss risk; needs operator confirmation and mature recovery semantics |
| Human/product features (i18n, notifications/email, webhook admin, log drains, CDN/edge management) | Dashboard/provider concerns; log drains cover deployment logs only |
| Self-deploy / self-scale / self-restart | `serviceRuntime.restart` queues a release rather than restarting a process; self-deploy is a policy decision, not an SDK primitive. Revisit as an explicit "release trigger" feature with approval. |
| Secrets bulk read | The platform must never hand an app a secret it was not already given; scoped read/rotate only |

## 11. Sequencing

```
MVP ── identity (01) ── discovery (02,03,04)
     ├─ config snapshot (08) + flags (11)
     ├─ logs query/stream (13,14) + structured emit (12)
     └─ volume paths (30) + presign (31)

v1  ── config watch (09) + health report (16) + metrics (15)
     ├─ child spawn/list/stop/logs/quotas (18,19,20,23) + one-off task (21)
     ├─ jobs (26) + schedules (27)
     ├─ bucket credential redemption (32) + DB connect/rotate (34)
     └─ own URLs (05)

v2  ── events (28,29) + peer auth (06) + access log (07)
     ├─ secrets read/rotate (10) + volume backup (33) + DB branch (35)
     ├─ dynamic sidecars (22) + port allocation (24) + exec (25)
     └─ CDN purge (36) + public webhook route (37)
```

Dependencies:

- `SDK-01` blocks everything that needs a principal.
- `SDK-02/03` depend on the mesh directory and a health signal; both exist.
- `SDK-18` depends on ownership labels + quotas + orphan GC + image policy.
- `SDK-26/27` depend on an app-scoped mutation door; the scheduler itself exists.
- `SDK-10/33/35` depend on the security review of destructive scopes.

## 12. Maturity summary

| Maturity | Features |
| --- | --- |
| **Primitive exists, expose it** | 02, 03, 04, 08, 11, 12, 13, 14, 26, 27, 30, 31, 34, 36 |
| **Primitive partly exists, needs work** | 09, 15, 16, 19, 20, 21, 23, 29, 32 |
| **New capability** | 01, 06, 07, 10, 17, 18, 22, 24, 25, 28, 33, 35, 37 |
| **New capability + high risk** | 10, 18, 19, 22, 23, 24, 25, 33, 35 |

The MVP deliberately contains **no high-risk row**. Child workloads start in v1
only after the security bar in
[06-security-and-tenancy](./06-security-and-tenancy.md) is met.

## 13. Evidence index

- Identity/authz: `packages/auth/src/authz/**`; deployment labels in the runners.
- Discovery: `packages/contracts/node-agent/mesh/directory/**`;
  `packages/mesh/{client,service}/**`.
- Config/flags: `packages/contracts/bff/modules/flags.ts`;
  `apps/api/tier/runtime/src/modules/deployment/**`.
- Telemetry: `apps/api/tier/runtime/src/modules/observability/**`;
  `packages/contracts/bff/modules/service-observability.ts`;
  `packages/contracts/node-agent/mesh/logs/**`.
- Child workloads: `packages/docker/src/engine/**`;
  `packages/contracts/entities/src/entities/service/pod.schema.ts`;
  `apps/api/tier/runtime/src/modules/schedules/**`;
  `packages/supervision/src/**`.
- Storage/data: `packages/contracts/entities/src/entities/database/**`;
  `.../configuration/service-volume.schema.ts`;
  `apps/api/tier/runtime/src/modules/deployment/storage/**`.
- Ingress/edge: `packages/contracts/entities/src/entities/ingress/**`;
  `apps/api/tier/runtime/src/modules/cdn.ts`.
