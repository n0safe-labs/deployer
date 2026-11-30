# 25 — Can the deployer run the Affluences deployment layer?

The question is not whether Kubernetes YAML can be rendered. It is whether the deployer can **hold
and operate the same release model** the Affluences deployment repository expresses: ~100 services,
two tenants, two stages, per-environment images, 365 external secrets, 25 middlewares, and 65
scheduled jobs.

**Verdict: the long-running half imports and validates today; the scheduled half and external
secret sync are real gaps. Both are measurable, and neither is a rewrite.**

98 of the 100 long-running workloads — every one that exists in a production environment (77
Affluences + 21 Lineberty) — convert into the deployer's declarative format and **pass
`deployerManifestSchema` with zero issues**. (The other two are staging-only: `appbookingsse` and
`hyperion-dataset-decryptor`.) The import skips five fields (four ConfigMap mounts and one second container). The unhandled capabilities are: 65
scheduled workloads, 365 secret keys from GCP Secret Manager, 50 scrape targets, 1 UDP route, chat
notifications, and one model decision (per-environment image tags — 41 of 74 services differ between
production and staging).

Numbers come from the real repository:

```bash
python3 tools/affluences-parity/analyze.py \
  --source ~/Bureau/projects/affluences/deployments --out docs/architecture \
  --json /tmp/affluences-inventory.json
python3 tools/affluences-parity/build_manifest.py \
  --inventory /tmp/affluences-inventory.json \
  --tenant affluences --env production \
  --out docs/architecture/25b-affluences-manifest.yaml --check
```

Acceptance for the edge: `bun run tools/affluences-parity/check-middlewares.ts <inventory.json>` renders
every real middleware through the deployer's schemas — 25 of 25, zero refusals.

Outputs: `25a-affluences-inventory.md` (the summary; the full object inventory is regenerable JSON), `25b-affluences-manifest.yaml`
and `25b-affluences-lineberty-manifest.yaml` (generated `deployer.yaml`, not applied).

## What the Affluences layer actually contains

| | |
|---|---|
| apps (manifest trees) | 99 |
| app × environment overlays | 195 across 4 environments |
| environments | `production`, `staging` (Affluences) + `production-lineberty`, `staging-lineberty` |
| long-running workloads | 100 Deployments (96 in two envs, 4 in one) |
| distinct images | 128 |
| scheduled workloads | 65 distinct (55 `CronWorkflow`, 10 `CronJob`), 62 in two envs |
| `ExternalSecret`s / distinct keys | 332 distinct (654 rendered) / 365 |
| Ingress / distinct hosts | 38 distinct (65 rendered) / 54 |
| `TunnelBinding` / distinct FQDNs | 53 distinct (98 rendered) / 47 |
| Traefik `Middleware`s / kinds | 25 distinct (47 rendered) / 7 |
| scrape targets (`ServiceMonitor`, `PodMonitor`, `PodMonitoring`) | 50 distinct |
| ConfigMaps | 5 distinct (7 rendered) |
| UDP routes | 1 |
| multi-container pods | 1 (`sites-service-redis`: `redis` + `redis-exporter`) |

The repository is a release process, not just manifests: `tools/` build every overlay and gate a
merge request on image existence in the registry, secret-key existence in GCP Secret Manager, schema
conformity (kubeconform) and Kyverno policy. Staging-only changes are auto-approved; production
needs a human. ArgoCD then reconciles and self-heals.

## Import proof

`build_manifest.py` emits one service per Deployment with its image, port, env (literal values, and
`sync: false` for anything sourced from a Secret), health probe, and settings
(`runtime.replicas`, `runtime.cpuCores`, `runtime.memoryMiB`), plus two stable environments. The real
schema then parses it:

| tenant | services emitted | manifest schema | skipped fields |
|---|---|---|---|
| Affluences | 77 | **valid** | 5 |
| Lineberty | 21 | **valid** | 0 |

Both halves of that shape are registered as executable (`container-registry` provider, `manual`
builder), so this is a deployable import, not a schema-only exercise
(`packages/contracts/entities/src/entities/service/executor-registry.ts`).

The five skips are the model boundary, not noise: 4 services mount a ConfigMap as a file (the
manifest has volumes but no config-content resource), and `sites-service-redis` runs two images in
one pod (the manifest service is one image; a `compose` service can hold both).

The manifest deliberately does not own the edge. In the same production slice it does not carry 30
Ingresses, 45 TunnelBindings, 18 middlewares, 55 schedules, 276 ExternalSecrets, 33 scrape targets
or 1 UDP route — those belong to their own deployer resources (ingress definitions/chains/routes,
network providers, schedules, secret providers, scrape config). The import is therefore
manifest + edge resources, not one file.

## Capability matrix

