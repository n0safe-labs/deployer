# Dev Docker Compose log audit — 2026-12-18

Read-only audit of the complete dev Docker Compose log snapshot for
`products/internal/deployer`, taken **2026-12-17 ~23:06–23:33 local time**
(capture written ~23:30; final state check **2026-12-18 00:15:37 UTC**). The
snapshot covers **20 compose services** (`nextjs-nestjs` project) and all 20
container log streams plus the dependency-builder refresh capture.

- **Findings:** [`FINDINGS.md`](./FINDINGS.md) — **121 findings**
  (`DL-001`–`DL-121`), grouped, with severity, category, service/area, verbatim
  evidence excerpts, repository `file:line` fix targets, cause/impact and fix
  direction.
- **Fix roadmap:** [`ROADMAP.md`](./ROADMAP.md) — 18 phased work items
  (`R0.1`–`R0.5`, `R1.1`–`R1.6`, `R2.1`–`R2.5`, `R3.1`–`R3.2`), validation
  commands, ordering, acceptance tests, and a traceability matrix mapping all
  **121/121** findings.

## Purpose and scope

- Establish an honest, evidence-backed baseline of dev stack health, log
  signal, log correctness/coverage, and compose wiring faults.
- Capture every error, warning, abnormal/expected behavior, missing-log gap,
  wrong/excessive log, compose/config drift, security exposure, and
  static/non-dev note found in the three audit workstreams (infra/tooling logs
  + compose config; all application service logs; source-code log-coverage
  audit A1–A13/B1–B13/C1–C12/D1–D8).
- Provide a sequenced remediation roadmap that can be executed by the primary
  integrator without weakening security, losing user WIP, or bypassing the
  repository's validation rules.

**Out of scope:** production runtime verification (prod services and relay were
not running), device/mobile/native checks, and code/config changes in this
audit. Production-path findings are static/compose/source-confirmed and marked
as such.

## Snapshot state

| Check | Snapshot state |
| --- | --- |
| Compose project / working dir | `nextjs-nestjs` / `infra/docker/compose`; **20 dev services** (`docker compose --env-file ../../../.env -f docker-compose.dev.yml config --services`). |
| Containers at capture (~23:30) | 20 containers total: 18 Up + `nextjs-nestjs-build-svc-node-agent-1` Exited(0) expected + `nextjs-nestjs-dependency-builder-dev` running/unhealthy (`health=starting`, restarts=3; probes exit 1, empty output). |
| Final state check (00:15:37 UTC) | `nextjs-nestjs-dependency-builder-dev` **Restarting (1), unhealthy, restart count 50** (documented final check; loop continues after audit); `nextjs-nestjs-build-svc-node-agent-1` **Exited (0) expected**; **18 other containers Up**. |
| Expected one-shot exit | `nextjs-nestjs-build-svc-node-agent-1` Exited(0) is expected (`build-svc` image producer, `restart: 'no'`; node-agent waits on `service_completed_successfully`) — no issue. |
| Missing healthchecks | **5 running services** have `Healthcheck=NONE`: `dashboard-dev`, `doc-dev`, `otel-collector`, `traefik`, `edge-connector`. |
| Log rotation | None: all 20 containers use `json-file` with no `max-size`/`max-file` rotation config. |
| Coordinated recreation | One stack-wide stop/recreate **23:13:18–23:13:19 → 23:14:42–23:14:44** across Postgres, Redis, Drizzle, OTel, Tempo, Traefik; not a crash loop. |
| Running without declared containers | None; relay and prod services not running (expected). Every container has a matching log capture; one orphan `dependency-builder-refresh.log` extends the builder capture. |
| Read-only status | Audit read-only: **no code/config/test files changed**, no builds/tests run. This docs set is the audit output. |

### Severity summary

| Severity | Count | Meaning |
| --- | ---: | --- |
| **P0** | **12** | Critical: active crash loop/blocked stack gate, contract build failure, broken authz causing 500s, missing DB relation/error storm, broken core network/DB/secret wiring. |
| **P1** | **30** | High: broken/invalid background auth and system-actor trust, disabled/blind metrics, health/memory/pool instability, proxy/startup failures, broad authz/logging gaps, ingress/security correctness. |
| **P2** | **61** | Medium: missing access/lifecycle/scheduler logs, misleading/noisy logs, compose/config hygiene, exposure/trust hardening, setup UX noise. |
| **P3** | **18** | Low: cosmetic/comment drift, unused volumes, benign/expected observations, static/non-dev notes, low-risk warnings. |
| **Total** | **121** | All mapped in `ROADMAP.md`; no-code/expected/static notes listed separately there. |

