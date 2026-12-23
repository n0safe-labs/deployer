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
   `svc-project` → `svc-fleet` → `svc-runtime` → `svc-bff` → managed web. Each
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

## Schema compatibility gate

`scripts/upgrade.sh` runs `schema_compatibility_gate()` in both `--dry-run` and
the real upgrade, after `take_verified_backup` and `report_pending_migrations`
and before `pull_compose_images` (pulls and setup retagging) or any image
replacement. A refusal exits 1 and aborts the upgrade with no image pulled.

The gate is only active in manifest mode or when
`DEPLOYER_RELEASE_MANIFEST_FILE` is set. Without a manifest-resolved release
(`DEPLOYER_RESOLVED_RELEASE=1`) or `DEPLOYER_RELEASE_MANIFEST_FILE`, the gate
returns early silently. If `DEPLOYER_RELEASE_MANIFEST_FILE` (read from the
process environment or `.env`), `DEPLOYER_INSTALLED_VERSION`, or
`DEPLOYER_INSTALLED_SCHEMA_GLOBAL` is missing, the gate skips with a warning and
the upgrade continues without enforcement. Enforcement therefore needs all
three required variables set; existing `.env` upgrades are unchanged and are
not checked by this gate while it is skipped.

When active, the gate needs `bun` on `PATH`; if `bun` is missing it dies naming
it before any pull. With all inputs present it runs:

```bash
bun --bun scripts/check-schema-compatibility.ts \
  --current-version "$DEPLOYER_INSTALLED_VERSION" \
  --current-schema "$DEPLOYER_INSTALLED_SCHEMA_GLOBAL" \
  --manifest "$DEPLOYER_RELEASE_MANIFEST_FILE" \
  ${DEPLOYER_CLUSTER_SCHEMA_GLOBAL:+--cluster-schema "$DEPLOYER_CLUSTER_SCHEMA_GLOBAL"}
```

`--cluster-schema` is passed only when `DEPLOYER_CLUSTER_SCHEMA_GLOBAL` is set;
otherwise it is omitted. The manifest is expected to have the shape
`{release:{version,schema:{global,minAppVersion}}}` (`release.version`,
`release.schema.global`, `release.schema.minAppVersion`). Explicit flags
override manifest fields (`--target-version`, `--target-schema`,
`--required-app-version` / `--min-app-version`). An unreadable (or malformed)
manifest is refused as `SCHEMA_STATE_UNKNOWN`.

Refusals are typed JSON on stderr with codes `SCHEMA_BEHIND`,
`SCHEMA_INCOMPATIBLE`, or `SCHEMA_STATE_UNKNOWN`; `SCHEMA_AHEAD` is a fleet
service verdict and is not emitted by this gate. The refusal carries
`manualPath` `docs/feature-wave/I06-integration.md#migration-compatibility` and
exits 1, aborting the upgrade before any image is pulled.

| Variable                           | Purpose                                                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYER_RELEASE_MANIFEST_FILE`   | Release manifest path for the gate; read from the process environment or `.env`. Required to enforce the gate (with the next two), and activates it outside manifest mode. |
| `DEPLOYER_INSTALLED_VERSION`       | Currently installed release version; passed as `--current-version`. Required to enforce the gate.                                                                          |
| `DEPLOYER_INSTALLED_SCHEMA_GLOBAL` | Currently installed global schema migration id; passed as `--current-schema`. Required to enforce the gate.                                                                |
| `DEPLOYER_CLUSTER_SCHEMA_GLOBAL`   | Optional cluster schema consensus; passed as `--cluster-schema` only when set.                                                                                             |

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
