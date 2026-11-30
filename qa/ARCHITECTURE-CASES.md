# Architecture use cases — 150 whole-platform scenarios

Second suite. Each case is designed from zero as a complete business platform, then judged
against what this deployer can actually express and enforce today.

Verdicts mean:

- **SUPPORTED** — the platform can do it end to end, browser and API.
- **PARTIAL** — some surface exists but a step is mocked, browser-local, or not enforced server-side.
- **MISSING** — no primitive exists; the case names the capability and where it belongs.

A blocked or refused state is a failure, not a pass. A dashboard picture without server
enforcement counts as absent.

Shared substrate in every case: group tree (8 levels, cascading settings with
`override|merge|default`, `enforce`, `allow`), environments declared per group and inherited,
services with `source → build → image → run`, per-service releases with approvals and
rollback, ports/bindings/policies, network lanes with DNS/TLS, fleet nodes with manual
capacity admission, identity roles/grants/audit, and CI-style previews driven by PR webhooks.

---

## Fintech — global payment platform (`XF`)

Architecture: `fintech` → `edge` (`edge-eu`, `edge-us`), `payments` (`gateway`, `payment-api`,
`ledger`+Postgres, `reconciliation` cron), `risk` (`fraud-scoring` worker, queue,
`notification-worker`), `audit` (append-only store), `shared`. Environments `dev`, `staging`,
`prod-eu`, `prod-us`, `dr`; production tier parks releases for approval.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XF-01 | Bootstrap the regulated company tree with enforced baseline | SUPPORTED | — |
| XF-02 | Create the PCI-scoped payment core (boundary, ports, ledger volume) | SUPPORTED | secrets are variable references, no managed store |
| XF-03 | Risk + notification pipeline, queue/worker/cron | SUPPORTED | no dead-letter or backlog SLO model |
| XF-04 | Audit store with separation of duties | PARTIAL | group grants are browser-local (`domains/tree/access-store.ts`) |
| XF-05 | Reorganise into regional groups | SUPPORTED | no bulk move or downstream diff preview |
| XF-06 | Promote the whole platform dev→staging→prod | PARTIAL | “Promote to…” is sample data; no promotion API |
| XF-07 | Ledger-first coordinated release across services | MISSING | no release train/DAG/atomic rollback (fleet release orchestrator) |
| XF-08 | Multi-region active-active prod-eu/prod-us | MISSING | no regional cluster, global LB, or failover; regions are labels |
| XF-09 | Sev-1 freeze, drain, roll back | PARTIAL | no freeze window, incident object, or platform-wide rollback |
| XF-10 | Fraud model canary with automatic stop | PARTIAL | no SLO gate or auto-rollback; probes are availability only |
| XF-11 | Quarterly PCI access review and least privilege | PARTIAL | review is sample data; grants not persisted; no break-glass |
| XF-12 | Rotate PSP, DB, signing secrets | PARTIAL | no secret store, versioning, dual-validity, retirement |
| XF-13 | DR restore of ledger and audit | MISSING | backups are a settings choice; no execution or restore |
| XF-14 | EU/US data-residency isolation | MISSING | no residency policy or region-affinity enforcement |
| XF-15 | Migrate legacy payments with dual-run cutover | PARTIAL | no bulk import, weighted DNS shift, or cutover object |

## E-commerce marketplace (`XM`)

