# B05 — HA notes (integration snippets)

Branch `rewrite-v3`. This file carries the wiring that lives **outside** the B05-owned paths, plus the
HA/PITR runbook for the parts this worker implemented. The full disaster-recovery procedure is
Worker B's [`B05-dr-runbook.md`](./B05-dr-runbook.md); the assembled feature note is
[`B05-integration.md`](./B05-integration.md).

Implemented here (already in the tree, no snippet needed):

- `packages/rate-limit/src/shared-store.ts`, `local-sliding-window-store.ts`,
  `redis-sliding-window-store.ts`; `rateLimit({ store })`.
- `apps/api/shared/src/core/modules/database/services/control-plane-leader.service.ts`
  (`holderId`, `epoch`, `heartbeat`, optional recorder) and
  `control-plane-lease.recorder.ts` (the `control_plane_leases` writer).
- `packages/docker/src/provisioning/postgres.ts` (`resolvePostgresHaPlan`,
  `buildPostgresReplicaSpec`, HA/PITR settings, replica reconciliation).
- `packages/platform-supervisors/src/global-db/**` (`ha` config, converge, probe payload).
- `apps/api/tier/orchestrator/src/modules/provisioning/services-tier-provisioner.service.ts`
  (`planTierReplicas`, replica policy, env forwarding).
- Migration **0131** and `packages/nest/schema/src/global/platform/control-plane-lease.ts`.

---

## 1. Environment schema additions

File: `packages/config/env/src/index.ts`

Place these next to the tier image block (`DEPLOYER_SVC_*_IMAGE`, around the
`// ── TIER PROVISIONING ──` section). `booleanEnv()` and `emptyableString()` are the helpers the
file already defines.

```ts
    // ── TIER HA / SHARED RATE LIMIT ──────────────────────────────────────
    // Opt-in HA. The orchestrator reads the flag to choose replica counts and
    // forwards it; each app uses it only for its own non-leader duties.
    DEPLOYER_TIER_HA: booleanEnv().default(false),
    // Stateless apps (health, identity, project). Only used when HA is on.
    DEPLOYER_TIER_STATELESS_REPLICAS: zod.coerce
        .number()
        .int()
        .min(1)
        .default(2),
    // bff, fleet, runtime. Only used when HA is on AND sseFanout is redis.
    DEPLOYER_TIER_STATEFUL_REPLICAS: zod.coerce
        .number()
        .int()
        .min(1)
        .default(2),
    // `local`: one replica of each SSE app (default). `redis`: the operator
    // states the shared pub/sub fan-out is wired; only then are they scaled.
    DEPLOYER_SSE_FANOUT: zod.enum(['local', 'redis']).default('local'),
    // The shared limiter's Redis. Prefer the explicit key; REDIS_URL is the
    // conventional fallback the tier provisioner forwards.
    DEPLOYER_RATE_LIMIT_REDIS_URL: emptyableString().optional(),
    REDIS_URL: emptyableString().optional(),
    // `local` keeps the process-local limiter. `redis` makes `rateLimit()`
    // build a RedisSlidingWindowStore and report `redis-degraded` when Redis
    // is unreachable (never fail-open).
    RATE_LIMIT_STORE: zod.enum(['local', 'redis']).default('local'),
```

`DEPLOYER_POSTGRES_ARCHIVE_COMMAND` / `DEPLOYER_POSTGRES_RESTORE_COMMAND` are **not** in the schema
yet; the runbook (section 6) treats them as deployment-only, read with `process.env` in the global-db
wiring below. Add them here if the team wants validated PITR configuration.

Agent singleton note: `planTierReplicas` pins `agent` to 1 regardless of `DEPLOYER_TIER_HA` or
`DEPLOYER_SSE_FANOUT` (see §5.3). The stateless apps (`health`, `identity`, `project`) scale with HA;
`bff`, `fleet`, `runtime` and `jobs` (non-stateless fallback) scale only when
`DEPLOYER_SSE_FANOUT=redis`; workers stay at 1.

---

## 2. `database.module.ts` — recorder wiring

File: `apps/api/shared/src/core/modules/database/database.module.ts`

```ts
import { PostgresControlPlaneLeaseRecorder } from './services/control-plane-lease.recorder'
```

```ts
        // Elects the ONE replica that runs the control-plane duties (supervisors). Same mechanism as the boot lock, a
        // different key: this one is a LEASE held for the process's life, re-acquired after the leader's session dies.
        // The recorder is observability + fencing evidence in `control_plane_leases`; a recorder failure logs a
        // warning and never takes leadership away (see `ControlPlaneLeaderService.persist`).
        {
            provide: ControlPlaneLeaderService,
            useFactory: (pool: Pool) =>
                new ControlPlaneLeaderService.live(
                    pool,
                    new PostgresControlPlaneLeaseRecorder(pool)
                ),
            inject: [GLOBAL_DATABASE_POOL],
        },
```

Migration 0131 must have run before the first recorder write; until then the writes warn and
leadership still works. The table is `control_plane_leases`, owner `platform`.

---

## 3. Global DB supervisor — `ha` config wiring