Category counts in `FINDINGS.md`: `config` 23, `missing-log` 23, `warn` 19,
`wrong-log` 16, `excessive-log` 13, `error` 10, `abnormal` 9, `security` 8.

### Top P0 blockers (read first)

1. **Dependency-builder crash loop** — failed contract `build:types` (no
   diagnostics) → gate stamp `/app/dep-output/.initial-build-complete` never
   written → `restart: unless-stopped` → 18 other services held behind the
   healthy gate; warm rebuild reports incomplete volume/136 tasks/0 cached/2m8s
   (`DL-001`, `DL-007`–`DL-012`, `DL-016`).
2. **`control_plane_leases` relation missing** — 112 PG errors + 112 statements
   every ~5s, 56 orchestrator lease warnings with real PG cause masked as “The
   store is unavailable.” (`DL-018`–`DL-020`).
3. **Authorization 500s** — identity throws 16 unhandled `accessDeferred`
   defects (16 HTTP 500s under enforce) across org/member/invitation procedures;
   BFF logs 16 matching unhandled ORPC 500s without route/correlation
   (`DL-027`, `DL-028`).
4. **Auth/config trust** — stale/invalid background API key blinds all five
   platform metric sources (45 warnings/9 ticks) and causes 61 anonymous
   session lookups/401s; system-actor claim mismatch causes 34 orchestrator
   401s, 12 BFF StorageFailure/424s and 5 disabled audit-retention runs;
   `svc-orchestrator` gets empty auth/claim secrets while peers get dev defaults
   (`DL-029`–`DL-033`, `DL-049`).
5. **Network/DNS/DB wiring** — tier apps cannot resolve `otel-collector`/`tempo`;
   `drizzle-gateway` points at `compose-global-db` on a network where that alias
   does not exist while its healthcheck passes (`DL-047`, `DL-048`).

## How logs were collected and reproduced

- **Compose project:** `nextjs-nestjs`; **working dir:** `infra/docker/compose`
  (product root `/Users/mathis/projects/workspace/products/internal/deployer`).
- **Snapshot date/time:** 2026-12-17 ~23:06–23:33 local time (BFF logs
  23:22:07–23:29:25 local; capture written ~23:30). Later
  `dependency-builder-refresh.log` capture ~00:0x; final inspect
  **2026-12-18 00:15:37 UTC** (`status=restarting`, `health=unhealthy`,
  `restart=50`).
- **Capture method:** for **all 20 containers**, the read-only audit ran
  `docker logs <container> > <file>.log 2>&1` and one extension capture for the
  dependency-builder. Logs were saved only in the audit temp directory, which is
  **not in this repository**; every load-bearing line is copied verbatim into
  `FINDINGS.md` with its artifact name/line and source fix target. See the
  capture table below for artifact names and line counts.
- **Commands (reproduction / equivalent):**

```bash
cd products/internal/deployer/infra/docker/compose

# Declared services (20)
docker compose --env-file ../../../.env -f docker-compose.dev.yml config --services

# Container state snapshot
docker ps -a --filter label=com.docker.compose.project=nextjs-nestjs \
  --format '{{.Names}}\t{{.Status}}'

# Capture all 20 containers (read-only)
docker logs <container> > <artifact>.log 2>&1

# Builder state/health/restart count (read-only)
docker inspect nextjs-nestjs-dependency-builder-dev \
  --format 'status={{.State.Status}} restarting={{.State.Restarting}} restarts={{.RestartCount}} health={{.State.Health.Status}}'
```

- **Snapshot counts and source capture:** 16,555 total captured lines across 21
  artifacts (20 containers + builder refresh). `dependency-builder-refresh.log`
  is the extended capture; `nextjs-nestjs-dependency-builder-dev.log` (2,713
  lines) is its prefix.