| Affluences mechanism | Deployer equivalent | Verdict | Evidence |
|---|---|---|---|
| Desired state in git per app, reconciled (ArgoCD self-heal/prune) | config-as-code manifest + git-backed config repo (fetch/merge, signed commits) + config revisions | **PARTIAL** — plan/apply and revisions; no continuous reconcile or drift detection | `packages/contracts/project/modules/manifest/schemas.ts`, `project/src/modules/config-repo/services/config-repo-git.ts`, migration `0054` |
| 4 environments, per-env image/replicas/env/hosts | environments as first-class (`kind`, `rules`), env variables, promotions, settings overlay by `env_kind` | **PARTIAL** — everything except the per-env image tag: **41 of 74** Affluences services and **13 of 21** Lineberty services differ between prod and staging. Promotion carries the built digest, but "pin tag X in staging" has no field | `environment.schema.ts`, `environment_promotions`, `resolve.ts` |
| Runtime config (image, command/args, env, limits, replicas, probes) | service + 32-key settings registry (`runtime.replicas`, `runtime.cpuCores`, `runtime.memoryMiB`, full probe, restart, rolling update) + `resourceLimits`/`processes` | **PASS** | `specs.ts`, `services` table, `applySettingsToSavedService` |
| 65 scheduled workloads (`CronWorkflow`, `CronJob`) | vocabulary declared (`runner.kind: 'schedule'` with cron/timezone/overlap/retries/TTL) but nothing persists or executes it; only env `schedule` triggers for previews | **MISSING in the runtime** | `component.schema.ts` (no table, no runner), `database_backup_schedules`, `health_check_jobs` |
| 365 secret keys from GCP Secret Manager | secret env vars sealed at rest; external stores refused on purpose until `PROJ-035` | **MISSING for sync**, PASS for storage | `service-config-validation.ts` (`authSecretRef` accepts only `default`/`none`), encrypted env columns |
| 54 hosts, 38 Ingresses, TLS | ingress definitions/chains/routes + domains + TLS | **PASS** | migrations `0063/0066`, `compileIngress` |
| 47 Cloudflare tunnel FQDNs | network providers including Cloudflare tunnels, zones, records | **PASS** | `fleet/src/modules/providers/dns`, `network/tunnels` |
| 25 Traefik middlewares, 7 kinds | 17 middleware kinds with schema + rules + exact render | **PASS** — all 25 real middlewares validate and render through the kind schemas (`check-middlewares.ts`) | `packages/capabilities/src/middleware.ts` |
| 50 scrape targets | deployer exposes its own `/metrics`; no per-service scrape config | **MISSING** | `node-agent/.../metrics.controller.ts` |
| 1 multi-container pod | `compose` service type holds several containers; single-image `processes` cannot | **PARTIAL**, low impact | `serviceTypeSchema`, `processes` |
| 1 UDP route | HTTP-only ingress compiler | **MISSING**, low impact | `middleware.ts` / `ingress.ts` |
| Merge gates: image exists, secret exists, conformance, staging auto-approve | typed-model validation + settings validation + impact diff + approvals (`requireApprovalForProduction`, second approver) + registry credentials | **PASS for the typed model**; raw-manifest conformance is **N/A** by design | `validate.ts`, `deployment_approvals`, `approval.ts` |
| Promotion, rollback, immutable artifacts | `environment_promotions`, `deployment_rollbacks`, `image_digest`, release manifest | **PASS** | migrations `0055/0057` |
| Google Chat deploy/degraded notifications | inbox/incidents + web push | **PARTIAL** — no outbound chat webhook adapter | `identity/src/modules/push/adapters`, `bff/src/modules/inbox` |
| Namespace isolation | projects, groups, Docker networks | **PARTIAL** — logical isolation, not kernel namespaces | groups + `network` config |

## Gaps, smallest useful slice first

Closed since the audit: the four missing middleware kinds (`redirectRegex`, `replacePathRegex`,
`addPrefix`, `buffering`) now exist — 17 kinds, 64 capability tests green.

1. **Per-environment image tag** — the only environment field with no home, and 54 of 95 paired
   services need it. Either a per-environment image override (matches Affluences directly) or a
   documented rule that promotion is the only path. Decide before the importer is written.
2. **Scheduled workloads** — persist the declared `runner.kind: 'schedule'` shape, resolve cron,
   timezone, overlap, command and TTL, and start a one-shot container from the same image/env path.
   CronJob-equivalent only: no DAG, no parameters. Covers 65 of 65.
3. **External secret store** — a `SecretProvider` port (GCP Secret Manager first) resolving a
   `secretRef` into the encrypted env snapshot at deploy, plus a key-exists check at save. This is
   the missing `PROJ-035`; 365 keys depend on it.
4. **Scrape configuration** — per-service metrics path/port and a label contract rendered into the
   node's discovery. 50 targets.
5. **UDP/L4 route** — a Traefik UDP router entry. 1 route; do last.
6. **Chat notification adapter** — outbound webhook on deploy/degraded. Small, independent.

## Decisions, not code

- **Reconcile vs deploy.** Affluences' git repo is the desired state and ArgoCD continuously
  converges it. The deployer applies on demand and records revisions. If drift correction matters,
  the slice is a scheduled `manifest.plan` against the config repo surfacing differences — the
  planner and differ already exist.
- **One project per tenant, two environments each.** Affluences and Lineberty share no image or
  secret, so they are two projects, not four environments in one. This falls out of the import and
  should stay.

## What "handled perfectly" means

Import the repository as two projects, 98 services, 365 secret refs resolved from GSM, all 25
middlewares compiled, 65 schedules running, 50 scrape targets live, 54 hosts and 47 tunnel FQDNs
bound, with zero hand-written YAML — then change an image tag in staging and watch the impact diff
name exactly what moves. The importer is the remaining proof: `analyze.py` and `build_manifest.py`
already extract the facts; after gaps 1–4 the same scripts emit the full project, and `manifest.plan`
becomes the import report.
