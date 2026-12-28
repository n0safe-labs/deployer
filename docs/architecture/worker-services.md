# Worker services

> **Status:** canonical
> **Answers:** the platform's durable job queue (`jobs`), the four purpose
> worker apps/queues (`execution`, `delivery`, `maintenance`, `reconciliation`),
> how the orchestrator schedules them, their leases, and where their tables and
> migrations live.
> **Companions:** [04 — Services & BFF](./04-services-and-bff.md),
> [Scheduled workloads](./scheduled-workloads.md),
> [30a — Agent API](./30a-agent-api.md),
> [ORPC type contracts](../ORPC-TYPE-CONTRACTS.md),
> [Database per service](./database-per-service.md).

## Why Postgres, not a broker

The queue is a custom Postgres-backed durable service in `svc-jobs`, not Kafka,
BullMQ/Redis or another broker:

- **No new external dependency.** The operator node is a single Postgres-backed
  platform; there is no broker process, volume, credential set or upgrade path
  to add.
- **Enough semantics.** Transactional enqueue, unique `(queue, idempotency_key)`
  deduplication, row leases with heartbeats, retries, scheduled jobs and dead
  letters fit in the database the platform already runs.
- **Upgrade path stays local to the contract.** If throughput or fan-out ever
  demands a streaming/event bus, replace the storage behind
  `jobsInternalContract` without changing producers or the worker purpose
  protocol.

No Kafka, BullMQ or Redis broker is required or configured.

## The `jobs` service

`svc-jobs` (`@deployer/svc-jobs`) is a normal `API_SERVICES` entry on port `3107`
and a normal release catalog service/image key (`jobs`). `jobs` is the queue
service itself, not a worker app. The existing `agent` service is on port `3114`;
see [30a — Agent API](./30a-agent-api.md).

The existing tier services (`health`, `identity`, `project`, `fleet`, `runtime`,
`jobs`, `agent`, `bff`) remain **API-only**: their existing images, ports and
roles are unchanged, and no tier microservice image or app is run as a worker.
Owning tier services may additionally expose internal task endpoints for
purpose workers, but no tier service registers or implements worker jobs.

It owns three tables in the `global` schema
(`packages/schema/src/global/jobs/job-queue.ts`):

| Table                    | Holds                                                                                                                                                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `job_queue_jobs`         | queued/running/terminal jobs: queue, kind, status, payload, priority, attempts/maxAttempts, availableAt, idempotency key, result/error, schedule link, and the claim lease (`workerId`, `lockToken`, `leaseExpiresAt`, `lastHeartbeatAt`) |
| `job_queue_dead_letters` | jobs that will not be retried automatically, with reason (`max_attempts_exceeded`, `non_retryable`, `expired`, `manual`, `poison_payload`), payload and replay bookkeeping                                                                |
| `job_queue_schedules`    | recurring `interval`/`cron` definitions (queue + name unique) materialised into queue rows                                                                                                                                                |

The internal contract is `jobsInternalContract` in
`packages/contracts/jobs/modules/jobs/internal.ts` (wire schemas in
`schemas.ts`), served under `/internal/jobs`:

- queue lifecycle: `enqueue`, `claim`, `heartbeat`, `complete`, `fail`, `cancel`,
  `get`, `list`, `reap`;
- dead letters: `deadLetters.list`, `deadLetters.replay`;
- schedules: `schedules.upsert`, `schedules.list`, `schedules.delete`.

Every procedure requires a signed system-actor claim and all are **never
composed into the public BFF router**: there is no public route and the BFF runs
no SQL against `job_queue_*`. Leases are held as `workerId` + `lockToken`; an
expired lease is reclaimable and reaping settles abandoned work.

## Worker purposes and standalone services

The four purpose scopes are `execution`, `delivery`, `maintenance` and
`reconciliation` (declared in `WORKER_SCOPES` in `@deployer/env`). Each purpose
is its own standalone workspace app, package, image and service under
`apps/workers/<purpose>`, and owns the queue of the same name. No worker image
is reused or rebranded from a tier service, and no tier service app runs in a
worker role. Each worker's entrypoint sets its own purpose scope.