Architecture: storefront, checkout, payments, inventory, search, recommendation, workers, image
CDN, observability; staging/production; seller previews.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XM-01 | Whole-platform bootstrap, ordered and resumable | PARTIAL | apply has no plan/rollback; half-built platform on failure |
| XM-02 | Ship one version across six services, ordered | PARTIAL | release target is one service; no release set or set rollback |
| XM-03 | Zero-downtime flash-sale deploy | PARTIAL | freeze windows and same-service serialization are dashboard-only |
| XM-04 | Canary 5→25→100 with metric gate | PARTIAL | no canary executor; `canarySteps` is configuration |
| XM-05 | Staging→production promotion, same digest | PARTIAL | Promote is sample data; a trigger rebuilds from source |
| XM-06 | Dependency wiring with env injection | PARTIAL | bindings persist but runtime never reads them or orders deploys |
| XM-07 | Online data migration with pre-deploy gate | PARTIAL | no migration ledger, lock, or irreversible-DDL guard |
| XM-08 | 300 seller previews, token-gated, TTL | PARTIAL | previews are PR-only, single root service, no tenant quota |
| XM-09 | Marketplace operator access and audit | SUPPORTED | — |
| XM-10 | Cost visibility and budget guardrails | MISSING | `usage` is mock data; no metering, allocation, or budget contract |
| XM-11 | Payment outage incident response | PARTIAL | alerts and status page are mock; no incident record |
| XM-12 | Product image CDN | PARTIAL | no CDN distribution, cache rules, signed URLs, or purge |
| XM-13 | Flash-sale autoscaling with pre-warm | PARTIAL | autoscale is CPU-target only; no reserved capacity |
| XM-14 | Disaster recovery to a second region | MISSING | no backup executor, replication, restore, or failover run |
| XM-15 | Observability substrate (traces, metrics, SLO) | PARTIAL | no telemetry ingest/query; resource history is sample data |

## SaaS control plane (`XS`)

Architecture: control plane, tenant provisioning, identity, billing, per-tenant database,
background jobs, admin console, feature flags, staged rollout, audit, DR.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XS-01 | Tenant signup and provisioning | MISSING | no tenant/org entity; data is owned per account |
| XS-02 | Tenant offboarding and erasure | MISSING | no cascade delete, backup purge, or erasure attestation |
| XS-03 | Per-tenant group tree | PARTIAL | tree is scoped to `ownerId`; no `tenant_id` on groups |
| XS-04 | Tenant identity: members, SSO, SCIM | MISSING | no org membership, SAML/OIDC, or SCIM implementation |
| XS-05 | Delegated tenant administration | PARTIAL | group grants modelled in the browser, not stored or enforced |
| XS-06 | Shared vs dedicated tenant data plane | MISSING | managed DBs are per service; no isolation tiers |
| XS-07 | Per-tenant managed database lifecycle | PARTIAL | no rotation schedule, dependency guard, or tenant grouping |
| XS-08 | Environment promotion inside a tenant | PARTIAL | no cross-environment artifact promotion endpoint |
| XS-09 | Staged rollout to tenants, kill switch | MISSING | no flag service, cohorts, or per-tenant evaluation |
| XS-10 | Billing metering and plan enforcement | MISSING | no usage events, pricing, invoice, or quota |
| XS-11 | Dunning and reversible suspension | MISSING | no tenant status machine or read-only mode |
| XS-12 | Tenant migration between clusters | MISSING | no export/import, sync, or routing cutover |
| XS-13 | Per-tenant audit and compliance export | PARTIAL | audit is keyed by actor; no tenant filter or retention |
| XS-14 | Cross-tenant break-glass | PARTIAL | grant primitives exist; scope not enforced, no expiry sweep |
| XS-15 | Per-tenant disaster recovery | PARTIAL | backups exist; no restore, PITR, or drill |

## Data / ML platform (`XD`)

Architecture: ingestion, object store, lakehouse, feature store, training jobs (GPU),
experiment tracking, model registry, serving, batch scoring, scheduler, notebooks, monitoring.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XD-01 | Full data-platform stack bootstrap | MISSING | no storage/bucket provisioning, no ordered multi-service bootstrap |
| XD-02 | Dataset → volume wiring, hash-pinned | PARTIAL | uploads are temporary; volumes have no source/size/ro flag |
| XD-03 | GPU pool and placement | MISSING | fleet tracks CPU/memory only; no labels, taints, or device inventory |
| XD-04 | Notebook workspace, idle-culled | MISSING | no per-user ephemeral workload, TTL, or per-user route |
| XD-05 | Training job execution | MISSING | every workload is a long-lived service; no job, timeout, exit status |
| XD-06 | Parallel sweep with cap and pruning | MISSING | no job primitive, fan-out, or quota object |
| XD-07 | Scheduled retraining | MISSING | triggers are VCS/image events only; no cron or DAG |
| XD-08 | Experiment tracking and lineage | MISSING | audit covers identity, not workloads; no run/artifact/lineage |
| XD-09 | Model promotion staging→prod | PARTIAL | approvals and digest pins exist; no model version entity |
| XD-10 | Canary inference with auto-abort | MISSING | routers have no weights; no metrics for gating |
| XD-11 | Model rollback | PARTIAL | service rollback works; no model pointer or weight-aware revert |
| XD-12 | Batch scoring, sharded and resumable | MISSING | no job kind, sharding, checkpoint, or object-store writer |
| XD-13 | Serving autoscale and zero-downtime swap | MISSING | no replica/scale field in the service schema |
| XD-14 | Quotas and cost controls | MISSING | no quota, metering, price, or group attribution |
| XD-15 | Multi-env parity and DR | PARTIAL | env model exists; no backup, snapshot, or restore |

