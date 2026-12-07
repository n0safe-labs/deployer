# Live acceptance — dev compose, 2026-12-06

> **Status:** the dev stack is up from freshly rebuilt images, setup completed,
> auth works, and the core runtime surfaces have been exercised live. The defects
> found on the way are fixed and committed; infrastructure prerequisites that
> cannot be satisfied on this host are listed under “Gaps”.

## Environment

- Branch `rewrite-v3`, checkpoint `4ca94aba1`, then the refactor/scan fixes; the
  final image build used `0db83b9d1`.
- `docker compose -p compose --profile all -f infra/docker/compose/docker-compose.dev.yml`
  with `DEFAULT_ADMIN_EMAIL=admin@admin.com`, Colima Docker 29.5.2.
- **All eight app images were rebuilt from the committed tree** (`bff`,
  `svc-fleet`, `svc-runtime`, `svc-identity`, `svc-project`, `svc-health`,
  `svc-orchestrator`, `dashboard-dev`) and the stack was recreated with
  `up -d --force-recreate`. The acceptance below ran without any hot patch.

## Setup and handover

1. The orchestrator started in `collecting`; tier apps waited on
   `/orchestrator/gate` (the documented `not-yet` loop, no polling).
2. `POST /setup/trigger` with a local strategy, the admin email and
   `managedWeb: "api-only"` was accepted (`201`, `delivered: false`).
3. The one-shot install job seeded the administrator and applied migrations;
   `node_config.setup_state` became `setup_done`.
4. The ingress was retargeted: `api → http://bff:3007`; all tier containers
   reached `healthy`; `GET /health/platform/ready` returned 200 with
   `state: "healthy"`.

## Authentication and transport

- `POST /api/auth/sign-in/email` returned 200 and a session cookie; the seeded
  user is `superAdmin`. `GET /api/auth/get-session` returned the same user.
- `api.deployer.localhost` (API), `web.deployer.localhost` (dashboard) and
  `setup.deployer.localhost` all answered through Traefik. The dashboard also
  answers `200 text/html` internally.
- SSE is used for live streams; the endpoint sweep included no polling path.

## Surface sweep (authenticated)

| Surface | Result |
|---|---|
| `/projects`, `/access/users`, `/templates`, `/audit` | 200 |
| `/fleet/overview`, `/fleet/images`, `/fleet/activity` | 200 |
| `/fleet/provision`, `/fleet/provision/options` | 200 (empty accounts; no cloud credentials in this env) |
| `/platform/metrics/summary`, `/metering`, `/usage` | 200; metering now reports live samples |
| `/backups` | 200 |
| `/on-call` | 200 |
| `/email` | 200 (`configured: false`, SMTP unset) |
| `/settings/registries` | 200 |
| `/log-drains` | 200 |

### Deployment, end to end

From the rebuilt `svc-project` and `svc-runtime` images:

1. `POST /projects` created `acceptance` (the project also creates its tree group
   and default environments).
2. `POST /services` created `web` from `nginx:1.27-alpine`, port 80, health path
   `/`, application kind.
3. `POST /releases` with the service id queued a release; the runtime pulled the
   image, started `deployer-109a52b2-8fa-67abe222`, and the release reached
   `success` with a healthy container.
4. The assigned URL
   `http://d-67abe222-7110-4c1f-ad55-b54d524df191.deployer.localhost` served the
   nginx welcome page (`200`) through Traefik.
5. A first attempt with `traefik/whoami:v1.10` exposed a real limitation: the
   generated Docker healthcheck is `CMD-SHELL` with `wget`, and a distroless
   image has no shell. The release was cancelled cleanly. A distroless workload
   needs the external HTTP gate (or a probe binary in the image); the current
   runner documents the in-container-probe limitation.
6. `PATCH /services/{id}` changed the image to `nginx:1.26-alpine`; the next
   release reached `success` and the new container was healthy.
7. `POST /releases/run/{release}/rollback` with the first release as the target
   started a new release. It reached `success`, restored `nginx:1.27-alpine`,
   and the new release URL served 200.

### Backups, end to end

Against the live platform database:

1. `POST /backups` created a 498,747-byte custom-format dump.
2. `GET /backups` listed it as the newest completed backup.
3. `GET /backups/{id}/download` returned the archive (base64, 664,996 chars).
4. `POST /backups/{id}/drill` restored it into a scratch database and passed
   (162 tables, ~41 s). The drill is non-destructive.
5. `DELETE /backups/{id}` removed it; the list returned to empty.

### Log drains

`POST /log-drains` created a disabled webhook drain, the list returned it, and
`DELETE` removed it. A target on `127.0.0.1` was refused with the SSRF guard
(`non-public address`) as intended.

### Rebuilt-image pass (no hot patches)

After the full rebuild and `up -d --force-recreate`:

- all tier containers and the BFF reached `healthy`; `/health/platform/ready`
  reported `state: "healthy"` (node-agent remains the optional DNS gap);