| Purpose          | App / package                                                     | Swarm service               | Port   | Logical base scope |
| ---------------- | ----------------------------------------------------------------- | --------------------------- | ------ | ------------------ |
| `execution`      | `apps/workers/execution` (`@deployer/worker-execution`)           | `svc-execution-worker`      | `3108` | `runtime`          |
| `delivery`       | `apps/workers/delivery` (`@deployer/worker-delivery`)             | `svc-delivery-worker`       | `3109` | `identity`         |
| `maintenance`    | `apps/workers/maintenance` (`@deployer/worker-maintenance`)       | `svc-maintenance-worker`    | `3110` | `bff`              |
| `reconciliation` | `apps/workers/reconciliation` (`@deployer/worker-reconciliation`) | `svc-reconciliation-worker` | `3111` | `fleet`            |

The logical base scope supplies mounts, database URL, auth and agent env, and
projection:

- `execution` uses `runtime`: Docker socket, uploads, scanner tools, runtime
  auth/DB and runtime projection.
- `delivery` uses `identity`: identity DB, auth and identity projection.
- `maintenance` uses `bff`: BFF projection/secret volume, no domain DB, the
  `OBSERVABILITY_BACKGROUND_API_KEY` background credential, and reaches the BFF
  through `BFF_INTERNAL_URL`.
- `reconciliation` uses `fleet`: fleet DB, auth and fleet projection, plus the
  Docker socket, admin, edge and Traefik mounts.

Ports `3108`–`3111` are worker ports. Workers stay out of `API_SERVICES`: they
add no contract namespace, are not in the BFF health list, and are not API
surface.

Each worker has its own release image key, image/version env, local repo and
build target:

| Purpose          | Image env                              | Version env                              | Release key            | Local repo                       | Build target     |
| ---------------- | -------------------------------------- | ---------------------------------------- | ---------------------- | -------------------------------- | ---------------- |
| `execution`      | `DEPLOYER_WORKER_EXECUTION_IMAGE`      | `DEPLOYER_WORKER_EXECUTION_VERSION`      | `workerExecution`      | `deployer-worker-execution`      | `runner`         |
| `delivery`       | `DEPLOYER_WORKER_DELIVERY_IMAGE`       | `DEPLOYER_WORKER_DELIVERY_VERSION`       | `workerDelivery`       | `deployer-worker-delivery`       | `runner-scratch` |
| `maintenance`    | `DEPLOYER_WORKER_MAINTENANCE_IMAGE`    | `DEPLOYER_WORKER_MAINTENANCE_VERSION`    | `workerMaintenance`    | `deployer-worker-maintenance`    | `runner-scratch` |
| `reconciliation` | `DEPLOYER_WORKER_RECONCILIATION_IMAGE` | `DEPLOYER_WORKER_RECONCILIATION_VERSION` | `workerReconciliation` | `deployer-worker-reconciliation` | `runner-scratch` |

### Purpose queue job mapping

Every queue has exactly one worker service. Its job definitions live in
`apps/workers/<purpose>/src/jobs/<purpose>-worker-jobs.ts`, which owns the exact
job kinds, schedules and payload schemas. Non-execution rows call
`WorkerTaskClient.run(service, contract, task)` as
`service → contract#task`; the execution row runs in-process inside the worker.

