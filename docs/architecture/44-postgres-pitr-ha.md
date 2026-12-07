# 44 — Postgres PITR and HA data tier

> **Status:** design + phased plan. The platform currently has encrypted,
> verified **snapshot** backups, not point-in-time recovery or a highly available
> data tier. This page is the target design; do not describe PITR/HA as shipped
> until the phases below land.

## 44.1 What exists today

- `platform-db-backup` runs `pg_dump --format=custom` in a one-shot container,
  optionally encrypts the archive, copies it to a primary and a secondary
  S3-compatible destination, and prunes by retention.
- A non-destructive drill restores the archive into a scratch database and
  verifies the table count.
- Managed project databases are one-replica Swarm services with a named data
  volume. They have logical dump backups, not WAL.
- A restore overwrites the live database from a snapshot. The RPO is the time of
  the last successful dump; the RTO is the dump + restore duration.

That is a savepoint, not a timeline: it cannot answer “what did the database look
like at 14:32:05, after the bad migration but before the next dump”.

## 44.2 Goals

| Property | Target |
|---|---|
| RPO (platform DB) | ≤ 60 s of committed transactions |
| RPO (managed project DB) | ≤ 5 min |
| RTO (restore to a point in time) | ≤ 15 min for the platform DB |
| Failover (HA tier) | automatic, ≤ 30 s, no split-brain writes |
| Restore safety | every restore is verified before the live service is cut over |
| Operator control | pause/freeze, choose a target timestamp, dry-run the plan |

The first two numeric targets are policy defaults, configurable per deployment;
they are not claims about the current implementation.

## 44.3 PITR design

### WAL archiving

For a platform-managed Postgres instance:

```text
postgres
  -c wal_level=replica
  -c archive_mode=on
  -c archive_timeout=60
  -c archive_command='test ! -f /wal-archive/%f && cp %p /wal-archive/%f'
```

The WAL archive lives on a **separate volume** from the data directory, mounted
at `/wal-archive`. A deployment that cannot mount a separate volume must not
enable PITR. The archive is the source of truth for the timeline, so it is
encrypted at rest and copied off-host exactly like an archive.

An `archive_command` that returns non-zero must cause Postgres to retry; the
platform therefore never wraps it in `|| true`.

### Base backups

`pg_basebackup -Ft -z -Xstream -D /backups/base-<timeline>-<id>` runs in a
one-shot `postgres:<pinned>` container on the database network. The base backup
is recorded in the same metadata table as the snapshots (kind: `base`), with:

- timeline id, start/stop WAL LSN, start/stop time
- Postgres major version and system identifier
- archive volume + object keys
- checksum and encryption sidecar
- the first/last WAL segment required to recover from it

A base backup without its WAL range is useless and must not be listed as
restorable.

### Restore to a point in time

1. Refuse if the target timestamp is before the oldest base backup or after the
   last archived WAL segment.
2. Create a scratch data volume, unpack the base backup, write
   `recovery.signal`/`postgresql.auto.conf` with
   `restore_command='cp /wal-archive/%f %p'` and
   `recovery_target_time='<iso>'` (or `recovery_target_lsn`), then start a
   one-shot `postgres` container in recovery against the scratch volume.
3. Wait for `pg_isready` and verify the recovered system identifier, timeline
   and a canary query. Do not trust “the process exited 0”.
4. Only then stop the live Swarm service, swap the data volume (or copy the
   recovered files into the live volume), and start the service with a new
   timeline.
5. Record the restore in the audit trail and mark the destination service as
   `recovered` until the next successful release/backup.

The scratch restore is the same safety property the drill already provides; PITR
adds the timeline and the cutover step.

### Retention

- Keep base backups for `PITR_BASE_RETENTION_DAYS` (default 7).
- Keep WAL for at least the oldest retained base backup; a WAL segment may only
  be deleted after every retained base backup that needs it is gone.
- A checkpoint row records the oldest recoverable timestamp and the last pruned
  WAL segment, so the status screen can say “recoverable from X to Y” without
  listing every segment.
- Deleting a base backup is refused while it is the only anchor for a retained
  WAL range.

## 44.4 HA design

PITR protects against logical mistakes; HA protects against a lost node. They are
independent and must not share a timeline by accident.

### Topology

- One **primary**, N **standbys** with streaming replication
  (`primary_conninfo`, `hot_standby=on`).
- Standbys pull WAL from the primary and, when configured, also from the archive
  (cascading/archived recovery) so a standby can catch up after a primary loss.
- The platform's managed database service is a Swarm service with one replica;
  HA would add a per-database replica set managed by a dedicated reconciler,
  not N Swarm tasks of the same service (a Swarm service replica is not a
  Postgres replica).
- A **leader key** in the platform's control plane (or a Postgres advisory lock
  on a small coordination database) identifies the writable primary. Only the
  leader is exposed as the read-write endpoint; standbys are read-only.

### Failover

1. The supervisor observes primary failure (TCP + `pg_isready` + replication
   lag), with a grace period to avoid a network blip.
2. It confirms quorum/lease ownership from the control plane; a standby that
   cannot acquire the lease must not promote.
3. It promotes the most advanced standby (`pg_promote`), waits for the new
   timeline, and updates the service endpoint.
4. The old primary, when it returns, is fenced (stopped or set to
   `default_transaction_read_only`) and re-cloned from the new primary; it never
   rejoins as a writable primary without an explicit operator action.
5. The event, the data-loss window and the new timeline are recorded in the
   audit trail.

Split-brain is prevented by the lease/quorum, not by “the first one to answer
wins”. A single-node deployment cannot provide automatic failover: it reports
`single-node` and keeps snapshot/PITR only.

### Reads