## Healthcare / HIPAA (`XH`)

Architecture: EHR/FHIR API, patient portal, clinician UI, records DB, audit log, imaging store,
integration workers, identity, break-glass, backups/DR, PHI boundary, BAA tracking.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XH-01 | Whole-platform onboarding with PHI environments | PARTIAL | onboarding works; no tenant provisioning, BAA intake, or PHI flag |
| XH-02 | Workforce identity, SSO, SCIM | MISSING | no federation or IdP-driven deprovision |
| XH-03 | Patient identity and portal enrollment | MISSING | subjects are `user|team` only; no patient principal or consent |
| XH-04 | FHIR API and integration workers | MISSING | no FHIR/HL7 schemas, queue, DLQ, or replay |
| XH-05 | Clinician UI and PHI session handling | PARTIAL | permission strings only; no record scope or PHI log redaction |
| XH-06 | Records DB: encrypted at rest, residency | MISSING | container + volume only; no KMS, residency, or legal hold |
| XH-07 | Imaging store and viewer | MISSING | no object lifecycle, DICOM index, or de-identification |
| XH-08 | PHI boundary and isolation | PARTIAL | exposure rules exist; no PHI classification or egress policy |
| XH-09 | Audit trail for PHI access | PARTIAL | audit swallows append failures; no hash chain or retention |
| XH-10 | Break-glass emergency access | MISSING | grants are additive and non-expiring; approvals block, not grant |
| XH-11 | Environment promotion and change control | PARTIAL | no signing/provenance, change linkage, or SoD |
| XH-12 | BAA and vendor/subprocessor access | MISSING | no BAA registry, external identity, or time-bound scope |
| XH-13 | Backup/restore and DR drill | MISSING | no backup subsystem, restore, or drill evidence |
| XH-14 | Incident response and breach notification | PARTIAL | incident ledger is service/deployment only; no breach workflow |
| XH-15 | Legacy data migration and cutover | MISSING | uploads are build archives only; no data migration primitive |

## Media / streaming (`XME`)

Architecture: ingest, transcode workers, origin, CDN, DRM/key service, playback API,
recommendations, analytics, storage lifecycle, multi-region, blue-green, DR.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XME-01 | Ingest and validate a mezzanine | MISSING | no object store, multipart upload, checksums, or event bus |
| XME-02 | VOD transcode ladder | PARTIAL | workers run; no GPU accounting, autoscale, or retry/DLQ |
| XME-03 | Package and publish to origin + CDN | PARTIAL | origin can be a container; no CDN or object store |
| XME-04 | Playback session and DRM license | PARTIAL | app + domain + TLS; no KMS/HSM, license server, or signed URLs |
| XME-05 | Recommendation model rollout | PARTIAL | static Traefik weights; no experiment API or model registry |
| XME-06 | Analytics and QoE pipeline | PARTIAL | collector runs; no stream, warehouse, or schema registry |
| XME-07 | Storage lifecycle and cost control | MISSING | no lifecycle policy, legal hold, egress metering, or budgets |
| XME-08 | Multi-region active-active deploy | PARTIAL | node labels exist; scheduler never consumes them |
| XME-09 | Global blue-green traffic switch | PARTIAL | DNS is A/AAAA/CNAME/TXT only; no weights or health failover |
| XME-10 | Roll back a bad release | SUPPORTED | single service, single cluster; no CDN purge |
| XME-11 | Transcode burst / surge | PARTIAL | manual capacity only; no autoscaler or priority queue |
| XME-12 | CDN/origin lockdown | MISSING | no signed URLs, WAF, geo policy, or purge |
| XME-13 | Regional DR failover | MISSING | no replication, backups, or orchestrated failover |
| XME-14 | Content migration from a legacy provider | PARTIAL | worker can run an importer; no object store or checksums |
| XME-15 | Live event at 100× concurrency | PARTIAL | containers can host it; no autoscale or live packaging |