| Purpose          | Queue            | Job kind                                       | Schedule                                                     | Target                                                                      |
| ---------------- | ---------------- | ---------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `execution`      | `execution`      | `execution.app-jobs.sweep`                     | `5s`                                                         | `runtime` `AppJobsWorker.drainDue()` via `@deployer/svc-runtime/worker-api` |
| `delivery`       | `delivery`       | `delivery.email-outbox.flush`                  | `60s`                                                        | `identity` → `identityWorkerTasksContract#email-outbox-flush`               |
| `delivery`       | `delivery`       | `delivery.notifications.digest`                | `60s`                                                        | `identity` → `identityWorkerTasksContract#notifications-digest`             |
| `delivery`       | `delivery`       | `delivery.notifications.escalation`            | `30s`                                                        | `identity` → `identityWorkerTasksContract#notifications-escalation`         |
| `maintenance`    | `maintenance`    | `maintenance.platform-backup.tick`             | `30s`                                                        | `bff` → `bffWorkerTasksContract#backups-tick`                               |
| `maintenance`    | `maintenance`    | `maintenance.platform-audit-retention.run`     | `6h`                                                         | `bff` → `bffWorkerTasksContract#platform-audit-retention-run`               |
| `maintenance`    | `maintenance`    | `maintenance.auth-audit-retention.run`         | `6h`                                                         | `identity` → `identityWorkerTasksContract#auth-audit-retention-run`         |
| `maintenance`    | `maintenance`    | `maintenance.analytics-reports.run`            | `5m`                                                         | `identity` → `identityWorkerTasksContract#analytics-reports-run`            |
| `maintenance`    | `maintenance`    | `maintenance.metrics.sample`                   | `30s` default (`OBSERVABILITY_SAMPLE_INTERVAL_MS`, min `5s`) | `bff` → `bffWorkerTasksContract#metrics-sample`                             |
| `maintenance`    | `maintenance`    | `maintenance.alerts.evaluate`                  | `60s`                                                        | `bff` → `bffWorkerTasksContract#alerts-evaluate`                            |
| `maintenance`    | `maintenance`    | `maintenance.service-health.sweep`             | `60s`                                                        | `health` → `healthWorkerTasksContract#service-health-sweep`                 |
| `reconciliation` | `reconciliation` | `reconciliation.domain-verification.run`       | `1m`                                                         | `project` → `projectWorkerTasksContract#domain-verification-run`            |
| `reconciliation` | `reconciliation` | `reconciliation.status-checks.sweep`           | `5m`                                                         | `fleet` → `fleetWorkerTasksContract#status-checks-sweep`                    |
| `reconciliation` | `reconciliation` | `reconciliation.preview-ttl.sweep`             | `5m`                                                         | `fleet` → `fleetWorkerTasksContract#preview-ttl-sweep`                      |
| `reconciliation` | `reconciliation` | `reconciliation.certificate-inventory.refresh` | `24h`                                                        | `fleet` → `fleetWorkerTasksContract#certificate-inventory-refresh`          |
| `reconciliation` | `reconciliation` | `reconciliation.ingress-dns.reconcile`         | `10m`                                                        | `fleet` → `fleetWorkerTasksContract#ingress-dns-reconcile`                  |
| `reconciliation` | `reconciliation` | `reconciliation.mesh-health.tick`              | `60s`                                                        | `fleet` → `fleetWorkerTasksContract#mesh-health-tick`                       |
| `reconciliation` | `reconciliation` | `reconciliation.node-inventory.sync`           | `30s`                                                        | `fleet` → `fleetWorkerTasksContract#node-inventory-sync`                    |
| `reconciliation` | `reconciliation` | `reconciliation.node-evacuation.sweep`         | `30s`                                                        | `fleet` → `fleetWorkerTasksContract#node-evacuation-sweep`                  |
| `reconciliation` | `reconciliation` | `reconciliation.preview-cleanup.sweep`         | `10m`                                                        | `fleet` → `fleetWorkerTasksContract#preview-cleanup-sweep`                  |
| `reconciliation` | `reconciliation` | `reconciliation.preview-orphan-gc.sweep`       | `24h`                                                        | `fleet` → `fleetWorkerTasksContract#preview-orphan-gc`                      |

### Ownership model: purpose workers and tier task endpoints

No API tier service registers or implements worker jobs, and none runs in a
worker role. Purpose workers own the queue consumers and job definitions:

- The `execution` worker imports `RuntimeServiceModule` from
  `@deployer/svc-runtime/app.module` and is the queue/engine worker. It owns the
  single `execution` job `execution.app-jobs.sweep` (5 s), whose handler calls
  `AppJobsWorker.drainDue()` from `@deployer/svc-runtime/worker-api` (the runtime
  schedule app-jobs worker).
- The `delivery`, `maintenance` and `reconciliation` workers import only
  `WorkerCoreModule` from `@deployer/shared/server`; they import no API root or
  tier modules. `WorkerCoreModule` is the lean shared core (env, local node
  state/platform secret, database pool, dependency preflight, lifecycle,
  service transport, Effect host/runtime and `WorkerTaskClient`) with no auth
  module, oRPC controllers or API routes.
- Lean worker handlers call owning tier services via
  `WorkerTaskClient.run(service, contract, task)`. The client signs a fresh
  system-actor claim bound to the target service; the BFF is reached through
  `BFF_INTERNAL_URL` and the other services through the shared service-client
  registry.
- Worker-task contracts live at
  `packages/contracts/{identity,health,bff,fleet,project}/modules/worker-tasks.ts`
  and export `identityWorkerTasksContract`, `healthWorkerTasksContract`,
  `bffWorkerTasksContract`, `fleetWorkerTasksContract` and
  `projectWorkerTasksContract`. Each exposes `run` under
  `/internal/<service>/worker/run` with `{ task }` input and `{ result }`
  output. Owning tier services implement the task endpoints; job definitions and
  schedules stay with the purpose worker, not in tier roots.
- Shared worker machinery (`WorkerRuntime` / `WorkerQueueClient` with
  `jobsInternalContract`) handles the queue name (= purpose scope), leases,
  heartbeats, retry/dead-letter and schedule upserts on worker start.