- `/setup/state` reported `phase: "ready"` on the configured restart;
- a new `web` release reached `success`; its container was healthy and the
  ingress URL served `200`;
- `GET /releases/{id}/logs/stream` returned `200 text/event-stream` with replay
  events;
- `GET /fleet/images/scan?forceScan=true` returned `200 text/event-stream` with
  three scanner result events and a terminal `complete`;
- `POST /backups` created a 3,641,485-byte completed dump and `DELETE` removed
  it;
- `/metering` returned non-null live figures (CPU hours, memory GiB-hours,
  egress), confirming the collector + rollup schema fix;
- `/audit/retention` returned 200 (disabled by default). With a temporary
  `PLATFORM_AUDIT_RETENTION_DAYS=7` override it reported `enabled/usable` with a
  cutoff; `/audit/prune` dry-run returned 200 with zero eligible rows, a real
  prune without `confirm` was refused with 400, and a confirmed prune returned
  200 with zero deleted rows and no checkpoint. The deletion/checkpoint-chain
  paths are covered by the 43 platform-audit unit tests.

## Defects found and fixed

1. **Orchestrator readiness never bound** (`a66f3d425`). It passed
   `dependencies: []`, which skips the preflight lookup although the app imports
   `PreflightModule` with `DEPENDENCIES.none`; `/health/ready` stayed 503 and the
   platform roll-up (and the setup handover) stayed degraded.
2. **On-call and email procedures declared no access requirement**
   (`8c157eca9`). Both authenticated and role-gated, but the authz gate in
   enforce mode answered 500. They now declare `settings:read` / `settings:manage`.
3. **Metering columns were queried in camelCase** (`d387e9c62`). The migration
   creates `memory_byte_seconds`, `network_rx_bytes`, … but the Drizzle tables
   left those columns unnamed, so Drizzle used the property names. Every sample
   read/rollup failed at runtime.
4. **Platform backups exceeded the service-client deadline** (`aee38986c`). A
   live `pg_dump` took 20 s; the shared 15 s deadline cancelled it mid-dump and
   surfaced a pg `result.response.status` TypeError. The backups screen now uses
   a dedicated 120 s registry.
5. **A configured restart left the setup phase on its boot default**
   (`6b5f9499e`). `/setup/state` reported `awaiting / setup has not started`
   although the platform was serving. The restart path now records the terminal
   `ready` phase.
6. **Image scans could not stream, and Docker's export is incomplete on Colima.**
   The BFF's service client did not install the Observable link plugin, so the
   scan mapper threw; it now does. Colima's containerd store also makes
   `docker save` omit config/layer blobs, so trivy now retries registry
   references with `--image-src remote` (`f3d0ec528`). Live: the scan streams
   `200 text/event-stream` with 238 trivy findings, and a high-threshold policy
   blocked the nginx release with 112 high+ findings while the old container
   stayed healthy.

## Measured gaps

- **`svc-node-agent` does not resolve in the dev compose network.** The platform
  roll-up lists the optional `node-agent` as unhealthy (`getaddrinfo ENOTFOUND
  svc-node-agent`) while treating it as non-fatal. The compose service is named
  `node-agent` / `deployer-node-agent`; an alias or the expected URL is needed in
  that profile.
- **Grype and dive still report scanner errors under Colima.** Trivy succeeds
  through the remote source and the gate uses its findings; the other two
  scanners cannot read the incomplete local export. The scan summary names all
  three, so a `failOnScannerError: true` policy still blocks. Fixing their local
  image source needs the same containerd-aware export work.

## Infrastructure prerequisites (not satisfiable on this host)

1. **Auto-update** needs an HTTPS registry reachable from both the runtime
   container and the Docker daemon. A local `registry:2` was built, pushed and
   deployed from (`localhost:5000/deployer-auto:1`), but the digest resolver is
   HTTPS-only and `localhost:5000` inside the runtime is not the host registry;
   macOS also binds port 5000 to AirPlay. Use a real registry hostname (or add a
   trusted TLS local registry) before repeating the check.
2. **Autoscaling** is implemented and unit-tested for an active Swarm only. The
   dev compose profile deliberately never calls `docker swarm init` (it is
   irreversible on the operator's engine), so no live scale-up was attempted.
   A disposable swarm/daemon is required.
3. **Kubernetes and Nomad runners** are implemented and tested; live use needs a
   cluster plus `KUBERNETES_API_URL`/`KUBERNETES_TOKEN`/CA or `NOMAD_ADDR` in the
   runtime process. Neither cluster is configured here.
4. **Cloud provisioning** is wired and its options/account endpoints answer
   (`/fleet/provision*`), but a real Hetzner/DigitalOcean token is required for a
   provision; the environment has none.
5. **Postgres PITR/HA** remains the multi-week FEAT-016 workstream. This stack
   has encrypted snapshot backups and verified restore drills, but no WAL
   archiving, base-backup timeline, restore-to-time or streaming-replica
   failover. The target design and phased delivery are in
   [`docs/architecture/44-postgres-pitr-ha.md`](../architecture/44-postgres-pitr-ha.md).