A read-only endpoint per replica set is out of scope for the first phase. The
platform keeps one service endpoint; applications that need read scaling get a
separate endpoint in a later phase.

## 44.5 Data model (new)

- `database_pitr_config`: database/service id, enabled, archive destination,
  base interval, WAL retention, last verified base/WAL, status.
- `database_base_backups`: id, database id, timeline, start/stop LSN/time,
  archive refs, checksum, encryption, status.
- `database_wal_segments`: timeline, segment, start/stop LSN, archive ref,
  status (`archived`, `missing`, `pruned`).
- `database_restore_points`: requested target, chosen base, WAL range, plan,
  verification, cutover result.
- `database_replica_sets`: primary/standby members, lease epoch, endpoint,
  last failover.

Snapshots remain in the existing backup tables; a base backup is a new kind, not
a second table pretending to be a snapshot.

## 44.6 API and console

- `GET /databases/{id}/pitr` — status: recoverable window, base backups, WAL
  gaps, last drill, next archive failure.
- `POST /databases/{id}/pitr/base` — start a base backup.
- `POST /databases/{id}/pitr/restore` — `{ targetTime, dryRun }`; a real restore
  requires an explicit confirmation and platform admin role.
- `GET /databases/{id}/ha` — topology, role, lag, lease.
- `POST /databases/{id}/ha/failover` — operator-initiated failover; never a
  silent action.
- All reads are `settings:read`; mutations are `settings:manage` + platform
  admin. A restore/failover is audited with the chosen target and outcome, never
  with a password or WAL contents.

## 44.7 Security and failure modes

- WAL contains every committed row: the archive is encrypted with the same
  keyring as snapshots, and the archive volume is never world-readable.
- A WAL archive that is full stops archiving but not the database; the status
  must show `archive failing` and the recovery window stops advancing.
- A restore that fails verification leaves the live service untouched.
- A standby promotion that cannot confirm the lease is refused, not guessed.
- A clock skew between nodes cannot move the recovery target: targets are
  compared against the archive's recorded LSN/time, not the caller's clock.
- Deleting a base backup or WAL segment requires the retention planner, never a
  raw `rm` from a request handler.

## 44.8 Phased delivery

| Phase | Scope | Exit criteria |
|---|---|---|
| 0 | This design + status contracts | reviewed; no data path changes |
| 1 | WAL archive for a platform-managed Postgres | archive volume, `archive_mode`, archive status, off-host copy, WAL retention planner |
| 2 | Base backup + restore-to-time | base backup kind, recovery scratch, verified cutover, dry-run plan |
| 3 | PITR console + audit | status/recoverable window, restore flow, audit events |
| 4 | Streaming replica + read-only standby | replica set, lag, fencing, manual failover |
| 5 | Automatic failover + read endpoint | lease/quorum, automatic promotion, operator runbook |

Phase 1 is the first shippable increment; phases 1–3 are the PITR feature.
Phase 4–5 are the HA data tier and should not be advertised as complete until the
failure-mode tests in 44.7 pass.

### Phase 4 implementation status

The HA core is in `apps/api/tier/runtime/src/modules/database` and is deliberately
still marked **not shipped**:

- `database_replica_sets`, `database_replica_members` and
  `database_replica_set_events` record one primary, N standbys, a lease/epoch,
  placements, LSN/lag and the local audit trail. No credential is stored there;
  replication reuses the existing encrypted database password and a Swarm HBA
  config, never a label.
- A primary keeps the database's existing service and volume. A standby gets its
  own service and volume, is cloned with a one-shot `pg_basebackup -R`, and
  streams with a password-free `primary_conninfo`; libpq reads the existing
  password from the task environment.
- The reconciler observes `pg_stat_replication` / `pg_last_wal_replay_lsn`,
  classifies `streaming`/`lagging`/`degraded`, and converges one primary plus N
  standbys idempotently, one run per database.
- A manual failover requires `confirm: true`, acquires or transfers the lease,
  fences the old primary (stopped, or read-only as a fallback), promotes the most
  advanced healthy standby, verifies a write probe, re-points the writable
  service/volume, and records an audit event. Automatic failover is implemented
  but OFF until `autoFailover` is enabled; it never steals an unexpired lease.
- A deployment with one eligible node answers `single-node` instead of claiming
  a replica set.
- The core is covered by unit tests with fake Docker/DB (`ha.rules.spec.ts`,
  `ha.service.spec.ts`, `ha-reconciler.service.spec.ts`). No live Swarm cluster
  was exercised, so the phase exit criteria in 44.7 still require a real
  two-node drill (including a network partition and a returning old primary).
- Not in this phase: the read-only endpoint, BFF/console wiring, HA-aware
  removal of member services/volumes, automatic re-cloning of the fenced old
  primary, PITR coordination while a replica set is active, and a transactional
  failover record. Until that coordination lands, PITR enable/disable/restore
  should be treated as requiring the replica set to be disabled first; a restore
  in particular would replace the primary's data volume beneath its standbys.
- After a failover the fenced old primary's volume is deliberately kept for a
  possible re-clone, but the cleanup module does not yet know it is a retained
  HA volume. Wire that protection before enabling cleanup to collect unused
  database volumes in production.

## 44.9 Open questions

- Whether managed project databases reuse the platform's S3 destinations or get
  a per-database archive (cost vs blast radius).
- Whether the platform can assume the `postgres` image's `pg_basebackup` client
  is always present and pinned; otherwise a small backup image is a new artifact.
- Whether Swarm or a future Kubernetes/Nomad runner owns the replica set
  reconciler; the database contract must not depend on the runner.
- Cross-node clock policy: prefer LSN targets for automation, timestamps for
  operators, and always resolve the timestamp to an LSN in the plan.
