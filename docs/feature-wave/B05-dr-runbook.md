# B05 — disaster recovery runbook

Branch `rewrite-v3`. This runbook covers the platform data plane, the control
plane and multi-region failover. **Nothing in this document is executed
automatically by the platform.** Every step is an operator action, and every
refusal below is a real, typed refusal the code returns when the prerequisite
is absent.

Defaults are the shipped defaults; an operator may tighten them.

## Recovery objectives

| Component               | Mechanism                                                          | RPO (default)                                             | RTO (default)                                              | Honest limit                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------ | --------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform Postgres       | Continuous WAL archive + periodic base backup, PITR                | `archive_timeout` = **5 min** (worst-case window)         | Restore + promote = **30 min**                             | Needs a verified base backup, a WAL archive destination and a host to restore onto. A single Postgres node is not HA.                       |
| Redis                   | AOF with `appendfsync everysec`                                    | **~1 s** (the last second may be lost)                    | **5 min**                                                  | Rate-limit counters, locks and ephemeral queues are cache state and may be lost. They are rebuilt from traffic, not restored from a backup. |
| Object storage          | Bucket versioning + provider replication                           | Replication lag, typically **minutes** (provider-defined) | Re-point / restore an object version, **minutes to hours** | Only objects that were versioned or replicated exist in the target. The platform never claims a copy it did not store.                      |
| Control-plane leader    | Swarm Raft election + the advisory lease in `control_plane_leases` | **0** for the leader pointer                              | **30 s**                                                   | Requires manager quorum. The advisory lease is the fencing epoch, so a second leader cannot spawn duplicate workers.                        |
| Kubernetes cluster loss | Re-point the registry; re-apply workloads                          | **n/a** (no etcd backup is claimed)                       | Time to re-point and pull images                           | There is **no second control plane** and no etcd PITR claim.                                                                                |
| Multi-region failover   | Manual runbook, recorded in `region_failover_decisions`            | Data tier's replication lag                               | Operator-paced; no automatic target                        | There is **no automatic region failover**. `RegionFailoverService` plans and records; it never moves a workload.                            |

## 1. Platform Postgres — PITR

The platform Postgres uses a base backup plus an unbroken WAL archive. A
restore is only possible when both exist. Fence writes first: a promoted
restore that still receives application writes diverges from the archive.

```bash
export PGDATA=/var/lib/postgresql/16/main
export ARCHIVE=/mnt/pg-archive
export TARGET_TIME='2026-12-09 10:00:00+00'   # the instant before the incident

# 1. Stop every writer (api, runtime workers, crons) or revoke the app role.
#    Reads may continue on the old node if it is still reachable.

# 2. Newest VERIFIED base backup. From a live replica/primary:
pg_basebackup -h "$SOURCE_HOST" -U replicator -D "$PGDATA" -Fp -Xs -P
# If the primary is gone, restore the newest verified base backup instead:
# mkdir -p "$PGDATA" && tar -xzf "$ARCHIVE/base/base-$(date -u +%Y%m%d).tar.gz" -C "$PGDATA"

# 3. Point recovery at the archive and the chosen instant.
cat >> "$PGDATA/postgresql.auto.conf" <<EOF
restore_command = 'cp $ARCHIVE/wal/%f %p'
recovery_target_time = '$TARGET_TIME'
recovery_target_action = 'promote'
EOF
touch "$PGDATA/recovery.signal"
chown -R postgres:postgres "$PGDATA"

# 4. Start and watch the log until recovery reaches the target.
pg_ctl -D "$PGDATA" -l /var/log/postgresql/restore.log start
tail -f /var/log/postgresql/restore.log

# 5. Verify recovery ended and the node is writable. If it is still in
#    recovery (for example the target action was not applied), promote
#    explicitly — never serve writes from a standby.
psql -U postgres -c 'select pg_is_in_recovery();'
psql -U postgres -c 'select pg_promote(wait := true, wait_seconds := 60);'
psql -U postgres -c 'select timeline_id from pg_control_checkpoint();'

# 6. Validate before re-pointing the services.
psql -U postgres -c 'select count(*) from deployments;'
psql -U postgres -c 'select max(decided_at) from region_failover_decisions;'
```

Re-point `DATABASE_URL` (or the service discovery entry) to the restored node,
run the migrator, then restart the API tier. Keep the old node fenced until the
new timeline is backed up; never let both accept writes.

### If the archive or a base backup does not exist

```text
Refused: no WAL archive destination is configured; point-in-time recovery is unavailable.
Configure archive_mode=on and archive_command (or the managed archive), take a base
backup, and verify one restore before relying on PITR.
```

```text
Refused: the WAL archive has no base backup to start from; PITR cannot begin.
```

A logical `pg_dump` is not a substitute for PITR and cannot recover to a point
in time. State that plainly instead of promising a restore.

## 2. Redis — AOF restore

Redis holds cache and rate-limit state. Losing the last second of AOF is
expected; losing the whole AOF is acceptable **only** because the state is
rebuildable from traffic. Confirm that assumption before declaring success.