## Scheduling, deployment and release wiring

- Workers stay out of `API_SERVICES`: they add no contract namespace and stay
  out of the BFF health list. `WORKER_SERVICES` in
  `packages/config/env/src/services.ts` holds the worker metadata
  (`packageName`, `imageKey`, `imageEnv`, `versionEnv`). `jobs` and `agent`
  remain normal `API_SERVICES` and release services.
- Each standalone worker sets its own scope in its entrypoint. The orchestrator
  and compose still pass `DEPLOYER_PROCESS_ROLE=worker`,
  `DEPLOYER_WORKER_SCOPE=<purpose>` and `APP_PORT=<port>`. That gate is internal
  to the worker apps; it is not a worker mode exposed by the API tier service
  images, which stay API-only.
- When `ORCHESTRATOR_URL` is set, each worker entrypoint gates startup on its
  logical base tier service with `waitForGate({ service })`: `execution` waits
  for `runtime`, `delivery` for `identity`, `maintenance` for `bff`, and
  `reconciliation` for `fleet`.
- The orchestrator schedules the four workers through
  `services-tier-provisioner` after the API services (`orchestrator`, etc.) and
  before the BFF (BFF last), with one replica each. Swarm names are
  `svc-<purpose>-worker`, prefix-aware as `svc-<purpose>-worker-<prefix>`.
  Worker mounts, database URL, auth and agent env come from the logical base
  scope; the projection volume stays the base scope volume. The provisioner does
  not pass `BFF_PORT` to the maintenance worker; maintenance binds `3110`.
- Backup env is forwarded to the runtime base service and the `execution`
  worker. The background key is forwarded to the BFF and the `maintenance`
  worker. In production,
  `BFF_INTERNAL_URL=http://svc-bff[-prefix]:<SETUP_API_PORT>` is forwarded to
  the `maintenance` worker. Dev compose sets the maintenance worker's
  `BFF_INTERNAL_URL` to the dev BFF (`http://bff:${BFF_PORT:-3007}`).
- Release wiring adds the four worker keys `workerExecution`, `workerDelivery`,
  `workerMaintenance` and `workerReconciliation` to `PLATFORM_IMAGE_KEYS`, and
  `execution-worker`, `delivery-worker`, `maintenance-worker` and
  `reconciliation-worker` to `PLATFORM_SERVICE_CATALOG` (`scheduled: true`,
  `database: false`), scheduled before `bff` and after `agent`.
- Resolver local repositories are `deployer-worker-<purpose>`; production
  compose producers are `build-svc-worker-<purpose>`.
- Dev compose defines four standalone worker build services with
  `APP=@deployer/worker-<purpose>`, `APP_SRC_DIR=workers/<purpose>`, distinct
  image tags, and the same mounts, network and agent socket as the logical base
  scope.

## Worker services as normal Nest apps

Every worker under `apps/workers/<purpose>` is a full standalone Nest app, not
a single-file wrapper:

- `src/main.ts` is the process entry; it sets role and purpose scope env before
  any dynamic import, then either boots the worker Nest module behind
  health-only probes (`/health`, `/health/ready` on its own worker port/name, no
  public API routes and no BFF mesh/health registration) or runs the one-shot
  runner (`--once` / `WORKER_RUN_ONCE=1`).
- `src/app.module.ts` is the worker's own Nest composition root. The
  `execution` worker imports `RuntimeServiceModule` from
  `@deployer/svc-runtime/app.module`; the `delivery`, `maintenance` and
  `reconciliation` workers import only `WorkerCoreModule` from
  `@deployer/shared/server` and no tier modules. All four add
  `workerRuntimeProviders(<purpose>, <PURPOSE>_WORKER_JOBS)`.
- `src/jobs/<purpose>-worker-jobs.ts` owns that worker's `workerJob` definitions
  (payload schema, optional schedule, handler). Job definitions do not live in
  the API tier root; the tier root registers no worker runtime and does not
  register or implement worker jobs.
- Runtime domain background modules run only in the `execution` worker through
  `RuntimeServiceModule`; the lean workers have no tier modules and call owning
  tier task endpoints through `WorkerTaskClient`.

The shared worker runtime in `apps/api/shared/src/server/worker/worker-runtime.ts`
registers only that purpose's job definitions in `WorkerJobRegistry` and runs
the poll loop; the `WorkerQueueClient` claims and updates work through
`jobsInternalContract`:

