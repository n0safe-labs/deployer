# Upgrading the platform

`bun run upgrade` → `scripts/upgrade.sh` replaces the Compose-owned
orchestrator/setup pair first, then the tier images from the verified manifest
(or from the tags in `.env` when no manifest is configured), one service at a
time, and rolls back a failed replacement.

## What it guarantees

1. **A verified snapshot exists before any image changes.** The script runs
   `scripts/backup.sh --label pre-upgrade`; that script restore-verifies what it
   wrote, and a failed snapshot aborts the upgrade. There is no `--skip-backup`.
2. **Compose-owned services are replaced under the same gate.** `svc-orchestrator`
   is recreated with `docker compose up --no-build --no-deps --wait`, health
   gated. `setup-prod` follows. Setup has no `image:` key in the tracked Compose
   file, so `DEPLOYER_SETUP_IMAGE` is pulled and retagged to
   `<project>-setup-prod:latest` before `up`; no tracked Compose file is edited.
3. **Health-gated, ordered tier replacement.** The tier is updated after the
   orchestrator/setup pair, in dependency order: `svc-health` → `svc-identity` →
   `svc-project` → `svc-fleet` → `svc-runtime` → `svc-agent` → `svc-bff` → managed web. Each
   step is `docker service update --image <tag> --wait`, so a task that never
   reaches `running` fails the step.
4. **Automatic cross-service rollback.** On a failed tier step, every tier
   service already replaced (including the failed one) is rolled back
   newest-first with `docker service update --rollback --wait`. A failed
   orchestrator/setup replacement is rolled back to the previous image id before
   the tier is touched. A tier failure after the Compose pair was replaced does
   not roll the pair back; the verified snapshot is the recovery point.

## Run it

```bash
# preview the plan; no snapshot, no change
bun run upgrade --dry-run

# upgrade (prompts; --yes for non-interactive)
bun run upgrade --yes
```

The target references come from a verified manifest when
`DEPLOYER_RELEASE_MANIFEST_URL` is set; otherwise they are read from `.env`:

```
DEPLOYER_SVC_ORCHESTRATOR_IMAGE
DEPLOYER_SETUP_IMAGE
DEPLOYER_BFF_IMAGE
DEPLOYER_SVC_HEALTH_IMAGE
DEPLOYER_SVC_IDENTITY_IMAGE
DEPLOYER_SVC_PROJECT_IMAGE
DEPLOYER_SVC_FLEET_IMAGE
DEPLOYER_SVC_RUNTIME_IMAGE
DEPLOYER_SVC_AGENT_IMAGE
DEPLOYER_WEB_IMAGE        # optional; skipped when the node has no managed web
```

The preview and the plan print the resolved release version/source and every
image, so a dry run shows whether a manifest or `.env` supplied the refs. An
unset tier tag is an error. An unset orchestrator/setup tag is reported and
skipped, so an install created before those variables existed can still upgrade
the tier; set both to upgrade the Compose-owned pair. Pull a release
(`scripts/install.sh` with every tag set) or build it first.

## Manifest mode

`scripts/upgrade.sh` calls `scripts/resolve-release.ts` before taking a
snapshot. Pass the same release variables the installer used:

```bash
DEPLOYER_RELEASE_MANIFEST_URL=https://releases.example/deployer/stable.json \
DEPLOYER_RELEASE_CHANNEL=stable \
DEPLOYER_RELEASE_PUBLIC_KEY_FILE=/etc/deployer/release.pub \
  bun run upgrade --dry-run

DEPLOYER_RELEASE_MANIFEST_URL=https://releases.example/deployer/stable.json \
DEPLOYER_RELEASE_PUBLIC_KEY_FILE=/etc/deployer/release.pub \
  bun run upgrade --yes
```

| Variable                           | Purpose                                                    |
| ---------------------------------- | ---------------------------------------------------------- |
| `DEPLOYER_ENV`                     | `production` (default) or `local`.                         |
| `DEPLOYER_IMAGE_SOURCE`            | `registry` or `local-build`; derived when unset.           |
| `DEPLOYER_RELEASE_MANIFEST_URL`    | Manifest or channel-index path/URL; enables manifest mode. |
| `DEPLOYER_RELEASE_PUBLIC_KEY`      | Ed25519 public key (PEM or base64).                        |
| `DEPLOYER_RELEASE_PUBLIC_KEY_FILE` | Public-key file.                                           |
| `DEPLOYER_RELEASE_VERSION`         | Exact release to select/assert.                            |
| `DEPLOYER_RELEASE_CHANNEL`         | Assert the channel the document declares.                  |
| `DEPLOYER_ALLOW_LOCAL_BUILD`       | `1` permits `local-build` in production.                   |
| `DEPLOYER_ALLOW_TAG_DEPLOY`        | `1` permits tag-only overrides (debug only).               |

Resolution happens **before** the verified snapshot and before any image is
pulled or replaced. A missing manifest/key, a bad signature or an unpinned
registry image aborts with nothing changed. The backup gate, setup retag,
orchestrator-first replacement, health checks and rollback remain exactly the
same. For a `local-build` manifest the script uses the locally built images
instead of pulling from a registry.

With no `DEPLOYER_RELEASE_MANIFEST_URL`, the `.env` behavior above is unchanged
for existing installs. `scripts/resolve-release.ts --check` prints the same
resolution without touching Docker, and `--json` is available for automation.

## When it fails

The script exits non-zero after rolling back the services it touched and prints
the snapshot directory. The database is unchanged unless the new BFF applied a
migration on boot; if it did and the schema is now wrong for the rolled-back
images, restore the snapshot:

```bash
scripts/restore.sh backups/<timestamp>-pre-upgrade
```

Then re-run the upgrade once the failing image is fixed.

## Upgrade with the CLI

`deployer upgrade` is the manifest-aware path. It resolves the signed release
(or the local production build), verifies the signature/digests, runs the same
verified backup, asks the orchestrator to persist the plan, replaces the
orchestrator image, lets the new orchestrator converge and health-gate the
Swarm tier, and stamps `node_config.upgradedAtVersion`. On failure it restores
the previous images and asks the old orchestrator to reconverge its tier.

```bash
# resolve and print the path; no snapshot, no change
deployer upgrade --check

# apply
deployer upgrade --yes
```

The resolved image environment is written to `<state-dir>/release.json` (0600)
so a later `deployer start` recreates the stack with the same release. A
Compose-owned dev stack refuses `deployer upgrade` (exit 1): it is not the
release stack.

## Release manifest wiring

Both paths now use the same `@deployer/release` resolver:

- `deployer upgrade` (the CLI) remains the manifest-aware path described above
  and writes the resolved environment to `<state-dir>/release.json`;
- `scripts/upgrade.sh` and `scripts/install.sh` call
  `scripts/resolve-release.ts` when `DEPLOYER_RELEASE_MANIFEST_URL` is set;
- `scripts/publish-release.ts` publishes the five manifest files and the setup
  UI to `DEPLOYER_RELEASE_BUCKET`/`DEPLOYER_RELEASE_CDN_URL`;
- with no manifest, the shell path falls back to the `.env` image tags for
  existing installs.

A release is always digest-pinned in production; the manifest is fetched and
verified, never copied from `.env` by hand.
