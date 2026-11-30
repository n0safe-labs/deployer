# 28b — The full Affluences plan (theoretical run)

`28a` imported services and groups. This plan adds everything else the stack needs to *run*:
per-environment images and settings, secret refs, scrape, multi-container pods, config files,
external-origin routes, middleware definitions/chains, and the 65 scheduled workflows (including
the 3 multi-step ones).

Generated from the real repository, never applied, no Affluences image or code pulled:

```bash
python3 tools/affluences-parity/analyze.py --source ~/Bureau/projects/affluences/deployments \
  --out docs/architecture --json /tmp/full.json
python3 tools/affluences-parity/import_full.py --inventory /tmp/full.json \
  --out /tmp/full-import-plan.json
bun run tools/affluences-parity/validate-full-plan.ts /tmp/full-import-plan.json
```

The plan goes to `/tmp`: it contains real hostnames and images, so it is never written into
the repository. The committed check is synthetic:
`python3 tools/affluences-parity/test_import_full.py` and the validator over
`/tmp/synthetic-full-import-plan.json` generated from
`tools/affluences-parity/fixtures/synthetic-inventory.json`.

Validation: every setting key exists in the registry, every number/option satisfies its control,
every secret value parses as a `secret://` ref, every chain names a declared definition, every
route has a host and a resolvable target (and a DNS-safe name and static prefix), and every
schedule has steps with images, a cron expression, and an existing host service. The pre-fix run
reported 2 projects, 98 services, 637 settings and 0 problems; schedule-only apps now add one
`<app>-scheduler` service each.

| | Affluences | Lineberty |
|---|---|---|
| groups (namespaces) | 27 | 1 |
| services | 77 | 21 |
| routes | 81 | 43 |
| …of which external origins | 1 | 0 |
| middleware definitions | 16 | 5 |
| chains | 13 | 2 |
| schedules | 55 | 10 |
| schedule steps | 58 | 10 |
| secret env refs (`secret://gcp/…`) | 381 | 31 |
| scraped services | 35 | 17 |
| sidecars | 1 | 0 |
| config files (ConfigMap mounts) | 4 | 0 |

## What the plan encodes, per piece

- **Environments** — staging + production per tenant; each service carries its production settings
  and a `staging` image/settings override (the per-environment image setting).
- **Secrets** — a `secretKeyRef` is resolved through the app's `ExternalSecret` target to its GSM
  key and written as `secret://gcp/<key>`. One target (`app-api-keys`) has no ExternalSecret in the
  repository; the plan references it by its own name and records that assumption.
- **Scrape** — every service with a ServiceMonitor/PodMonitoring gets
  `observability.metrics.enabled/path/port/interval`.
- **Pods** — the `sites-service-redis` pod (redis + redis-exporter) uses the compose builder with a
  sidecar; the four ConfigMap file mounts become `configFiles` with their real content.
- **Routes** — each Ingress host/backend becomes a route with matcher, TLS, public visibility and
  the app's chain; an ExternalName backend becomes an `externalUrl` route. Route names are hashed
  when the app+host+backend form exceeds the 63-character DNS limit, and repeated rules are
  deduplicated by `(service, host, path, externalUrl)`. A Kubernetes regex path keeps its leading
  static prefix (`/sitemap-{name:\w+}.xml` → `/sitemap`) or becomes null when it has none.
- **Schedules** — each CronWorkflow/CronJob becomes a schedule with its cron expression and
  concurrency policy mapped to overlap; every template becomes a step (image + command, or image
  entrypoint when the CronJob declares no command). The 3 multi-template workflows have 3–4 steps.
  An app whose only workloads are schedules gets a `<app>-scheduler` worker service to own them.

## Boundaries of the theoretical run

- **Schedules run as one-shot services on Swarm and as one-shot containers without Swarm.**
  A run is always removed; per-step exit codes are recorded.
- **Pods are compose-path only.** Single-container runners refuse sidecars/config files rather than
  silently dropping them; config files are host bind mounts, so a multi-node Swarm needs a shared
  filesystem for them to be visible on every node.
- **Namespaces stay logical.** Kubernetes namespaces here do not enforce network isolation (no
  NetworkPolicies in the repo), and neither do deployer groups, so this is faithful. Per-group
  networks remain an optional hardening, not a parity gap.
- **Workflow DAG branches/parameters** are represented as ordered steps; Argo's conditional
  branching is not an execution feature of the deployer.
- **Images** are placeholders for Affluences' own registry; third-party images are kept as written.
  Nothing is pulled by the import.