File: `apps/api/shared/src/core/modules/supervisors/database/global-db.supervisor.ts`

Add an `availableNodes` dependency to `GlobalDbSupervisorDeps` (a **cached** count: the config
callbacks are synchronous and cannot await `engine.swarmNodes.list()`):

```ts
export type GlobalDbSupervisorDeps = {
    readonly engine: DockerEngineShape
    /** Synchronous cache of `node_config`: the spec's config callbacks cannot await a repository. */
    readonly snapshot: Pick<NodeConfigSnapshotShape, 'current' | 'refresh'>
    readonly env: EnvService
    readonly managed: ManagedServicesShape
    readonly bus: SupervisorEventBusFacade
    /** Ready, active swarm nodes, refreshed by the supervisor host (config callbacks are synchronous). */
    readonly availableNodes: () => number
}
```

```ts
export function makeGlobalDbRegistration({
    engine,
    snapshot,
    env,
    managed,
    bus,
    availableNodes,
}: GlobalDbSupervisorDeps): SupervisorRegistration {
    // …
    const globalDb = makeGlobalDbSupervisor({
        engine,
        logger,
        config: {
            // …existing prefix/identity/composeManaged/runtimeOverride/provisioning/databaseUrl…
            ha: () => ({
                requested: env.get('DEPLOYER_TIER_HA'),
                // One standby is the HA floor; the plan refuses when the swarm has no second node.
                replicaCount: 1,
                availableNodes: availableNodes(),
                archive: postgresArchiveFromEnv(),
            }),
        },
    })
```

```ts
/** PITR is opt-in: without archiveCommand there is no destination, and the plan refuses it. */
function postgresArchiveFromEnv(): PostgresArchiveConfig | undefined {
    const archiveCommand =
        process.env.DEPLOYER_POSTGRES_ARCHIVE_COMMAND?.trim() ?? ''
    if (archiveCommand === '') return undefined
    return {
        archiveCommand,
        restoreCommand: process.env.DEPLOYER_POSTGRES_RESTORE_COMMAND,
    }
}
```

The supervisor host refreshes the cache on the same cadence as the probe, e.g.:

```ts
const availableNodes = Effect.gen(function* () {
    const nodes = yield* engine.swarmNodes.list()
    return nodes.filter(
        (node) =>
            node.Spec.Availability === 'active' && node.Status.State === 'ready'
    ).length
}).pipe(Effect.catch(() => Effect.succeed(0)))
```

With `requested: false` the supervisor behaves exactly as before (single primary). A refused plan
keeps the single primary and logs the reason; the probe reports `ha.state = 'refused'` and stays
unhealthy rather than claiming HA.

---

## 4. Schema barrel and table ownership

File: `packages/nest/schema/src/global/platform/index.ts` — add (alphabetical, after `compliance`):

```ts
export * from './control-plane-lease'
```

File: `packages/nest/schema/src/ownership/table-ownership.ts` — in the `platform` block:

```ts
    control_plane_leases: 'platform',
```

Table → owner → migration: `control_plane_leases` → `platform` → `0131_control_plane_leases`.

---

## 5. `rateLimit({ store })` consumer wiring and the Redis/SSE story

### 5.1 Pick the store once per limiter

A store is fixed to one `windowMs`/`max`, so build one per limiter (not one per process shared across
limits). `apps/api/tier/fleet/src/modules/platform/controllers/platform.controller.ts` is the
reference:

```ts
import { RedisSlidingWindowStore, rateLimit } from '@deployer/rate-limit'

/** `redis` is the host's client; only `eval(script, keys, args)` is required. */
const registerStore =
    process.env.RATE_LIMIT_STORE === 'redis' &&
    process.env.REDIS_URL !== undefined
        ? new RedisSlidingWindowStore({
              client: {
                  eval: (script, keys, args) => redisEval(script, keys, args),
              },
              windowMs: REGISTER_RATE_LIMIT.windowMs,
              max: REGISTER_RATE_LIMIT.max,
              keyPrefix: 'deployer:fleet:register',
          })
        : undefined

              // …
              .use(
                  rateLimit({
                      ...REGISTER_RATE_LIMIT,
                      message:
                          'Too many registration attempts — try again later',
                      store: registerStore,
                  })
              )
```

`redisEval` is the one-line adapter from the host's client to the injected shape:

```ts
const redisEval = (script: string, keys: string[], args: (string | number)[]) =>
    redis.eval(script, keys.length, ...keys, ...args)
```

Report the mode on a health/status read:

```ts
const rateLimitState = () =>
    registerStore?.state() ?? ({ mode: 'local', reason: null } as const)
```

The middleware returns the same contract-declared `TOO_MANY_REQUESTS` (429) with either store. When
Redis is configured but an `eval` rejects (or returns a malformed array), the store counts that
request with the in-process limiter — same window, same max — and reports `redis-degraded` with the
reason. The next successful `eval` restores `redis`. It never fails open.

### 5.2 SSE fan-out

