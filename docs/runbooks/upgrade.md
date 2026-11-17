# Upgrading the platform (phase 1)

`bun run upgrade` → `scripts/upgrade.sh` replaces the tier images from the tags
in `.env`, one service at a time, and rolls back when a replacement does not
become healthy. It is phase 1 of `OPS-018`.

## What it guarantees

1. **A verified snapshot exists before any image changes.** The script runs
   `scripts/backup.sh --label pre-upgrade`; that script restore-verifies what it
   wrote, and a failed snapshot aborts the upgrade. There is no `--skip-backup`.
2. **Health-gated, ordered replacement.** The tier is updated in dependency
   order: `svc-health` → `svc-identity` → `svc-project` → `svc-fleet` →
   `svc-runtime` → `svc-bff` → managed web. Each step is
   `docker service update --image <tag> --wait`, so a task that never reaches
   `running` fails the step.
3. **Automatic cross-service rollback.** On a failed step, every service already
   replaced (including the failed one) is rolled back newest-first with
   `docker service update --rollback --wait`. Swarm's own
   `failureAction: rollback` plus `start-first` update order is already on each
   tier service; the script adds the rollback Swarm cannot do — the services it
   updated before the failure.

## Run it

```bash
# preview the plan; no snapshot, no change
bun run upgrade --dry-run

# upgrade (prompts; --yes for non-interactive)
bun run upgrade --yes
```

The target tags are read from `.env`:

```
DEPLOYER_BFF_IMAGE
DEPLOYER_SVC_HEALTH_IMAGE
DEPLOYER_SVC_IDENTITY_IMAGE
DEPLOYER_SVC_PROJECT_IMAGE
DEPLOYER_SVC_FLEET_IMAGE
DEPLOYER_SVC_RUNTIME_IMAGE
DEPLOYER_WEB_IMAGE        # optional; skipped when the node has no managed web
```

An unset tier tag is an error: pull a release (`scripts/install.sh` with every
tag set) or build it first. `DEPLOYER_WEB_IMAGE` is the one optional tag.

## When it fails

The script exits non-zero after rolling the services back and prints the
snapshot directory. The database is unchanged unless the new BFF applied a
migration on boot; if it did and the schema is now wrong for the rolled-back
images, restore the snapshot:

```bash
scripts/restore.sh backups/<timestamp>-pre-upgrade
```

Then re-run the upgrade once the failing image is fixed.

## Phase-1 ceiling

- No release manifest, channel or version pinning (`OPS-019`/`OPS-020`). The
  tags are whatever `.env` says.
- No migration dry-run of its own: the BFF applies migrations on boot as part of
  the rollout, and the verified snapshot is the recovery point (`ARCH-041`/
  `ARCH-042` own the migration discipline).
- `svc-orchestrator` and `setup-prod` are compose-owned, not swarm services;
  replacing them is a `docker compose up` action and is out of scope here.
- The mesh agent is a host container the orchestrator owns; it is last on the
  roadmap ordering but not replaced by this script.
