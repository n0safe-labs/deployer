# Runbook — install, first run and remote wizard access (OPS-006, SETUP-004)

`scripts/install.sh` is the entry point on a host that has nothing but Docker.
It validates the host, generates the deployment's own secrets, pulls (or
builds) the images, starts the stack, and prints how to reach the wizard.

## Prerequisites

- Ubuntu 24.04 (or another Docker-supported Linux), Docker Engine 24+ with the
  `docker compose` v2 plugin.
- 2 GB RAM, 10 GB free disk, kernel WireGuard available.
- The repository checkout (or a release archive) that contains
  `infra/docker/compose/docker-compose.prod.yml`. The image tags come from
  `.env`; a release host sets the `DEPLOYER_*_IMAGE` variables from
  `release-manifest.json` instead of building.

## Install

```bash
scripts/install.sh --dry-run     # prints every command, changes nothing
scripts/install.sh
```

What it does, in order:

1. **Preflight** — Docker/Compose present and reachable, OS, RAM, disk, ports
   80/443/2377/7946/4789, WireGuard, and the exact `ufw` rules to add if a
   firewall is active. It never changes the firewall and never runs
   `apt-get upgrade`.
2. **Secrets** — creates `.env` once (mode 0600) with
   `COMPOSE_PROJECT_NAME`, `AUTH_SECRET` (48 random bytes, base64) and
   `MANAGED_GLOBAL_DB_PASSWORD`. A re-run keeps the file: rotating
   `AUTH_SECRET` makes every sealed value unreadable. It refuses a value
   shorter than 32 characters or a known placeholder.
3. **Pre-upgrade snapshot** — when a previous install's node state exists and
   Postgres is running, `scripts/backup.sh` writes a snapshot before `up`.
   `--no-backup` skips it; a failed backup aborts the install rather than
   overwriting state.
4. **Compose validation** — `docker compose config -q` on the prod file. A
   broken compose change fails here, not halfway through a boot.
5. **Images** — all nine `DEPLOYER_*_IMAGE` / `NODE_AGENT_IMAGE` variables set →
   pulls them in parallel (by tag or `@sha256:` digest) and starts with
   `--no-build`. Otherwise builds from the checkout, which is the only mode
   that works without a registry.

Re-running the installer is the convergence action: it re-validates, re-pulls
and re-runs `up`. It never runs `down -v` and never deletes a volume.

## Reach the wizard: the ingress is loopback-only on purpose

The bootstrap Traefik binds **127.0.0.1:80** (`BootstrapIngressService`,
`BIND_ADDRESS`). That is not a bug: the wizard mints the first super-admin and
holds the Docker socket, so it must not be reachable from the network before
an operator proves they are the operator.

The hostname is a `deployer.localhost` name, so the browser must dial loopback.
From your workstation:

```bash
sudo ssh -N -L 80:127.0.0.1:80 <user>@<vps>
```

Then open `http://setup.deployer.localhost/` (prefixed install:
`http://setup.<prefix>.deployer.localhost/`). Binding local port 80 needs root
on the workstation; if you cannot, use a browser/OS that lets you map
`setup.deployer.localhost` to `127.0.0.1:8080` and forward `-L 8080:127.0.0.1:80`.

`scripts/install.sh` prints both forms with the real hostname.

### Exposure window

The loopback binding ends at handover: the API promotes Traefik to a swarm
service that publishes the entry port on **every** interface. From that moment
`api.<host>` and `web.<host>` answer on the public IP over plain HTTP unless
you added TLS and a firewall rule. Before completing the wizard:

- allow 80/443 only from the addresses that should reach the dashboard, or
- keep the firewall closed and use the SSH tunnel until TLS is configured.

Do not "fix" the wizard by binding the bootstrap ingress to `0.0.0.0`: that
puts an unauthenticated first-admin form on the internet.

## After the wizard

1. `scripts/pin-postgres-placement.sh` — pins the global Postgres to the node
   that owns `deployer_postgres_data` (see `postgres-placement.md`).
2. `scripts/backup.sh` and a first restore drill (see `backup-restore.md`).
3. If the dashboard must be public: configure TLS for the entry port before
   opening 443.

## Known limits

- No checksum-verified download bootstrap (`curl … | sh`) yet: there is no
  release host that serves an archive, so the installer runs from a checkout.
- The installer cannot finish the wizard for you, and it does not create the
  claim token (SETUP-003 is still open): the wizard is protected by the
  loopback binding plus the operator's SSH access.
- `--join` is reserved for OPS-007 and exits with a message instead of
  half-working.
- `MANAGED_GLOBAL_DB_PASSWORD` is written for the compose-managed database and
  the wiring tracked by OPS-029; the supervised path's identity still comes
  from the API's own environment.

## Troubleshooting

| Symptom | Cause / action |
| --- | --- |
| `cannot talk to the docker daemon` | Start Docker; add the user to the `docker` group and re-login. |
| `port is already allocated` during `up` | Another service holds 80/443/2377; `ss -ltnp` names it. |
| Wizard unreachable after the tunnel | The tunnel forwards to `127.0.0.1:80` on the VPS; check `docker ps` for `deployer-traefik` and the hostname's prefix. |
| `AUTH_SECRET … placeholder` | Edit `.env`, set `openssl rand -base64 48`, re-run. |
| Install aborted at the backup step | The platform is running but Postgres was not found; start it or pass `--no-backup` deliberately. |