## IoT / edge fleet (`XI`)

Architecture: device registry, MQTT broker, edge agents per site, telemetry pipeline, TSDB,
OTA updates, dashboards, site groups, intermittent connectivity, staged rollouts.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XI-01 | Site onboarding (gateway + 40 sensors) | PARTIAL | no site/device entity; nodes are servers, not devices |
| XI-02 | Device identity lifecycle | MISSING | no device PKI, attestation, rotation, or revocation |
| XI-03 | Edge daemon placement, one per site | PARTIAL | placement is cpu/mem only; no label constraints or singleton |
| XI-04 | MQTT broker and topic auth | MISSING | no broker, ACL, or bridge; network is L3/L7 HTTP |
| XI-05 | Telemetry pipeline to a TSDB | MISSING | no ingest, queue, or time-series store |
| XI-06 | Telemetry retention and downsample | MISSING | only deployment retention exists |
| XI-07 | Staged OTA across waves | PARTIAL | rollout planner is written but unregistered; no OTA entity |
| XI-08 | OTA supply chain and A/B flash | MISSING | registry is container-only; no firmware signing or slots |
| XI-09 | Intermittent connectivity, replay | MISSING | mesh assumes reachable peers; no store-and-forward |
| XI-10 | Offline autonomy at the edge | MISSING | no edge rules engine or local policy store |
| XI-11 | Reconnect reconciliation | PARTIAL | drift service compares deployment id only; unregistered |
| XI-12 | Site groups and policy cascade | PARTIAL | cascade works; nodes are group/service only |
| XI-13 | Cross-site isolation | PARTIAL | L3 boundary exists; no broker/TSDB tenancy |
| XI-14 | Site-scoped access | PARTIAL | grants are group+env-kind, not site or device |
| XI-15 | Fleet-wide incident | PARTIAL | containment/rollback are unregistered classes; no incident object |

## Open-source community (`XO`)

Architecture: site/docs, package registry, CI workers, PR/fork previews, moderation,
sponsorship, search, analytics, public status, abuse controls, maintainer access.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XO-01 | Fork PR preview without secrets | MISSING | no fork/trust classification; previews get project secrets |
| XO-02 | Multi-service preview fan-out | PARTIAL | run plan is correct; no per-PR budget, 100-project window |
| XO-03 | Untrusted build isolation | MISSING | shared builder, SSH socket still mountable, no trust class |
| XO-04 | Untrusted preview runtime | MISSING | policies are stored, never translated into container rules |
| XO-05 | Label gate before preview | MISSING | rules match event/branch/tag/path only; no label gate |
| XO-06 | Approval before production | SUPPORTED | — |
| XO-07 | Shared-domain routing and TLS for previews | SUPPORTED | — |
| XO-08 | Website and docs on a custom domain | SUPPORTED | — |
| XO-09 | Package publishing and search | MISSING | registries are container credentials; no package entity |
| XO-10 | CI worker for contributor tests | PARTIAL | durable queue exists; no user job contract; Jobs screen is mock |
| XO-11 | Resource caps and fair use | PARTIAL | per-service limits only; no tenant aggregate or egress quota |
| XO-12 | Maintainer access delegation | PARTIAL | grant contracts unimplemented (“CONTRACT ONLY”) |
| XO-13 | Moderation of an abusive account | PARTIAL | suspension and audit work; no report entity or bot control |
| XO-14 | Incident and takedown | PARTIAL | preview destroy + audit; no project kill switch or legal hold |
| XO-15 | Sponsorship, entitlements, status | MISSING | no plan/billing layer; status page is mock |

