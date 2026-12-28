# Runbook — dev stack hygiene, profiles, logging and operating baseline (R3.2)

This runbook records the compose hygiene and baseline decisions from the
2026-12-18 dev-log audit. It complements
[`logging.md`](./logging.md) (R2.1–R2.4/R3.1 logging implementation) and
[`firewall.md`](./firewall.md) (node-agent peer-door exposure). The historical
audit files under `docs/audit-2026-12-18-dev-logs/` are records, not rewritten.

All compose changes are in `infra/docker/compose/**`; tests are in
`scripts/__tests__/compose-hygiene.test.sh` and the existing compose guards.
No volume, container or database was deleted or recreated by R3.2: an integrator
recreate is required for the new healthcheck/logging labels to take effect.

## Compose logging and rotation (DL-005)

Every compose service (dev, prod and optional relay) carries the shared
`x-logging` anchor:

```yaml
x-logging: &logging
  driver: json-file
  options:
    max-size: "10m"
    max-file: "5"
```

Included compose files each define the anchor locally (YAML anchors are
file-local), and `extends`/merge keys carry the mapping onto every service.
Compose's rendered config is verified by `compose-hygiene.test.sh`; all dev
(29 current services) and prod services render `json-file` with `10m × 5`.

Docker applies logging options only when a container is recreated; existing
containers keep their old LogConfig until the integrator recreates them. Verify
read-only after recreation:

```bash
docker inspect --format '{{.Name}} {{json .HostConfig.LogConfig}}' $(docker ps -aq)
docker inspect --format '{{.Name}} {{json .Config.Healthcheck}}' $(docker ps -aq)
```

## Healthchecks added (DL-004)

Lightweight liveness probes with conservative start periods; all print failure
reason/status/body to stderr (R2.2 failure-output convention is preserved):

| Service | Probe | Start period | Notes |
| --- | --- | --- | --- |
| `dashboard-dev` | `GET 127.0.0.1:${PORT:-3100}/health` (`curl`, max 4s) | 180s | Covers the first declarative-routing + `next build`; `/health` is liveness (200 while Next answers, API state is informational). |
| `doc-dev` | `GET 127.0.0.1:${NEXT_PUBLIC_DOC_PORT:-3020}/` (`curl`, max 8s) | 120s | Covers first Next-dev compile; timeout 10s, 30s interval, 5 retries. |
| `otel-collector` | `wget http://127.0.0.1:13133/` | 30s | `otel-collector.yaml` enables the `health_check` extension on container-loopback `127.0.0.1:13133`. Upstream contrib image is scratch; compose wraps its binary/CA in `alpine:3.22` (busybox shell + wget) while keeping UID 10001/entrypoint. |
| `traefik` | `traefik healthcheck --ping` | 30s | `--ping=true` serves `/ping` on the container-internal `traefik` entrypoint (`:8080`, never host-published). Healthcheck prints connection/status errors to stderr. |
| `edge-connector` | `/bin/sh /connector.sh --healthcheck` | 15s | Spec-aware: absent spec = healthy idle; valid spec requires the cloudflared child pid to be alive; empty/refused specs are unhealthy with the reason. Connector writes `/tmp/edge-connector.state` (`CONNECTOR_STATE_FILE` override for tests). |

`dashboard-dev` runs the production standalone build/start mode documented in
its config and in `README`/R1.5: source sync lands edits, then restart the
container to rebuild (no HMR).

## Profile matrix (DL-051)

Dev files (`docker-compose.dev.yml` + `docker-compose.services.dev.yml`):

| Profile | Selects |
| --- | --- |
| `all` | Every dev service (default; `COMPOSE_PROFILES=all` in local `.env`) |
| `services` | Every dev application + infrastructure (same set as `all`) |
| `dashboard` | Console stack: `dashboard-dev` + `bff` + `setup-dev` + all tier/worker services + infra/ingress/edge |
| `api` | Backend stack without console: `bff` + `setup-dev` + all tier/worker services + infra/ingress/edge |
| `setup` | Onboarding stack: `setup-dev` + `bff` + all tier/worker services + infra/ingress/edge |
| `doc` | Docs dev server (`doc-dev`) + builder + always-on support services (`otel-collector`, `tempo`, `redis`) |

Rules: `bff`, `setup-dev`, `svc-*`, workers, `edge-connector`, `scanner-runner-image`,
`build-svc-node-agent`, `global-db`, `traefik` belong to
`all/services/dashboard/api/setup`; `dashboard-dev` is in
`all/services/dashboard` only; `doc-dev` is in `all/doc/services`; support
services (dependency-builder, redis, otel-collector, tempo) have no profile.
`drizzle-gateway` is in the application profiles (not `doc`) so it never starts
without `global-db`.

Test every profile (config only, no containers):

```bash
docker compose --env-file .env.example -f infra/docker/compose/docker-compose.dev.yml --profile dashboard config -q
docker compose --env-file .env.example -f infra/docker/compose/docker-compose.dev.yml --profile dashboard config --services
```