- the purpose scope is both the queue name (`claim({ queue: scope })`) and the
  allowed kind set; job kinds the scope did not register, or payloads that fail
  the definition's schema, are failed non-retryably/dead-lettered;
- the worker calls `jobs` through `jobsInternalContract` with a fresh signed
  system-actor claim (`aud: jobs`), source `svc-<purpose>-worker` (override:
  `DEPLOYER_WORKER_SOURCE`) and worker id
  `<purpose>:<hostname>:<pid>:<uuid>`;
- the claim returns the job with `workerId` and `lockToken`; `heartbeat`,
  `complete` and `fail` require both. Defaults: 60 s lease, heartbeat every
  15 s, three missed heartbeats abandon the job; a lost lease writes nothing
  and leaves reaping to `jobs`; concurrency defaults to 4;
- a job definition with a schedule upserts a `job_queue_schedules` row in the
  purpose queue on worker start.

## One-time runners

Each purpose worker service is also a one-shot runner for its queue's queued
jobs:

```bash
bun --bun apps/workers/execution/src/main.ts --once
# or any purpose: apps/workers/<purpose>/src/main.ts --once
# or, in a deployed image / job container:
WORKER_RUN_ONCE=1 /app/bin/app
```

`--once` (or `WORKER_RUN_ONCE=1`) makes the entrypoint set worker role/scope
plus `WORKER_RUN_ONCE=1` before importing the local app module, then calls
`runWorkerOnce(WorkerModule)` from `@deployer/shared/server`. The helper builds
a Nest application context (no HTTP port), drains currently available jobs in
the purpose queue once via `WorkerRuntime.drainOnce()`, closes the context, and
exits 0 after the drain. Worker long-lived loop providers and the `WorkerRuntime`
lifecycle are not registered in this mode; only shared per-process
infrastructure providers may initialize with the context and are closed on
exit. Schedules are not upserted. The same job definitions/handlers run with the
same lease, retry and dead-letter semantics; job outcomes are recorded in the
`svc-jobs` ledger. One-off work is simply enqueued on `svc-jobs` for the
purpose queue (no schedule row) and is picked up by either a long-lived worker
or a one-time runner.

### Operational notes for split processes

- The execution worker claims queued deployment jobs from the durable
  `deployment_queue_jobs` table; the API enqueues rows and the worker's sweep
  picks them up. Sweep cadence defaults to `2s` (`DEPLOYMENT_QUEUE_SWEEP_MS`)
  and the job heartbeat to `5s`, so enqueue start and cross-process cancel
  (which clears `lockToken`, observed on the next heartbeat) settle within
  seconds.
- `LogDrainDispatcher` keeps a per-process in-memory batching buffer, so both the
  API (for request-path log rows) and the execution worker flush their own
  buffer; the execution worker still owns all scheduled deployment log work.
- Deployment live views and non-durable in-memory snapshots keep the existing
  event-journal replay + SSE fan-out semantics; multi-replica live fan-out
  still requires `DEPLOYER_SSE_FANOUT=redis`. `svc-jobs` is the transport for
  queued work, not a replacement for the transactional domain outbox.

## Migrations, ownership and process-local loops

Process-local infrastructure loops stay in the API/service processes by design
because they serve that process's own live state: transactional outbox
dispatchers and consumer registries, authz role-catalogue refresh, node-config
snapshots, database pool metrics, health registry snapshots, event-stream
publishers and node-agent mesh/gossip loops. Durable periodic and queueable
work (deployments, builds, schedules, retries, reports, notifications, metrics,
backups, retention, sweeps and reconciliation) lives in the standalone purpose
workers.

- `job_queue_jobs`, `job_queue_dead_letters` and `job_queue_schedules` are
  owned by `jobs` in `TABLE_OWNERSHIP`
  (`packages/schema/src/ownership/table-ownership.ts`), but live in the
  `global` schema (`packages/schema/src/global/jobs/job-queue.ts`) with their
  migration in the global rollout
  (`packages/schema/migrations/global/20261221090000_0184_job_queue`).
- There is no per-service split database baseline for `jobs`
  (`migrations/services/jobs` does not exist); its tables migrate as part of the
  global migration rollout **before** the tier/`jobs` rollout.
- Workers own no migrations; they reuse their logical base scope's schema and
  migrations unchanged.
- `jobs` is a normal release service and follows the normal catalog/upgrade
  ordering: `health → identity → project → fleet → runtime → jobs → agent →`
  the four worker entries → `bff → orchestrator`; see
  [Platform upgrade](./33-platform-upgrade.md) and
  [04 — Services & BFF](./04-services-and-bff.md).