## Enterprise IDP (`XN`)

Architecture: 40+ services in a monorepo, shared libraries, team groups, environments,
approvals, catalog, ownership, cost, dependency graph, migrations, incident, audit,

| id | case | verdict | blocking gap |
|---|---|---|---|
| XN-01 | Organisation bootstrap from a repo | PARTIAL | org document carries config only; env declarations never reach runtime |
| XN-02 | Team onboarding with subtree + env scope | MISSING | group-access router unimplemented; no team entity |
| XN-03 | Service catalog and ownership | PARTIAL | owner/tier stored but unread; index filters exclude them |
| XN-04 | 40-service monorepo rollout in waves | PARTIAL | creation is one POST per service; bulk redeploy is a client loop |
| XN-05 | Shared-library change fan-out | MISSING | no workspace package graph or reverse path lookup |
| XN-06 | Dependency edge change with ordering | SUPPORTED | cycles detected at read/deploy, not refused on write |
| XN-07 | Tiered production approval (2 approvers) | PARTIAL | one boolean gate, hardcoded role, tree key never read |
| XN-08 | Release freeze with break-glass | MISSING | no freeze key in the catalog or runtime |
| XN-09 | Environment promotion, same digest | PARTIAL | no promote endpoint; a trigger rebuilds from source |
| XN-10 | Multi-cluster placement and failover | MISSING | one Swarm cluster; `placement.regions` has no consumer |
| XN-11 | Migration onto the platform | PARTIAL | config repo covers projects/services/envs/deps only |
| XN-12 | Cost and chargeback | MISSING | usage is mock; no cost contract; owner is a free string |
| XN-13 | Incident blast radius | MISSING | DAG/containment exist but unwired; no cross-project query |
| XN-14 | Incident lifecycle | PARTIAL | incidents are projections of notification rows |
| XN-15 | Audit and compliance evidence | PARTIAL | audit, config history and deploys are separate stores |

## Early-stage startup (`XT`)

Architecture: marketing site, web app, API, worker, cron, Postgres, Redis, object storage,
email/webhooks, observability, staging/production, cost controls, single founder.

| id | case | verdict | blocking gap |
|---|---|---|---|
| XT-01 | Bootstrap on one VPS | SUPPORTED | — |
| XT-02 | Launch the full stack in one action | PARTIAL | cron and object storage are model-only |
| XT-03 | TLS hostnames for site and app | SUPPORTED | — |
| XT-04 | Staging and production from one definition | PARTIAL | promotion documented as planned |
| XT-05 | Idle environments near zero cost | MISSING | manual scale only; no scale-to-zero or budget |
| XT-06 | Nightly cron work | MISSING | Jobs UI is mock; no application scheduler |
| XT-07 | Transactional email and webhooks | PARTIAL | webhooks real; no email channel or SMTP primitive |
| XT-08 | Object storage for uploads | PARTIAL | image presets + volume; no bucket/credential lifecycle |
| XT-09 | Observe and alert the founder | PARTIAL | logs real; metrics, alert rules, status page are mock |
| XT-10 | Canary release and rollback | PARTIAL | rolling + rollback real; no canary controller or freeze |
| XT-11 | Single-founder production approvals | PARTIAL | gate real with sole-member exception; tree key unwired |
| XT-12 | Backup and restore production data | PARTIAL | encrypted backups; no restore contract or offsite |
| XT-13 | Handle a production incident | PARTIAL | inbox real; status page and paging mock |
| XT-14 | Grow to a multi-service fleet | PARTIAL | tree + enrollment real; group grants not persisted |
| XT-15 | Delete a trial environment cleanly | PARTIAL | no environment teardown, volume grace, or orphan GC |

---

## Rollup

| domain | supported | partial | missing |
|---|---|---|---|
| Fintech | 3 | 8 | 4 |
| Marketplace | 1 | 11 | 2 |
| SaaS | 0 | 6 | 9 |
| Data/ML | 0 | 4 | 11 |
| Healthcare | 0 | 6 | 9 |
| Media | 1 | 9 | 5 |
| IoT | 0 | 8 | 7 |
| OSS | 3 | 8 | 4 |
| Enterprise | 1 | 8 | 6 |
| Startup | 2 | 11 | 2 |
| **total** | **11** | **79** | **60** |

