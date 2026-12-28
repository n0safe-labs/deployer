# Runbook — install, first run and remote wizard access (OPS-006, SETUP-004)

`scripts/install.sh` is the entry point on a host that has nothing but Docker
(plus Bun when a signed release manifest is used). It validates the host,
generates the deployment's own secrets, pulls (or builds) the images, starts the
stack, and prints how to reach the wizard.

## Prerequisites

- Ubuntu 24.04 (or another Docker-supported Linux), Docker Engine 24+ with the
  `docker compose` v2 plugin.
- 2 GB RAM, 10 GB free disk, kernel WireGuard available.
- The repository checkout (or a release archive) that contains
  `infra/docker/compose/docker-compose.prod.yml`.
- For a signed release: `bun` on the host with the workspace dependencies
  installed (`bun install --frozen-lockfile`), the manifest/channel-index URL
  and the Ed25519 public key. Without a manifest the installer reads the
  `DEPLOYER_*_IMAGE` variables from `.env` exactly as before.
- If a firewall is active: UDP 51820 (mesh) and, only when the `direct` edge
  serves the public lane, TCP 80/443. `scripts/install.sh --firewall-check`
  reports the missing rules and the exact command for each.

## Install

```bash
scripts/install.sh --dry-run     # prints every command, changes nothing
scripts/install.sh --check       # preflight + .env + compose validation only
scripts/install.sh
```

What it does, in order:

1. **Preflight** — Docker/Compose present and reachable, OS, RAM, disk, ports
   80/443/2377/7946/4789, WireGuard, and the exact `ufw` commands for every
   missing rule (mesh UDP 51820, `direct` edge TCP 80/443, swarm). It never
   changes the firewall and never runs `apt-get upgrade`. See
   [firewall.md](firewall.md) for the rule list and what a closed port breaks.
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
5. **Images** — when a manifest is configured, the resolver's signed image map
   replaces the `.env` tags; otherwise the installer reads the `.env` tags
   unchanged. When every image variable is set it pulls them in parallel (by
   tag or `@sha256:` digest) and starts with `--no-build`. Otherwise it builds
   from the checkout, which is the only mode that works without a registry.
   The set includes the orchestrator and setup images; setup has no `image:`
   key in the tracked Compose file, so the installer retags
   `DEPLOYER_SETUP_IMAGE` to `<project>-setup-prod:latest` before `up`.

Re-running the installer is the convergence action: it re-validates, re-pulls
and re-runs `up`. It never runs `down -v` and never deletes a volume. Secrets
are generated once: a second run keeps `.env` byte-identical (a changed
`AUTH_SECRET` makes every sealed value unreadable). `--env-file` points the
installer at another file when you are rehearsing on a disposable project.

## Signed release (manifest mode)

When `DEPLOYER_RELEASE_MANIFEST_URL` is set — in the process environment or in
the deployment env file — `scripts/install.sh` runs
`scripts/resolve-release.ts` before it reads any image variable. The resolver:

1. fetches the manifest (or a channel index and then the selected manifest);
2. verifies the Ed25519 signature with the pinned public key;
3. refuses a registry image that is not pinned by digest;
4. maps all eighteen platform images onto the existing `DEPLOYER_*_IMAGE`,
   `MANAGED_WEB_APP_IMAGE`, `NODE_AGENT_IMAGE` and
   `DEPLOYER_SCANNER_RUNNER_IMAGE` variables.

Only then does the installer pull, retag setup and run Compose. A verified
manifest wins over stale image tags already present in `.env`.

The deploy workflow publishes the manifest at
`<DEPLOYER_RELEASE_CDN_URL>/releases/<version>/release-manifest.json` and the
setup UI at `<DEPLOYER_RELEASE_CDN_URL>/setup-ui/<ui-version>/`. Point
`DEPLOYER_RELEASE_MANIFEST_URL` at that file, or at a channel index you maintain
that references it.

```bash
# Minimum: a direct manifest and its public key.
DEPLOYER_RELEASE_MANIFEST_URL=https://releases.example/deployer/stable.json \
DEPLOYER_RELEASE_PUBLIC_KEY_FILE=/etc/deployer/release.pub \
  scripts/install.sh

# Pin an exact release selected from a channel index.
DEPLOYER_RELEASE_MANIFEST_URL=https://releases.example/deployer/stable.json \
DEPLOYER_RELEASE_CHANNEL=stable \
DEPLOYER_RELEASE_VERSION=1.4.2 \
DEPLOYER_RELEASE_PUBLIC_KEY_FILE=/etc/deployer/release.pub \
  scripts/install.sh
```

