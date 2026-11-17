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
| `manifest.env` | generated | Database name/user/image/volume, the volume list, and the `SECRETS_VOLUME`/`MESH_ROSTER_VOLUME` names, read by the restore. No secret value is written here. |
| `SHA256SUMS` | generated | Integrity; the backup verifies it before reporting success, and the restore refuses a mismatch. |

The snapshot is written with `umask 077` and directory mode `700`: it contains
the platform secret and every sealed value, so it is owner-only by construction.

**Required artifacts.** The secrets store (`node_config` in
`<project>_api_local_db_data_prod`) is required. A snapshot without it restores
a platform whose sealed values cannot be opened, so `backup.sh` refuses to
write one unless `--allow-partial` says the omission is deliberate. The mesh
identity/roster (`deployer-node-agent-data`) is captured whenever the volume
exists; a single-node install without a roster logs a warning rather than
pretending one was taken. `manifest.env` records both volume names. `backup.sh`
also runs `restore.sh --verify-only` before printing the path, so a corrupt
snapshot makes the backup command fail.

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

## Schedule it (systemd timer)

`scripts/backup-schedule.sh` puts `backup.sh` on a host timer, so the RPO stops
depending on the operator remembering:

```bash
scripts/backup-schedule.sh print                  # review the units
sudo scripts/backup-schedule.sh install           # daily at 03:30
sudo scripts/backup-schedule.sh install --keep 7  # also prune local snapshots
scripts/backup-schedule.sh status
scripts/backup-schedule.sh run                    # a scheduled run right now
sudo scripts/backup-schedule.sh remove
```

The units live in `/etc/systemd/system/deployer-backup.{service,timer}`, run as
root (the snapshot needs the host's Docker socket and volumes), and
`Persistent=true` means a missed run happens after the next boot rather than
being skipped. `--keep N` prunes **local** snapshot directories only; it is not
an off-node retention policy.

## Destination (design slice, OPS-015)

`--out` is a local directory. The supported way to get snapshots off the node
today is to mount an off-node filesystem (NFS/SMB/attached volume) and point
`--out` at it:

```bash
sudo scripts/backup-schedule.sh install --out /mnt/backups
```

The interface that OPS-015 will implement is deliberately small: a destination
receives a finished, checksum-verified snapshot directory and returns success
only after the bytes are durable elsewhere. That keeps encryption, retention
and the S3/SFTP client out of `backup.sh` and out of the scheduler:

| Piece | Today | OPS-015 |
| --- | --- | --- |
| Local snapshot | `backup.sh` | unchanged |
| Destination | mounted filesystem via `--out` | pluggable `local`/`S3`/`SFTP`, upload after checksums |
| Encryption | filesystem/NFS ACLs | age/OpenPGP encryption before upload |
| Retention | `--keep N` local dirs | count/days/size per destination, recorded executions |
| Verification | `restore.sh --verify-only` manually | scheduled drill + attestation (OPS-016) |

Until then, the honest statement is: the snapshot is only as safe as the
filesystem `--out` points at, and RPO is the timer interval.

## Verify

```bash
scripts/restore.sh backups/<timestamp> --verify-only
```

Checks `SHA256SUMS` and prints the manifest. This is the cheap check to run
after copying a snapshot off the node.

## Restore onto a fresh node (drill or disaster recovery)

One command for a stopped-or-running node:

```bash
scripts/restore.sh /path/to/snapshot --yes --stop
```

`--stop` runs the prod compose `down` first (the same command listed below),
then replaces the volumes and the database. Without `--stop`, the script
refuses while `deployer-postgres`, `setup-prod` or `svc-bff` is running.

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

- **Scheduler is host-level.** `backup-schedule.sh` installs a systemd timer; it
  is not a platform-managed schedule visible in the API/UI.
- **Off-node needs a mounted filesystem.** No S3/SFTP client, no archive
  encryption, no destination-level retention (OPS-015).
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
| RPO | The timer interval (default: daily at 03:30). Without the timer, time since the last manual snapshot |
| RTO | Target ≤ 30 minutes on a fresh node with the images cache warm; not yet measured end-to-end (OPS-041 owns the automated drill) |

## Known failure modes

| Symptom | Cause / action |
| --- | --- |
| `no running Postgres container` | The platform is stopped or the database task is failed; start it, then snapshot. |
| `checksum mismatch` | The archive was truncated in transit; copy it again. Do not restore it. |
| `volume … already holds a database` | You are restoring onto a used node. Use a fresh node, or remove the volume deliberately after confirming it is expendable. |
| `pg_restore failed` | The dump is intact (checksums passed); read the SQL error. A dump from a newer server major cannot be loaded by an older image — the manifest records the image. |