Eleven of 150 platform architectures are executable today. The same six gaps cause most of
the failures, in dependency order:

1. **Release orchestration** — no multi-service release set, DAG, atomic rollback, freeze
   windows, or canary executor. Blocks XM-02/03/04/05, XF-06/07/09/10, XN-04/07/08/09,
   XT-04/10/11, XS-08, XD-09/11/13, XME-09/10.
2. **Server-side group grants and teams** — `group-access` is contract-only; the dashboard
   keeps grants in the browser. Blocks XN-02, XS-05/14, XO-12, XF-04/11, XT-14, XI-14.
3. **Jobs and scheduling** — no workload kind for one-shot or scheduled work, no cron.
   Blocks XD-05/06/07/12, XT-06, XI-07, XF-03, XM-07.
4. **Data services** — no object storage, dataset/artifact entity, backup execution, or
   restore. Blocks XD-01/02/08/15, XF-13, XS-12/15, XH-06/13, XME-01/07/13, XT-08/12.
5. **Metering, alerts, telemetry** — usage, alerts, and status are mock data.
   Blocks XM-10/11/15, XN-12/14, XT-09/13, XS-10/11.
6. **Regional and device planes** — one Swarm cluster, no multi-region scheduling, no
   device/telemetry model. Blocks XF-08/14, XN-10, XME-08/13, XS-06, XI-01…XI-15.

Cases 1 and 2 are the ones that turn the largest number of PARTIALs into SUPPORTED without
new infrastructure, because the primitives already exist and only the enforcement or wiring
is missing.

## Status and backlog

Implemented while writing this suite:

- **Promotion carries the artifact** (`XF-06`, `XM-05`, `XS-08`, `XN-09`, `XT-04`). `releases.promote`
  and the runtime's `deploymentContract.promote` replay a successful release's image and digest into
  another environment of the same service; nothing is rebuilt, and a production target parks for
  approval. The dashboard's “Promote to…” now calls it. See `docs/architecture/service-model.md`.
- **A service without its own domain gets a generated address** (`XF-02`, `XM-01`, `T-C1`). The
  public lane's wildcard is now handed to the readiness context, so a missing domain is an advisory
  instead of a blocker on creation.
- **Group settings persist past ~100 kB** (every group case). `POST /groups/apply` was rejected with
  413 by the default 100 kB JSON parser; it now uses the documented 10 MiB ceiling.
- **Blank build-argument rows no longer block saving** (`F-C1`, `XD-*`). An added-but-unused row is
  ignored in validation and dropped on save.

Backlog, in the order that unblocks the most cases per unit of work:

| # | capability | location | unblocks |
|---|---|---|---|
| 1 | release set: target many services, ordered waves, aggregate status, set rollback | `packages/contracts/bff/modules/releases.ts`, `apps/api/tier/bff/src/modules/releases`, runtime queue | XM-01, XM-02, XF-07, XN-04 |
| 2 | server-stored group grants and effective access | `packages/nest/schema` (`group_grants`), `apps/api/tier/project/src/modules/group`, BFF `groups` | XN-02, XS-05, XO-12, XF-04/11, XT-14, XI-14 |
| 3 | freeze windows read by the trigger policy | `apps/api/tier/runtime/src/modules/deployment` + tree `releases` settings | XM-03, XN-08, XF-09 |
| 4 | job workload kind and an application scheduler | runtime queue + `packages/contracts/runtime` | XD-05/06/07/12, XT-06, XM-07 |
| 5 | object storage, dataset/artifact entity, backup execution and restore | new runtime data module | XD-01/02, XF-13, XS-12/15, XME-01, XT-08/12 |
| 6 | usage metering, alert rules, telemetry ingest | new BFF `usage`/`alerts`/`telemetry` | XM-10/11/15, XN-12/14, XT-09/13, XS-10 |
| 7 | region-aware placement and device/edge plane | fleet scheduler + new device model | XF-08/14, XN-10, XME-08/13, XI-01…15 |

