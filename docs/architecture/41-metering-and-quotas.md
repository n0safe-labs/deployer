# Resource metering and quotas

This page describes the runtime's measured consumption and the project quotas
that use it. It covers what is collected, how samples become hourly and daily
rollups, how long each layer is kept, what a quota refuses, and what the system
deliberately does not claim.

## What is collected

The runtime's `MeteringCollector` reads the **local Docker engine** on its
interval (default 60 seconds). A container is metered only when it carries all
of these platform labels:

| Label                  | Meaning                                           |
| ---------------------- | ------------------------------------------------- |
| `deployer.project_id`  | The project the service belongs to                |
| `deployer.service_id`  | The service row                                   |
| `deployer.environment` | The environment slug (`production`, `preview`, …) |

For each labelled running container it calls `GET /containers/{id}/stats` once.
The number of container calls is bounded (`METERING_MAX_CONTAINERS`, default 200) and their concurrency is bounded (default 4). A tick never fans out one
unbounded loop per container.

One sample is written per **service + environment** per tick. The sample stores
increments, not cumulative readings:

| Column                                           | Unit             | How it is produced                                             |
| ------------------------------------------------ | ---------------- | -------------------------------------------------------------- |
| `cpu_core_seconds`                               | CPU core-seconds | `cpu_stats.cpu_usage.total_usage` delta ÷ 10⁹                  |
| `memory_byte_seconds`                            | byte-seconds     | working set (`usage - cache`) × elapsed seconds                |
| `network_rx_bytes` / `network_tx_bytes`          | bytes            | sum of `networks[*].rx_bytes/tx_bytes` deltas                  |
| `block_read_bytes` / `block_write_bytes`         | bytes            | sum of block-IO `Read`/`Write` counter deltas                  |
| `running_replicas`                               | count            | labelled running containers observed in the group              |
| `storage_bytes`                                  | bytes            | labelled volumes' `UsageData.Size`, when the engine reports it |
| `host_disk_used_bytes` / `host_disk_total_bytes` | bytes            | the host filesystem's `statfs`, when available                 |

The first tick after a collector start has no previous counters, so its
CPU/network/block contribution is zero; that interval is a baseline, not a
measured zero. A container restart resets its counters; a negative delta is
clamped to zero rather than becoming negative usage. A failed stats call writes
**no sample** for that container — a missing measurement is not zero.

`storage_bytes` is present only when the engine returns `UsageData.Size` for a
labelled volume **and** the volume carries the service/environment labels.
Host disk usage is always host-wide, not per service; it is reported as a
separate fact and is never summed into a service's storage.

## Samples, rollups and retention

Two global tables hold the data:

- `metering_samples` — one immutable row per service/environment/node/tick. Its
  unique key is `(service_id, environment, node_id, sampled_at)`, so a replayed
  tick is a no-op rather than a duplicate while two nodes can meter the same
  service independently.
- `metering_rollups` — exact aggregates per `(resolution, service_id,
environment, bucket_start)`. The resolutions are `hour` and `day`.

The rollup pass recomputes a bucket **from its samples and replaces it**. It
never adds to an existing bucket. That makes an overlapping pass, a restart, or
a manual replay idempotent: the same samples always produce the same bucket.
After a restart the first pass backfills every day still present in the sample
window, then later passes rebuild only the current and previous hour/day.

Retention is applied after the rollup:

| Layer                                          | Kept for |
| ---------------------------------------------- | -------- |
| `metering_samples`                             | 7 days   |
| `metering_rollups` where `resolution = 'hour'` | 7 days   |
| `metering_rollups` where `resolution = 'day'`  | 90 days  |

The daily bucket is written before its source samples are deleted, so
downsampling cannot lose a day.

## Read surface

The runtime contract exposes `metering.get`:

- `range` is `7d | 30d | 90d`; `7d` reads hourly buckets, longer windows read
  daily buckets.
- Each bucket carries the service/environment ids, names (joined read-only from
  `projects`/`services`), raw units, `sampleCount`, and the latest storage
  value.
- `sampleCount: 0` means **no source answered**. The BFF keeps every measured
  figure `null` in that case rather than plotting zero.

