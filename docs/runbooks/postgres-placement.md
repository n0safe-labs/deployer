# Runbook — pin the global Postgres to its data volume (OPS-014)

## What goes wrong without it

The platform's Postgres is a single-replica swarm service
(`deployer-postgres`) backed by the **node-local** named volume
`deployer_postgres_data`. Its service spec has no placement constraint, so if
the task is rescheduled — node drained, task killed, manager rebalanced — the
scheduler may place it on another node. There the volume does not exist,
Postgres initialises an empty cluster, and the service reports **healthy**.
Nothing crashes: the platform simply starts serving an empty database.

## Mitigation for a deployed stack

Run this once after the setup wizard has created the database:

```bash
scripts/pin-postgres-placement.sh --dry-run   # inspect
scripts/pin-postgres-placement.sh
```

It:

1. finds the node the running Postgres task is on;
2. labels it `deployer.postgres.data=true` (on the local node, it first checks
   that `deployer_postgres_data` exists there and refuses to pin an empty one);
3. adds `node.labels.deployer.postgres.data==true` to the service's placement
   constraints.

The update restarts the task once, on the node that already holds the data.
Re-running the script is a no-op; if the service does not exist yet it labels
the node and prints the command to run again after setup.

Verify:

```bash
docker service inspect -f '{{json .Spec.TaskTemplate.Placement}}' deployer-postgres
docker service ps deployer-postgres        # node stays the same after a restart
```

## Limits

- **This is a mitigation, not the default path.** The service is created by
  the API's provisioning code (`packages/docker/src/provisioning/postgres.ts`)
  with empty constraints; the permanent fix adds the constraint to
  `buildPostgresSpec` so every install is pinned without running a script.
  Tracked in OPS-014.
- On a multi-node cluster a manager can only list its **own** volumes, so the
  script warns instead of verifying; the task's node is still authoritative
  for the pin.
- A node that loses the volume is not recoverable by the pin — that is what
  `docs/runbooks/backup-restore.md` is for.
- Moving the database deliberately (to a larger node) needs the volume moved
  first, then the label moved, then the constraint updated. Do not just relabel:
  the task restarts onto an empty directory.