| Variable                           | Purpose                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------- |
| `DEPLOYER_ENV`                     | `production` (default) or `local`.                                      |
| `DEPLOYER_IMAGE_SOURCE`            | `registry` or `local-build`; derived from `DEPLOYER_ENV` when unset.    |
| `DEPLOYER_RELEASE_MANIFEST_URL`    | Manifest or channel-index path/URL. Setting it enables manifest mode.   |
| `DEPLOYER_RELEASE_PUBLIC_KEY`      | Ed25519 public key (PEM or base64) for signature verification.          |
| `DEPLOYER_RELEASE_PUBLIC_KEY_FILE` | File containing the public key; the inline variable wins when both set. |
| `DEPLOYER_RELEASE_VERSION`         | Exact release to select/assert.                                         |
| `DEPLOYER_RELEASE_CHANNEL`         | `stable`, `next`, `nightly` or `dev`; asserted against the document.    |
| `DEPLOYER_ALLOW_LOCAL_BUILD`       | `1` permits `local-build` in production (air-gapped install).           |
| `DEPLOYER_ALLOW_TAG_DEPLOY`        | `1` permits tag-only image overrides (debug only).                      |

Inspect the resolution without touching the host:

```bash
scripts/resolve-release.ts --check            # human summary
scripts/resolve-release.ts --json             # full image map/warnings
```

The default output is shell `KEY='VALUE'` lines, which is what the installer
evaluates. `--dry-run` prints the resolved image references it would pull.

**Fallback.** With no `DEPLOYER_RELEASE_MANIFEST_URL`, the installer keeps the
original `.env` behavior: every `DEPLOYER_*_IMAGE` is read from the env file in
the order it always was, and a missing image falls back to a local build. The
fallback exists for existing installs and air-gapped rehearsals; production
registry installs should use a signed manifest.

**Local build.** `local-build` is a deliberate source, never an automatic
fallback from a broken registry manifest:

```bash
DEPLOYER_ENV=local DEPLOYER_IMAGE_SOURCE=local-build scripts/install.sh --build

# Air-gapped production build (explicit opt-in):
DEPLOYER_ENV=production DEPLOYER_IMAGE_SOURCE=local-build \
DEPLOYER_ALLOW_LOCAL_BUILD=1 scripts/install.sh --build
```

A production run fails before pulling or starting anything when the manifest,
verification key, signature or a digest is missing. The error names the missing
variable and the resolver never retries with an unsigned manifest or a local
build.

## Release bootstrap (`curl … | sh`)

There is no public release host yet (OPS-004 is partial), so the archive URL is
supplied explicitly. When a host exists it serves `install.sh` and the
versioned archive together:

```bash
# The archive must be accompanied by <archive>.sha256 (a one-line digest file).
curl -fsSL https://<release host>/bootstrap.sh | \
  sh -s -- --release https://<release host>/deployer-<version>.tar.gz
```

`scripts/bootstrap.sh` downloads the archive, verifies its SHA-256 (refusing to
continue when the file is missing or does not match), extracts it to a temp
directory and execs the archive's own `scripts/install.sh`, forwarding
arguments after `--`:

```bash
scripts/bootstrap.sh --release URL -- --check     # validate, change nothing
scripts/bootstrap.sh --release URL -- --images    # no build, pull the release
```

It refuses `http://` unless `--allow-insecure` is passed, and `--no-exec` stops
after verification (used by the script self-test).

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

Then open the **claim URL** printed by the installer:

```
http://setup.deployer.localhost/?claim=<SETUP_CLAIM_TOKEN>
```

(prefixed install: `http://setup.<prefix>.deployer.localhost/?claim=<token>`).
Binding local port 80 needs root on the workstation; if you cannot, use a
browser/OS that lets you map `setup.deployer.localhost` to `127.0.0.1:8080` and
forward `-L 8080:127.0.0.1:80`.

`scripts/install.sh` prints both forms with the real hostname and the token.