The BFF's Usage screen (`/settings/usage`) fills `cpuHours`, `memoryGibHours`,
`egressBytes`, `storageBytes` and the CPU/memory/egress series from metering
when the runtime answered. A dead or refused metering leg leaves those fields
`null`; releases still come from identity's deployment analytics. The BFF
filters metering rows to the projects the caller can see before showing them.

The BFF's Metering screen (`/settings/metering`) shows the same measurements,
joins identity's deployment counts (per project and per service) for the same
window, and edits the project quotas. It reads `metering.get`, the project list
and the deployment analytics; it never writes a metering row. A failed identity
leg leaves the release columns null and names `releases` in `notChecked`.

## Quotas

Quotas are stored in the project's resource settings (the existing
`projects.settings` JSONB), next to the limits that already existed:

| Setting                                  | Scope                            | Enforced at                                    |
| ---------------------------------------- | -------------------------------- | ---------------------------------------------- |
| `defaultCpuLimit` / `defaultMemoryLimit` | per service, default and ceiling | service create and deploy (resolver)           |
| `maxCpuLimit` / `maxMemoryLimit`         | per service, hard cap            | deploy and scale                               |
| `maxReplicasPerService`                  | per service                      | deploy and scale                               |
| `maxServicesPerProject`                  | project                          | service create (existing quota)                |
| `maxStorageBytes`                        | project                          | deploy, against measured labelled volume bytes |

The effective CPU/memory ceiling is the **lower** of the explicit quota and the
legacy default; raising one never silently loosens the other. The effective
replica ceiling is the lower of `maxReplicasPerService` and the environment's
own `replicas.max`. `maxServicesPerProject` is the project service's existing
quota and keeps counting sub-services.

A refusal is `RuntimeQuotaExceeded` (an oRPC `CONFLICT`) carrying the resource
(`cpu`, `memory`, `replicas`, `services`, `storage`), the requested value, the
limit, and a sentence naming both. Examples:

- "This service requests 1.50 cores (1500m CPU), above the project CPU quota of
  1000m CPU (1.00 cores). Lower its CPU limit or ask an administrator to raise
  the quota."
- "Replica count 9 is above the project quota of 3 per service."

Storage is checked only when a measurement exists. If no rollup has measured
`storageBytes`, the deploy proceeds and the screen says "Not reported"; treating
an absent measurement as zero would refuse every deploy before the first
volume sample and would be a false claim.

## Failure behavior

- Docker unreachable or container listing fails: the tick logs a warning and
  writes no samples. The next successful tick resumes from the last counters.
- One container's stats call fails/timeouts (10 s): only that container's
  contribution is missing; others still write.
- Volume listing fails: samples still carry CPU/memory/network; storage stays
  null.
- Host `statfs` fails: disk columns stay null.
- The rollup pass fails: buckets are unchanged (the write is transactional per
  statement for each call); the next pass rebuilds the same window from samples.
- Runtime metering read fails: the BFF leaves measured figures null and the
  screen says "Not reported"; it does not invent a zero.
- The project list fails on the Usage screen: metering figures/groups are
  withheld, because the BFF cannot prove which projects the caller may see.

## Non-goals

- **Not the price book.** Metering measures quantities; prices, budgets and invoices are the
  billing surface in [45 — Billing & costs](./45-billing-and-costs.md). Cost is derived from these
  rollups by the active price sheet, never written back into them. Storage is not rated: this
  collector stores a maximum byte count, not byte-seconds, so a storage rate has no measured
  quantity to multiply.
- **Not cluster-wide accounting.** The collector reads the engine visible to
  this runtime process. In a multi-node swarm it meters the containers that
  engine reports; a future per-node collector can write the same sample shape.
- **Not a sampling of idle services.** A service with no running labelled
  container produces no sample, so the screen shows no measurement rather than a
  zero.
- **Not a storage scanner.** Volume bytes come from Docker's own `UsageData`
  when present; the platform does not walk the filesystem or run `du`.
- **Not a quota for infrastructure services.** Platform services (Postgres,
  Traefik, the runtime itself) carry no project/service labels and are excluded.
- **No historical rewrite.** Retention deletes old rows; it does not keep an
  audit of deleted usage.