`DEPLOYER_SSE_FANOUT=redis` is the operator's assertion that the shared fan-out is wired; the tier
provisioner forwards it and only then scales `bff`, `fleet`, `runtime` and `jobs` (the existing
non-stateless fallback) to `DEPLOYER_TIER_STATEFUL_REPLICAS`. The stateless apps (`health`,
`identity`, `project`) scale to `DEPLOYER_TIER_STATELESS_REPLICAS` whenever `DEPLOYER_TIER_HA=true`,
independent of the SSE flag; their singleton duties stay leader-gated. `agent` never scales: it is
always pinned to one replica (§5.3); workers also stay at one. The applications still have to
implement the other half:

- publish each event on a Redis channel (per topic, or per service stream id),
- subscribe every replica and deliver to its local SSE clients,
- keep the singleton duties (`ControlPlaneLeaderService`) leader-gated; replicas must not converge
  infrastructure twice.

Without that, leave the flag at `local`: the apps stay at one replica. A second replica with an
in-memory bus splits streams (a subscriber on replica A never sees an event published on replica B,
and a rolling update kills an in-flight stream). Forwarding the flag alone does not create fan-out.

### 5.3 Agent API stays a singleton

`planTierReplicas` pins `agent` to 1 replica in every flag combination, including
`DEPLOYER_TIER_HA=true` with `DEPLOYER_SSE_FANOUT=redis` (`SINGLETON_TIER_APPS`). The Agent API
holds its confirmation plan store and audit state in process memory, and the shared auth
middleware's actor-claim replay guard is in-process per replica, so a second replica would split
plan state, duplicate audit records and let a replayed claim hit another replica.
`DEPLOYER_SSE_FANOUT=redis` scales `bff`, `fleet`, `runtime` and `jobs` (non-stateless fallback),
plus the stateless apps when HA is on, never `agent` or workers.

A manual `docker service scale` or deployment override can still bypass the orchestrator's replica
count; there is no runtime replica-count self-check yet. Keep the Agent API on the private network:
it has no Traefik route and no published port.

---

## 6. HA / PITR manual runbook (short)

### HA Postgres prerequisites

1. A second ready, active swarm node. A replica must not share the primary's node or data
   directory; the plan refuses when `availableNodes < replicaCount + 1`.
2. The platform overlay must allow Postgres replication in `pg_hba.conf`. The stock image's
   default only allows replication on `127.0.0.1/32` and `::1/128`; add the overlay CIDR, e.g.:
    ```
    host replication deployer 10.0.0.0/8 scram-sha-256
    ```
    and reload the primary. Without this, `pg_basebackup` fails with
    `no pg_hba.conf entry for replication connection` and the replica task restarts — visible as
    `0/1`, never as healthy HA.
3. Set `DEPLOYER_TIER_HA=true` and (after the section 1/3 wiring) give the supervisor one extra
   node; `replicaCount: 1` is the supported floor.

Verify:

```bash
docker service ls | grep deployer-postgres          # primary + -replica-1
docker service ps deployer-postgres-replica-1       # Running, no restart loop
docker exec <primary> psql -U deployer -d deployer -c 'SELECT client_addr, state, sync_state FROM pg_stat_replication;'
docker exec <replica> psql -U deployer -d deployer -c 'SELECT pg_is_in_recovery();'   # t
```

### PITR prerequisites

- A real archive destination reachable from the primary (shared volume, object store, …).
- `DEPLOYER_POSTGRES_ARCHIVE_COMMAND`, e.g.
  `test ! -f /archive/%f && cp %p /archive/%f`.
- Optional `DEPLOYER_POSTGRES_RESTORE_COMMAND`, e.g. `cp /archive/%f %p`; the replica passes it as
  `restore_command` so it can fetch WAL that is no longer on the primary.
- An empty or whitespace-only archive command is a refusal (`PITR requires an archive destination`),
  not `archive_mode=on`.

### Honest degraded paths

| Missing piece          | Behaviour                                                                                                     | What the operator sees                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No second node         | No HA Postgres. Single primary keeps serving.                                                                 | Supervisor logs `HA refused: …`; probe `ha.state = 'refused'` and unhealthy.                                                                                                                               |
| No archive destination | No PITR. `archive_mode` is not enabled.                                                                       | `resolvePostgresHaPlan` refuses with the reason; supervisor keeps the single primary.                                                                                                                      |
| No Redis (limiter)     | Process-local limiter, same `windowMs`/`max`.                                                                 | `store.state()` → `{ mode: 'redis-degraded', reason }`; requests still limited, never fail-open.                                                                                                           |
| No Redis fan-out       | `bff`/`fleet`/`runtime`/`jobs` (and `agent`/workers) stay at one replica; stateless apps still scale with HA. | `planTierReplicas` returns 1 for non-stateless apps even with `DEPLOYER_TIER_HA=true`.                                                                                                                     |
| Agent HA requested     | No HA for Agent API. `agent` stays at 1 replica.                                                              | `planTierReplicas` pins `agent` to 1 even with HA + Redis fan-out. Manual scaling bypasses the orchestrator and has no runtime self-check; Agent API remains private (no Traefik route or published port). |

Restoring from the archive / promoting a replica (the longer procedure) lives in
[`B05-dr-runbook.md`](./B05-dr-runbook.md).