The claim token is the second gate (SETUP-003): the wizard refuses
`/setup/trigger`, the probes, the mesh join and the hint dismissal without it,
and the claim link is retired once a trigger succeeds. Opening the wizard
without `?claim=` leaves it read-only. The token is written to `.env` as
`SETUP_CLAIM_TOKEN` and printed by the installer; recover it from `.env`, the
process environment, or the installer output. The setup boot log masks it as
`?claim=<redacted>` and shows only the source (`generated for this process` or
`supplied via SETUP_CLAIM_TOKEN`) and a short non-reversible sha256 fingerprint.
An empty/missing `SETUP_CLAIM_TOKEN` mints an ephemeral in-memory token that is
never logged, so the claim URL is not redeemable until the token is configured
(the boot log warns about this).

Look up the configured token from the repo root:

```bash
grep '^SETUP_CLAIM_TOKEN=' .env
grep -n 'SETUP_CLAIM_TOKEN' infra/docker/compose/common/setup/docker-compose.config.dev.yml
```

The second command locates the dev-compose default placeholder (shared with the
orchestrator for local parity); it is dev-only and production refuses it. A
non-production boot with a supplied token logs a dev-only warning without the
token value. Never reuse the dev placeholder outside dev.

### Exposure window

The loopback binding ends at handover: the API promotes Traefik to a swarm
service that publishes the entry port on **every** interface. From that moment
`api.<host>` and `web.<host>` answer on the public IP over plain HTTP unless
you added TLS and a firewall rule. Before completing the wizard:

- allow 80/443 only from the addresses that should reach the dashboard, or
- keep the firewall closed and use the SSH tunnel until TLS is configured.

Do not "fix" the wizard by binding the bootstrap ingress to `0.0.0.0`: that
puts an unauthenticated first-admin form on the internet.

## Firewall

The installer reports rules and never changes them. To ask the node a yes/no
question before (or after) installing:

```bash
scripts/install.sh --firewall-check
```

It exits non-zero while a required rule is missing and prints the exact command
for each: UDP 51820 for the mesh, TCP 80/443 for the `direct` edge and the swarm
ports. A `cloudflare-tunnel` edge needs no inbound port. Full list, nftables and
iptables equivalents, and the Docker-bypasses-ufw caveat:
[firewall.md](firewall.md).

## After the wizard

1. `scripts/pin-postgres-placement.sh` — pins the global Postgres to the node
   that owns `deployer_postgres_data` (see `postgres-placement.md`).
2. `scripts/backup.sh` and a first restore drill (see `backup-restore.md`).
3. If the dashboard must be public: configure TLS for the entry port before
   opening 443.

## Known limits

- No release host exists yet: `scripts/bootstrap.sh` performs the
  checksum-verified `curl … | sh` flow, but the operator supplies the archive
  URL (`OPS-004` publishes the images; the host itself is still to be chosen).
- The installer cannot finish the wizard for you. It DOES create the one-time
  claim token (`SETUP_CLAIM_TOKEN`) and print the claim URL; the wizard is
  protected by that token plus the loopback binding and the operator's SSH
  access. A claim link is retired after a successful trigger.
- `--join` is reserved for OPS-007 and exits with a message instead of
  half-working.
- `MANAGED_GLOBAL_DB_PASSWORD` is written for the compose-managed database and
  the wiring tracked by OPS-029; the supervised path's identity still comes
  from the API's own environment.

## Troubleshooting

| Symptom                                 | Cause / action                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `cannot talk to the docker daemon`      | Start Docker; add the user to the `docker` group and re-login.                                                           |
| `port is already allocated` during `up` | Another service holds 80/443/2377; `ss -ltnp` names it.                                                                  |
| Wizard unreachable after the tunnel     | The tunnel forwards to `127.0.0.1:80` on the VPS; check `docker ps` for `deployer-traefik` and the hostname's prefix.    |
| `AUTH_SECRET … placeholder`             | Edit `.env`, set `openssl rand -base64 48`, re-run.                                                                      |
| Install aborted at the backup step      | The platform is running but Postgres was not found; start it or pass `--no-backup` deliberately.                         |
| `No release manifest is configured`     | Set `DEPLOYER_RELEASE_MANIFEST_URL`, or unset it to use the `.env` image variables.                                      |
| `require a verification key`            | Set `DEPLOYER_RELEASE_PUBLIC_KEY` or `DEPLOYER_RELEASE_PUBLIC_KEY_FILE`; production never trusts an unverified manifest. |
| `Manifest signature does not verify`    | The manifest was signed by another key or changed after signing. Fetch the release again; do not disable verification.   |
| `must be pinned by digest`              | The manifest served a mutable tag. Publish a digest-pinned manifest with `scripts/release-manifest.ts`.                  |