| Compose service / container | Capture artifact | Lines |
| --- | --- | ---: |
| `bff` (`nextjs-nestjs-bff-dev`) | `nextjs-nestjs-bff-dev.log` | 5,897 |
| `dashboard-dev` (`nextjs-nestjs-dashboard-dev`) | `nextjs-nestjs-dashboard-dev.log` | 995 |
| `dependency-builder` (`nextjs-nestjs-dependency-builder-dev`) | `nextjs-nestjs-dependency-builder-dev.log` (+ `dependency-builder-refresh.log`) | 2,713 (+3,735) |
| `doc-dev` (`nextjs-nestjs-doc-dev`) | `nextjs-nestjs-doc-dev.log` | 14 |
| `drizzle-gateway` (`nextjs-nestjs-drizzle-gateway`) | `nextjs-nestjs-drizzle-gateway.log` | 3 |
| `edge-connector` (`deployer-edge-connector`) | `deployer-edge-connector.log` | 2 |
| `global-db` (`nextjs-nestjs-global-db`) | `nextjs-nestjs-global-db.log` | 308 |
| `node-agent` (`deployer-node-agent`) | `deployer-node-agent.log` | 49 |
| `otel-collector` (`nextjs-nestjs-otel-collector-dev`) | `nextjs-nestjs-otel-collector-dev.log` | 24 |
| `redis` (`nextjs-nestjs-services-redis`) | `nextjs-nestjs-services-redis.log` | 35 |
| `setup-dev` (`nextjs-nestjs-setup-dev`) | `nextjs-nestjs-setup-dev.log` | 210 |
| `svc-fleet` (`nextjs-nestjs-svc-fleet-dev`) | `nextjs-nestjs-svc-fleet-dev.log` | 474 |
| `svc-health` (`nextjs-nestjs-svc-health-dev`) | `nextjs-nestjs-svc-health-dev.log` | 68 |
| `svc-identity` (`nextjs-nestjs-svc-identity-dev`) | `nextjs-nestjs-svc-identity-dev.log` | 544 |
| `svc-orchestrator` (`nextjs-nestjs-svc-orchestrator-dev`) | `nextjs-nestjs-svc-orchestrator-dev.log` | 322 |
| `svc-project` (`nextjs-nestjs-svc-project-dev`) | `nextjs-nestjs-svc-project-dev.log` | 318 |
| `svc-runtime` (`nextjs-nestjs-svc-runtime-dev`) | `nextjs-nestjs-svc-runtime-dev.log` | 620 |
| `tempo` (`nextjs-nestjs-tempo-dev`) | `nextjs-nestjs-tempo-dev.log` | 153 |
| `traefik` (`nextjs-nestjs-traefik`) | `nextjs-nestjs-traefik.log` | 70 |
| `build-svc-node-agent` (`nextjs-nestjs-build-svc-node-agent-1`) | `nextjs-nestjs-build-svc-node-agent-1.log` | 1 |

- The audit also used read-only `docker inspect`, `docker network inspect`,
  `docker volume ls`, compose config, YAML parsing, and
  `bash scripts/__tests__/compose-start-order.test.sh` (audit recorded 93
  passed). No source/publication/network-query tests were run by the audit.

## Caveats and limitations

- **Point-in-time snapshot:** logs represent ~23:06–23:33 local on 2026-12-17;
  container state was checked later (00:15:37 UTC). The builder crash loop
  continued and restart count increases while looping (50 at the documented
  final check); exact counts can change per sample. Counts in findings are for
  captured artifacts and note any variance (e.g., dev prefix vs refresh).
- **Missing timestamps / request IDs:** dashboard, setup, doc, and builder logs
  lack per-line timestamps; BFF/tier access logs and request IDs are not
  emitted (DL-109, DL-119). Cross-service correlations (e.g., identity 16
  defects ↔ BFF 16 unhandled 500s; background key waves across services) are
  inferred from matching counts/times where timestamps align; flagged as
  inferred.
- **Temp logs not in repo:** the raw temp capture directory is not committed to
  the repository. Representative verbatim excerpts and source `file:line`
  references are copied into `FINDINGS.md`; do not rely on temp paths as sole
  evidence. Some source line references shifted with uncommitted WIP at audit
  time; paths and ranges are recorded as observed in the audit snapshot/current
  tree.
- **Truncation:** the builder capture ends mid-build (prefix and refresh capture
  terminate while a build is in progress); the second/third startup behavior is
  inferred from the captured phase lines and restart policy. See DL-006/DL-016.
- **Uncommitted WIP:** contract packages and other repository files had
  uncommitted/untracked changes during the audit; findings distinguish
  actionable defects from dirty-baseline attribution (DL-017). Do not discard
  user WIP while remediating.
- **Production/static items not runtime-verified:** relay and prod services were
  not running; prod Traefik access-log header exposure and static relay/MCP/CLI
  catches are static/source/config-confirmed and marked `static/non-dev` or
  security items, not observed in dev runtime logs. OTel/Tempo bind warnings are
  observed in dev logs; host exposure beyond dev is not tested.
- **No code/config edits or build gates in this docs change:** this audit
  package is documentation only. The validation performed here was a docs
  self-check (file presence, links, finding ID/matrix coverage, corpus coverage
  greps); workspace validation commands in `ROADMAP.md` are for implementers,
  to be run one at a time per `AGENTS.md`, with the repo-wide `bun check`
  reserved for the primary integrator.