Note: `.env.example` still describes the old `web` profile name in its comment
(`all | api | web | setup | doc | services`); the actual profile name is
`dashboard`. The compose files are the source of truth.

## Compose hygiene fixes

- **Dormant malformed YAML (DL-050):** fixed the extra indentation on
  `TRAEFIK_CONFIG_VOLUME` in `common/api/docker-compose.config.yml`. The file
  remains dormant/not included; all `.yml`/`.yaml` under `infra/docker/compose`
  are parsed by the Ruby check in `compose-hygiene.test.sh`.
- **Relay compose (DL-052):** `docker-compose.relay.yml` is standalone and not
  included by dev/prod compose. It now has its own project name
  (`<COMPOSE_PROJECT_NAME>-relay`), `restart: unless-stopped`, bounded logging,
  loopback host publish (`127.0.0.1:${RELAY_PORT:-3021}:3021`) while binding
  `RELAY_HOST=0.0.0.0` inside the container with `RELAY_MODE=local`, and the
  real configuration names: `RELAY_UI_URL_TEMPLATE` (contains `{sessionId}`),
  `RELAY_ALLOWED_ORIGINS`, `RELAY_SESSION_MAX_TTL_MS`, `RELAY_TERMINAL_GRACE_MS`.
  The in-memory store is selected because `RELAY_REDIS_URL` is unset. The
  compiled binary `--healthcheck` probes `/healthz`. The actual image recipe is
  `infra/docker/builder/relay/Dockerfile.relay` (architecture notes that mention
  `Dockerfile.relay.prod` are stale and outside compose ownership).
- **BFF CORS origins (DL-054):** dev BFF `TRUSTED_ORIGINS` defaults to only
  `http://web.deployer.localhost`; `dashboard-dev` publishes no host port, so
  `localhost:3100`/`127.0.0.1:3100` origins were removed (still overridable with
  `DASHBOARD_TRUSTED_ORIGINS`).
- **Redis dev/prod volume collision (DL-056):** dev uses
  `<project>-redis-data-dev`; prod keeps the external swarm contract
  `deployer-redis-data` (`REDIS_DATA_VOLUME` in
  `packages/platform-supervisors/src/redis/schemas.ts`). Dev data in the old
  `<project>-redis-data` volume is not migrated automatically; it is dev-only
  session/cache state, so drop/recreate is acceptable, or copy the volume
  manually if that state matters. Never point prod at the dev volume. Prod's
  compose volume is declared for the swarm supervisor/backup contract, not
  mounted by a compose service.
- **Declared-unmounted volumes (DL-057):** removed stale dev
  `dep_builder_turbo_cache_dev`, `web_next_cache_dev`,
  `web_instance_token_dev`; removed stale prod `api_db_data_prod`,
  `bun_cache_prod`, `turbo_cache_prod`, `doc_next_cache_prod`. Remaining
  intentional external contracts are documented in-file: dev
  `deployer_scanner_cache` (passed by `SCANNER_CACHE_VOLUME` to ephemeral
  scanner containers), prod `redis_data_prod`, `api_uploads_prod` (backup
  script contract), and per-app `deployer-node-secrets-*` projection volumes
  mounted by provisioned swarm tasks. No volumes were deleted.
- **Watch path (DL-058):** removed the stale
  `docker-compose.dashboard.dev.yml` reference; dashboard/setup/doc watch
  includes now point at real dev compose files. `compose-hygiene.test.sh`
  checks every concrete watch include exists.
- **Comment/alias drift (DL-060):** duplicate `setup` aliases removed,
  contradictory setup profile comment corrected, prod duplicate `doc` profile
  comment removed, Traefik port comment clarifies loopback auxiliary services,
  global-db comment matches `compose-global-db`/`global-db` env defaults, and
  stale `web-dev`/monolith/web-dir references in `common/api` comments are
  cleaned.

## Traefik version decision (DL-100)

Current compose image default: `traefik:v3.6` (running `3.6.25`). Traefik
notifies that `3.8.3` is available.

**CVE review (2026-12-21):** upstream advisories published 2026-12-17/18 fix
issues affecting `3.6.25` in `3.7.23`/`3.8.3`, notably:

- GHSA-jh7r-pf92-7jp8 — Compress middleware Brotli unbounded memory exhaustion
  (high; applies to 3.0.2–3.7.22 and 3.8.0-rc.1–3.8.2) — relevant if the
  Compress middleware is configured.
- GHSA-7vpc-68c2-vjw4 — unbounded TLS handshake on TCP routers with TLS
  termination (high; applies to 3.0.0–3.7.22/3.8.2) — relevant to TLS routers.
- GHSA-h7j7-gm2j-mq6j — Kubernetes Ingress NGINX provider forged
  X-Original-URL auth bypass (high; provider not used here).
- GHSA-h422-c34x-hh7w (entrypoint TLS option sharing), GHSA-m3gr-xf9r-m4pm
  (file-provider client-CA read failure), GHSA-mr26-95m4-7g93 (WASM plugin
  symlink), GHSA-wggr-xpvg-397w (Kubernetes cross-provider reference) — fixed
  in 3.7.23/3.8.3.