```bash
redis-cli CONFIG GET appendonly appendfsync
# appendonly yes, appendfsync everysec

# 1. Force a fresh AOF baseline and check it is healthy.
redis-cli BGREWRITEAOF
redis-cli INFO persistence | grep -E 'aof_enabled|aof_last_bgrewrite_status|aof_last_write_status'

# 2. Stop the old instance without saving (the AOF is the source of truth).
redis-cli SHUTDOWN NOSAVE || true

# 3. Restore the AOF directory. On Redis 7 the AOF is multi-part
#    (appendonlydir/ with a manifest and base/incr files): copy the whole dir.
install -d -o redis -g redis /var/lib/redis
rm -rf /var/lib/redis/appendonlydir
cp -a /backup/redis/appendonlydir /var/lib/redis/
chown -R redis:redis /var/lib/redis

# 4. Check the copy BEFORE starting. --fix mutates the file; only run it on a copy
#    if the check reports a truncated tail.
redis-check-aof /var/lib/redis/appendonlydir/appendonly.aof.manifest

# 5. Start and verify loading.
redis-server /etc/redis/redis.conf --appendonly yes --daemonize yes
redis-cli INFO persistence | grep -E 'aof_enabled|aof_last_write_status|loading'
redis-cli PING
```

Rate-limit keys and locks are ephemeral: do not restore them from an old dump.
New traffic recreates them. The worst case is a short burst of requests that
were limited before the restart.

## 3. Object storage

Object storage is recovered from the provider's versioning/replication, not
from the platform database.

```bash
# Versioning and replication must already be on; neither can be enabled
# retroactively for objects that were deleted before it was on.
aws s3api get-bucket-versioning --bucket "$BUCKET"
aws s3api get-bucket-replication --bucket "$BUCKET"

# Restore one prior version (copy it back onto the live key).
aws s3api copy-object \
  --bucket "$BUCKET" \
  --key "$KEY" \
  --copy-source "$BUCKET/$KEY?versionId=$VERSION_ID"
```

With MinIO, `mc version restore` / `mc replicate` are the equivalents. A bucket
with neither versioning nor a replica has no recovery path; the honest answer
is that the objects are gone.

## 4. Control-plane leader failover

Swarm elects a manager leader; the platform's advisory lease in
`control_plane_leases` is the fencing epoch for background workers. A stale
lease holder stops being trusted, so two workers cannot both run the same job
after a failover.

```bash
docker node ls
docker info --format '{{.Swarm.LocalNodeState}} {{.Swarm.ControlAvailable}}'
docker service ls
```

Target RTO is **30 s** with a healthy manager quorum. There is no platform
election and no second control plane: a single-manager cluster has no failover
target.

## 5. Kubernetes cluster loss

The platform re-points the registry and re-applies workloads. It does not
restore etcd and does not claim a second Kubernetes control plane.

```bash
kubectl config use-context "$SURVIVING_CLUSTER"
kubectl get nodes
# Re-point image references/registry credentials, then re-apply the workloads.
kubectl apply -k "$OVERLAY"
```

If no second cluster exists:

```text
Refused: no second Kubernetes control plane is registered; only the registry
re-point is supported. Restore the original cluster or provision a replacement
before re-applying workloads.
```

## 6. Multi-region failover (manual)

The decision path is `planRegionFailover` → `RegionFailoverService.plan`. It
calls `planRegionPlacement` and `planCrossRegionFailover`, writes one row to
`region_failover_decisions`, and returns `executed: false` with this runbook's
path. **It never moves a workload.**

1. Read the latest decision for the environment:
   `listRegionFailoverDecisions({ environmentId })`.
2. If the decision is `refused`, fix the refusal; do not force a target.
    - `policy-disabled`: enable `allowCrossRegionFailover` for the environment,
      or pin one region.
    - `no-second-region`: add a region; a single-region environment has nowhere
      to fail over to.
    - `no-healthy-target`: restore health in the target region first.
    - `unknown-source`: the source region is not one of the placement regions.
3. When a target is planned, move traffic and data manually in this order:
   verify the target's data replica is current → drain/stop writers in the
   source → promote the target (Postgres PITR/promotion or replica promotion,
   Redis AOF) → re-point DNS/ingress → verify the service health checks →
   record the outcome with `recordRegionFailoverDecision({ status: 'executed' })`.
4. If any step fails, record `status: 'failed'` with the operator's reason.
   Do not record `executed` for a workload you did not observe running.

The platform does **not** shift DNS, promote a database or move a Swarm service
as part of this runbook. Those are operator actions.

## What is NOT automated

- **No automatic region failover.** A decision ledger entry is not an
  execution; `executed` is written by an operator after verification.
- **No second control plane.** The platform runs one API surface; Swarm manager
  election is the only control-plane failover.
- **No HA Postgres without a second node.** PITR restores onto a host; a single
  node cannot fail over to itself.
- **No PITR without an archive destination.** Without `archive_mode`,
  `archive_command` (or the managed archive) and a base backup, the only
  recovery is from a logical dump, with a different RPO.
- **No Redis state recovery beyond the AOF.** Rate-limit counters and locks are
  ephemeral and are rebuilt, not restored.
- **No object-storage restore without versioning/replication.** The platform
  does not keep a second copy of every object.
- **No etcd restore / second Kubernetes control plane.** The supported action
  after cluster loss is re-pointing the registry and re-applying workloads.
