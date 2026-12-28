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

## Compose dev Postgres authentication (DL-024, dev-only)

The dev-only compose database (`infra/docker/compose/common/database/global/docker-compose.config.yml`)
has **no published host port**: consumers reach `global-db` by service name on
the platform network, so the `trust` line below is not exposed on the host.

- `POSTGRES_INITDB_ARGS="--auth-host=scram-sha-256 --auth-local=trust"` keeps
  TCP/host authentication on `scram-sha-256` and makes local-socket `trust`
  explicit for dev tooling (`backup.sh` / `restore.sh`, e2e, and preview-database
  passwordless local `psql`/`pg_dump` depend on it). `initdb` may still print a
  `trust` warning; that warning is expected in dev and is not a production bug.
- `POSTGRES_INITDB_ARGS` is read only when Postgres initialises a **fresh**
  volume (`deployer_global_db_data`). Existing volumes keep their generated
  `pg_hba.conf`, and the volume is deliberately **not** the swarm database's
  `deployer_postgres_data` (sharing one data directory corrupts WAL).
- Never delete or recreate the database volume to apply an initdb change. It
  destroys data. Back up first and get explicit operator confirmation before
  any volume removal.
- Production must not inherit this dev config: the production compose does not
  include `common/database/global`, and its Postgres path must use
  `scram-sha-256` with operator-supplied strong credentials/Docker secrets
  (`<KEY>_FILE`, e.g. `MANAGED_GLOBAL_DB_PASSWORD_FILE`), never dev defaults or
  dev `trust`. Production environment validation rejects known dev defaults,
  placeholders, and short secret values (see `docs/runbooks/secrets-encryption.md`).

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