**Decision:** keep the `v3.6` line in compose for R3.2 rather than silently
bumping the ingress, because `3.8.3` changes defaults and emits new warnings
(`aliasHeadersStrategy`, post-quantum TLS) and production's supervisor image
default/schema live outside compose. Compatibility was evaluated in an isolated
container: `3.8.3` accepts the existing accesslog/encoded-character flags,
`--ping=true` plus `traefik healthcheck --ping` works, and JSON access logs
still emit; full ingress regression (encoded-path 400s, dynamic routes, TLS/ACME
and production supervisor schema parity) must be run by the integrator before
pinning. Upgrade path: set `MANAGED_TRAEFIK_IMAGE=traefik:v3.8.3` (or update the
production source default `traefik:v3.6.10` in a source-owned change), review
`aliasHeadersStrategy` (`delete`/`reject`) and TLS curve warnings, run ingress
tests, then recreate. Do not expose a production ingress on 3.6.25 for the long
term without this upgrade or an explicit risk acceptance.

## Expected/benign/no-code baseline (DL-002, DL-003, DL-025, DL-121)

Recorded here so future log triage does not misclassify them as faults:

- **DL-002 coordinated recreation:** the audit snapshot had 20 services; the
  current dev topology legitimately has more (six standalone workers,
  observability, connector and one-shot producers). A coordinated recreation
  produces expected restart-window lines: Postgres
  `FATAL: terminating connection due to administrator command`, Redis
  SIGTERM/shutdown, Traefik graceful stop/restart, Drizzle stop/start.
  Distinguish a single coordinated window from a crash loop.
- **DL-003 one-shot image producers:** `build-svc-node-agent-1` exiting 0 after
  `mesh agent image built: ...` is expected; `scanner-runner-image` and prod
  build/image producers (`build-svc-*`, `doc-prod`) are one-shot `restart: "no"`
  by design. `node-agent`/`svc-runtime` depend on their successful completion.
- **DL-025 graceful Postgres FATAL:** `FATAL: terminating connection due to
  administrator command` during a graceful restart/coordinated recreate is
  benign when the server comes back normally; a FATAL outside the restart
  window is a regression.
- **DL-121 expected/benign observations:** Redis `Ready to accept connections`,
  AOF and SIGTERM shutdown; OTel `Everything is ready...` and graceful
  shutdown; Tempo started/healthy and shutdown queue lines; Traefik graceful
  stop/restart and provider startup ACME lines; setup experimental notice,
  expected 304 polling and SSE; doc experimental notice; expected absences of
  OOM/unhandled rejections/EADDRINUSE/ENOENT/ETIMEDOUT/EAI_AGAIN outside
  coordinated restarts.

## Operational notes to monitor

- **DL-022 client connection reset:** one-off `could not receive data from
  client: Connection reset by peer` was observed with no DB crash. Treat as
  expected transient when correlated with a container restart/watch reload;
  monitor and correlate before opening an incident. If it recurs outside
  restart windows, inspect client pools/graceful shutdown.
- **DL-023 initdb locale warnings:** `sh: locale: not found` and `WARNING: no
  usable system locales were found` are expected in the Alpine/musl Postgres
  image; initdb still completes with UTF8/C. If collation/locale behavior
  matters, configure `POSTGRES_INITDB_ARGS`/locale packages deliberately; do not
  delete data volumes just to silence this warning.
- **DL-026 Redis overcommit:** the Redis warning about
  `vm.overcommit_memory` is a host kernel setting, not an application/container
  bug. Recommended dev/prod host configuration: `vm.overcommit_memory = 1`
  (`sysctl vm.overcommit_memory=1`, persisted in `/etc/sysctl.conf`). If left
  at `0`, monitor BGSAVE failures under low memory; container-level sysctl
  cannot set this.
- **DL-117 static/non-dev gaps:** relay compose is fixed and tested, but the
  relay Redis-session silent catches, tunnel gateway refusal logging, MCP
  `main.ts` generic stderr and CLI correlationId omission remain static/non-dev
  gaps because those surfaces are not part of dev/prod runtime. Address them
  only if relay/MCP/CLI are enabled for a deployment.
- **Node-agent R3.1 boundary:** plaintext peer-door policy and firewall
  guidance live in `docs/runbooks/firewall.md`; no compose caller updates were
  required in R3.2. Keep the dev-only opt-in guarded as documented.

## Read-only verification after integrator recreate

Do not run `docker compose down`, do not delete volumes, and do not restart
containers from this task. After the integrator recreates them:

```bash
docker inspect --format '{{.Name}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' \
  nextjs-nestjs-dashboard-dev nextjs-nestjs-doc-dev nextjs-nestjs-otel-collector-dev \
  nextjs-nestjs-traefik deployer-edge-connector
docker inspect --format '{{.Name}} log={{json .HostConfig.LogConfig}}' nextjs-nestjs-bff-dev
docker volume ls --format '{{.Name}}' | grep -E 'redis-data'
```
