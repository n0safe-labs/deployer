# 28 — Affluences as projects, groups and services

The earlier imports produced `deployer.yaml` files. This attempt asks a different question: if the
Affluences platform were a customer of this application, what would its **project → groups →
services** tree look like, and where would the product refuse to hold it?

It was generated from the real repository, not written by hand:

```bash
python3 tools/affluences-parity/analyze.py --source ~/Bureau/projects/affluences/deployments \
  --out docs/architecture --json /tmp/inv.json
python3 tools/affluences-parity/import_model.py --inventory /tmp/inv.json \
  --out docs/architecture/28a-affluences-import-plan.json
bun run tools/affluences-parity/validate-plan.ts docs/architecture/28a-affluences-import-plan.json
```

The plan is **not applied** (no rows written); it is the object a real import would post.

## Mapping used

| Affluences | Deployer |
|---|---|
| tenant (`affluences`, `lineberty`) | project |
| Kubernetes namespace (bounded context) | group |
| Deployment | service (`application`; `worker` when labelled) |
| `staging` / `production` overlay | environment (`stable`) |
| image tag per overlay | service image (no per-environment tag — gap) |
| container port, probes, resources, replicas | settings (`runtime.port`, `runtime.health.*`, `runtime.cpuCores`, `runtime.memoryMiB`, `runtime.replicas`) |
| plain env / `secretKeyRef` | env keys / secret refs (values not importable — gap) |
| Ingress host + backend | service domain |
| Traefik `Middleware` + annotation | middleware definition + chain |
| `TunnelBinding` | route visibility/public lane (tunnel provider) |
| `CronWorkflow` / `CronJob` | nothing (gap) |
| `ServiceMonitor` / `PodMonitoring` | nothing (gap) |

## What the plan contains

| | Affluences | Lineberty |
|---|---|---|
| projects | 1 | 1 |
| groups (namespaces) | 27 | 1 |
| services | 76 | 21 |
| hosts | 81 | 43 |
| middleware definitions | 16 | 5 |
| chains | 13 | 2 |
| paired staging/production services | 73 | 21 |
| …with a different image per stage | 41 | 13 |
| scheduled workloads (outside the plan) | 55 | 10 |
| secret env keys (outside the plan) | 381 | 31 |
| scrape targets (outside the plan) | 33 | 17 |
| multi-container pods (outside) | 1 | 0 |

Validation: **97 services, 374 settings, 0 problems**. Every setting key exists in the registry,
every number satisfies its control, names are unique per project, environments are present.

Groups came out as the 27 namespaces (`portal`, `ingest`, `transports`, `koios`, `hyperion`,
`sensors-*`, `reservations-*`, `internal`, …). Lineberty uses one namespace for all 21 services, so
it is one group; the tenant's domains are not separated in its manifests either.

## What already works for a business

Long-running services, two environments, per-service port/CPU/memory/replicas/health, env keys,
domains, middleware definitions and chains, weighted routes (API), approvals, rollback, image
digests, groups with inherited defaults and enforcement. The structure itself imports without a
single registry violation.

## What the product lacks for a real business

Ordered by how quickly it stops the import from being useful.

1. **Scheduled workloads (65).** `CronWorkflow`/`CronJob` have no service kind. A data company
   cannot run its pipelines at all; Affluences' data business is exactly this. Needs a schedule
   runner (cron/interval, overlap, retries, history), and for Argo-style workflows a job-step
   model or a delegated external scheduler trigger.
2. **Config-as-code cannot express groups.** `deployer.yaml` has project/environments/services;
   the group tree and the edge (definitions/chains/routes) are API-only. A real business expects
   its whole structure in git, reviewable and reconcilable. Also means no drift detection for the
   tree.
3. **Per-environment image — fixed (`runtime.image`, `29`).** Staging and production can now run
   different tags per environment, with group defaults and enforcement.
4. **External secret stores (412 secret env keys).** Values can be stored in the platform or
   referenced, but there is no GCP Secret Manager/Vault/AWS sync. A regulated business will not
   move its secrets into the deployer database.
5. **Metrics scrape configuration (50 targets).** Services can be probed, not scraped. Observability
   is a buying criterion, not a nice-to-have.
6. **Namespaces are logical, not isolation.** Groups inherit settings but share the project network;
   a business that uses namespaces for blast-radius separation would be downgraded.
7. **Sidecars (1 pod: redis + exporter) — implemented (`29`).** Sidecars + config-file mounts
   are represented on the compose path; single-container runners refuse them instead of dropping them.
8. **Smaller gaps:** chat/webhook notifications and an optional per-group network hardening. UDP,
   weighted-split UI, sidecars, config files, external origins, multi-step schedules and
   per-environment group settings are implemented; see `28b` for the full validated plan.

## The honest verdict

The tree imports and validates; the *operating model* is incomplete for two kinds of business:
data/pipeline companies (no schedules, no job DAGs) and regulated multi-tenant companies (no
external secret store, weak isolation). Everything web-serving works today.

The next step is not another importer: it is applying this plan to a scratch project and then
closing gaps 1–4 in that order, because each one is a category of customer, not a polish item.
