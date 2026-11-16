# Runbook — backup and restore, phase 1 (OPS-013)

There was no backup mechanism for the platform's own state: a rescheduled
Postgres task, a deleted volume or a lost disk meant an unrecoverable install.
Phase 1 adds a local, logical snapshot and a restore path for a **single fresh
node**. It does not need an image registry.

## What a snapshot contains

`scripts/backup.sh` writes `backups/<UTC timestamp>[-label]/`:

| Artifact | Source | Why |
| --- | --- | --- |
| `postgres-<db>.dump` | `pg_dump -Fc` inside `deployer-postgres` | Global DB: users, environments, projects, sealed secrets. A logical dump is the only consistent copy of a live cluster. |
| `<project>_api_local_db_data_prod.tgz` | node volume | `node_config` (swarm decision, database URL, platform secret) and the node SQLite state. |
| `<project>_api_uploads_prod.tgz` | node volume | User uploads. |
| `<project>-redis-data.tgz` | node volume | Redis AOF/snapshot, best-effort while Redis runs. |
| `deployer-traefik-config.tgz` | node volume | Generated routes and `acme.json` (certificates). |
| `deployer-node-agent-data.tgz` | node volume | Mesh identity and roster. |
| `manifest.env` | generated | Database name/user/image/volume and the volume list, read by the restore. |
| `SHA256SUMS` | generated | Integrity; the restore refuses a mismatch. |

The Postgres **data directory** (`deployer_postgres_data`) is deliberately not
tarred: copying a running cluster's files is not a consistent backup. The dump
is the restore unit.

## Create a snapshot

```bash
scripts/backup.sh                          # backups/<timestamp>/
scripts/backup.sh --label pre-upgrade      # backups/<timestamp>-pre-upgrade/
scripts/backup.sh --out /mnt/backups       # write elsewhere
```

The script requires a running Postgres container; without one it exits instead
of writing a snapshot that omits the database. `scripts/install.sh` calls it
automatically before re-converging an existing install.

**RPO** is "time since the last snapshot" — there is no scheduler in phase 1.
Take one before every upgrade and after every change you would not want to
replay. For a stricter RPO, schedule it (see Limits).

## Verify

```bash
scripts/restore.sh backups/<timestamp> --verify-only
```

Checks `SHA256SUMS` and prints the manifest. This is the cheap check to run
after copying a snapshot off the node.

## Restore onto a fresh node (drill or disaster recovery)

1. Stop the platform on the target node (a fresh node has nothing running):

   ```bash
   docker compose -f infra/docker/compose/docker-compose.prod.yml --profile all down
   ```

2. Restore the snapshot. This **replaces** volumes and the database, so it
   requires `--yes`:

   ```bash
   scripts/restore.sh /path/to/snapshot --yes
   ```

   The script refuses if `deployer-postgres`, `setup-prod` or `svc-bff` is
   still running, or if `deployer_postgres_data` already holds a cluster — a
   restore target must be empty.

3. Converge the stack:

   ```bash
   scripts/install.sh
   ```

4. Sign in with the accounts from the snapshot. If the restore is a drill,
   take a fresh snapshot and delete the drill host.

The node's **platform secret** lives in `node_config` (inside the SQLite
artifact). Restoring only the database leaves sealed values unreadable; restore
the node-state volume too.

## Limits (phase 1)

- **Manual only.** No scheduled dumps; a host timer is the interim option.
- **Local only.** No S3/SFTP destination, no retention by age/count/size, no
  archive encryption (OPS-015).
- **No restore verification job.** A drill is manual; the attestation that
  proves "the last backup works" is OPS-016.
- **Redis is best-effort** while running. Quiesce writes for the strictest
  result.
- **Single node.** Multi-node restore is not defined; HA is OPS-017.
- **No workspace/project volumes** that belong to deployed workloads (the
  user-DB/volume backup feature).

## RPO / RTO

| Metric | Phase 1 |
| --- | --- |
| RPO | Time since the last manual snapshot (zero if taken immediately before the loss) |
| RTO | Target ≤ 30 minutes on a fresh node with the images cache warm; not yet measured end-to-end (OPS-041 owns the automated drill) |

## Known failure modes

| Symptom | Cause / action |
| --- | --- |
| `no running Postgres container` | The platform is stopped or the database task is failed; start it, then snapshot. |
| `checksum mismatch` | The archive was truncated in transit; copy it again. Do not restore it. |
| `volume … already holds a database` | You are restoring onto a used node. Use a fresh node, or remove the volume deliberately after confirming it is expendable. |
| `pg_restore failed` | The dump is intact (checksums passed); read the SQL error. A dump from a newer server major cannot be loaded by an older image — the manifest records the image. |
