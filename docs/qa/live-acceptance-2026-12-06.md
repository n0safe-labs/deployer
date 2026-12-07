# Live acceptance — dev compose, 2026-12-06

> **Status:** the dev stack is up, setup completed, auth works, and the core
> runtime surfaces have been exercised live. Three real defects were found and
> fixed (see “Defects found”); a few environment/WIP gaps remain.

## Environment

- Branch `rewrite-v3`; the run started at `6850932a5` and the fixes below are on
  top of it.
- `docker compose -p compose --profile all -f infra/docker/compose/docker-compose.dev.yml`
  with `DEFAULT_ADMIN_EMAIL=admin@admin.com`, Colima Docker 29.5.2.
- The dependency-builder was rebuilt from the current tree. The per-app dev
  images predate the newest modules, so `bff`, `svc-runtime` and `svc-project`
  were hot-patched from the current source (dev-only; no image was committed). A
  full image rebuild is still the clean path.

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
| `/platform/metrics/summary`, `/metering`, `/usage` | 200 (no samples yet) |
| `/backups` | 200 |
| `/on-call` | 200 after the access fix |
| `/email` | 200 after the access fix (`configured: false`, SMTP unset) |
| `/settings/registries` | 200 |
| `/log-drains` | 200 after the runtime hot-patch |

### Deployment, end to end

With `svc-project` and `svc-runtime` hot-patched from the current source:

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

## Remaining

1. Rebuild all app images from the current tree once the long export path is
   reliable, then repeat the sweep without hot patches.
2. Exercise auto-update, autoscaling, K8s/Nomad runners and cloud provisioning
   with real credentials. (The basic deployment path and the scan gate are
   covered above.)
3. The quality ratchet now passes with its two documented baseline tasks; keep
   it green as the dashboard rewrite lands.
