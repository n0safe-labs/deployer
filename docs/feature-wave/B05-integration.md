# B05 — reliability & scale: integration notes

Branch `rewrite-v3`. **All snippets in this file are now applied in-tree** (no commit).
The file is kept as the reference for the wiring, the adaptations made during
integration, and the remaining external failures.

- Migration slots owned by B05: **0131, 0132, 0133 ONLY**.
    - `20261210110000_0131_control_plane_leases`
    - `20261210111000_0132_region_failover_decisions`
    - `20261210112000_0133_kubernetes_clusters`
      They sort strictly after B04's 0130 slot and before B06's existing 0134 slot; the
      ordering is verified by `packages/nest/schema/src/__tests__/global-migrations.spec.ts`.
- Applied in-tree in this integration pass:
    | Group                               | Files                                                                                                                                                                                                                                                                                             |
    | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | Schema barrels + ownership          | `packages/nest/schema/src/global/{platform,fleet,runtime}/index.ts`, `src/ownership/table-ownership.ts`                                                                                                                                                                                           |
    | Env + lease recorder + global-db HA | `packages/config/env/src/index.ts`, `apps/api/shared/.../database.module.ts`, `.../supervisors/database/{global-db.supervisor,database-supervisors.module}.ts`                                                                                                                                    |
    | Runtime placement                   | `packages/contracts/entities/.../runtime-runner-options.schema.ts`, runtime `runtime-runner.interface.ts`, `settings-to-service-config.ts`, `deployment-request-resolution.ts`, `swarm-runner.helpers.ts`, `swarm-runtime-runner.service.ts`, `deployment.repository.ts`, `deployment.service.ts` |
    | Fleet/BFF/cloud                     | fleet cluster/cloud contracts, controller, module, `RegionLabelService` reconcile, BFF fleet handlers                                                                                                                                                                                             |
    | Kubernetes runtime/BFF              | runtime contract/router/pkg-build/contract-surface, controller + `RunnersDomainModule`, BFF Kubernetes contract/module/handlers                                                                                                                                                                   |
    | Dashboard                           | `/settings/kubernetes` page + hooks, nav entry, Fleet-page region panel                                                                                                                                                                                                                           |
    | RBAC                                | `infra/kubernetes/deployer-runtime-rbac.yaml`                                                                                                                                                                                                                                                     |
- No B05 edit was made to root `package.json` / `bun.lock` / `turbo.json`, compose,
  Dockerfiles, or the B08/B09 `src/modules/automation/**` tree.
- Feature-required files outside the primary B05 list (no overlap with the active
  B04/B06/B07 workstreams): `packages/swarm/src/placement/node-placement.ts` and its
  spec, `packages/swarm/src/index.ts` (public export of the new planners), and
  `apps/api/tier/runtime/src/modules/runners/runners.module.ts` (the registry provider
  and Kubernetes controller live beside the Kubernetes runner).
- Adaptations made during integration:
    - The group setting is `placement.regions` (not `runtime.placement.regions`); the
      runtime reads it from the merged effective map. `allowCrossRegionFailover` has no
      settings key and is read from the environment's `rules.trafficPolicy`.
    - Kubernetes list contracts use `.read().input(z.object({}))` because the builder
      collapses an empty query builder to `undefined`.
    - The runtime controller binds the router members (`kubernetesClusterContract.*`),
      not the standalone procedure exports, so the OpenAPI prefix is preserved.
    - The region panel is on the existing Fleet page; no `/fleet/regions` route was added.
- Supporting detail and the longer bodies:
  [`B05-ha-notes.md`](./B05-ha-notes.md),
  [`B05-region-notes.md`](./B05-region-notes.md),
  [`B05-kubernetes-notes.md`](./B05-kubernetes-notes.md),
  [`B05-dr-runbook.md`](./B05-dr-runbook.md).

## 1. New tables and ownership

| Table                       | Owner      | Migration | Written by                                                    |
| --------------------------- | ---------- | --------- | ------------------------------------------------------------- |
| `control_plane_leases`      | `platform` | 0131      | leader service lease recorder (observability + fencing epoch) |
| `region_failover_decisions` | `fleet`    | 0132      | fleet region-failover service (plan/refusal ledger)           |
| `kubernetes_clusters`       | `runtime`  | 0133      | runtime Kubernetes cluster registry (credentials sealed)      |

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the matching owner blocks (the file is shared):

```ts
    // platform block
    control_plane_leases: 'platform',

    // fleet block
    region_failover_decisions: 'fleet',

    // runtime block
    kubernetes_clusters: 'runtime',
```

No `SHARED_TABLES` entry is needed: each table has one writer, and the runtime is the
only reader of `kubernetes_clusters` (the fleet console reads the runtime contract).

### 1.2 Schema barrels

`packages/nest/schema/src/global/platform/index.ts`:

```ts
export * from './control-plane-lease'
```

`packages/nest/schema/src/global/fleet/index.ts`:

```ts
export * from './region-failover-decision'
```

`packages/nest/schema/src/global/runtime/index.ts`:

```ts
export * from './kubernetes-cluster'
```

No `packages/nest/schema/package.json` change is needed: the package already exports
`"./*"` to `./dist/{types,esm,cjs}/*`, which covers the new subpaths.

## 2. Feature 1 — HA control plane

**Integration status: applied in-tree.**

Applied in the B05-owned paths:

- `packages/rate-limit`: `RateLimitStoreShape`, `LocalSlidingWindowStore`,
  `RedisSlidingWindowStore` (one atomic Lua script, per-instance member ids,
  `redis-degraded` fallback to the local limiter with the same window/max), and
  `rateLimit({ store })`.
- `ControlPlaneLeaderService`: `holderId`, per-lease fencing `epoch`, `heartbeat`,
  optional `ControlPlaneLeaseRecorder`; `control-plane-lease.recorder.ts` writes the
  table. Recorder failures are warnings and never take leadership away.
- `ServicesTierProvisioner`: `planTierReplicas` (stateless apps scale; SSE apps stay at
  one until the operator asserts Redis fan-out), env forwarding.
- `packages/docker/src/provisioning/postgres.ts`: `resolvePostgresHaPlan`,
  `buildPostgresReplicaSpec`, primary `wal_level`/`hot_standby`/sender-slot/archive
  settings, replica reconciliation, typed refusal.
- `packages/platform-supervisors/src/global-db`: optional `ha` config, replica
  convergence, `ha` payload (`single | replicas-converged | refused`) from REAL task
  counts.
- Migration 0131 + `packages/nest/schema/src/global/platform/control-plane-lease.ts`.

### 2.1 Environment schema additions

File: `packages/config/env/src/index.ts` (next to the tier image block):

```ts
    // ── TIER HA / SHARED RATE LIMIT ──────────────────────────────────────
    DEPLOYER_TIER_HA: booleanEnv().default(false),
    DEPLOYER_TIER_STATELESS_REPLICAS: zod.coerce.number().int().min(1).default(2),
    DEPLOYER_TIER_STATEFUL_REPLICAS: zod.coerce.number().int().min(1).default(2),
    DEPLOYER_SSE_FANOUT: zod.enum(['local', 'redis']).default('local'),
    DEPLOYER_RATE_LIMIT_REDIS_URL: emptyableString().optional(),
    REDIS_URL: emptyableString().optional(),
    RATE_LIMIT_STORE: zod.enum(['local', 'redis']).default('local'),
```

`DEPLOYER_POSTGRES_ARCHIVE_COMMAND` / `DEPLOYER_POSTGRES_RESTORE_COMMAND` are read with
`process.env` by the global-db wiring below; add them here if validated PITR
configuration is wanted.

### 2.2 `apps/api/shared/src/core/modules/database/database.module.ts`

```ts
import { PostgresControlPlaneLeaseRecorder } from './services/control-plane-lease.recorder'

// …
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

Migration 0131 must have run before the first recorder write; until then the writes warn
and leadership still works.

### 2.3 `apps/api/shared/src/core/modules/supervisors/database/global-db.supervisor.ts`

Add an `availableNodes` dependency (a cached count; the config callbacks are
synchronous) and the `ha` config:

```ts
export type GlobalDbSupervisorDeps = {
    // …existing…
    readonly availableNodes: () => number
}

// …
const globalDb = makeGlobalDbSupervisor({
    engine,
    logger,
    config: {
        // …existing prefix/identity/composeManaged/runtimeOverride/provisioning/databaseUrl…
        ha: () => ({
            requested: env.get('DEPLOYER_TIER_HA'),
            replicaCount: 1,
            availableNodes: availableNodes(),
            archive: postgresArchiveFromEnv(),
        }),
    },
})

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

The supervisor host refreshes the cache on the probe cadence:

```ts
const availableNodes = Effect.gen(function* () {
    const nodes = yield* engine.swarmNodes.list()
    return nodes.filter(
        (node) =>
            node.Spec.Availability === 'active' && node.Status.State === 'ready'
    ).length
}).pipe(Effect.catch(() => Effect.succeed(0)))
```

With `requested: false` the supervisor behaves exactly as before. A refused plan keeps
the single primary, logs the reason, and the probe reports `ha.state = 'refused'` and
stays unhealthy instead of claiming HA. When the replica plan is refused but an archive
is configured, the supervisor still reconciles the primary directly with
`buildPostgresSpec({ ha: { replicaCount: 0, archive } })` (PITR is independent of
replica placement); it creates no replica services. `PostgresProvisioner.ensure`
treats `ha.replicaCount === 0` as an invalid HA request, so the PITR-only path uses the
shared spec builder instead.

### 2.4 `rateLimit({ store })` consumer wiring and the Redis/SSE story

A store is fixed to one `windowMs`/`max`, so build one per limiter. Reference
(`apps/api/tier/fleet/src/modules/platform/controllers/platform.controller.ts`):

```ts
import { RedisSlidingWindowStore, rateLimit } from '@deployer/rate-limit'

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
              .use(rateLimit({ ...REGISTER_RATE_LIMIT, store: registerStore }))
```

```ts
const redisEval = (script: string, keys: string[], args: (string | number)[]) =>
    redis.eval(script, keys.length, ...keys, ...args)

const rateLimitState = () =>
    registerStore?.state() ?? ({ mode: 'local', reason: null } as const)
```

When Redis is configured but an `eval` rejects or returns a malformed reply, the store
counts that request with the in-process limiter — same window, same max — and reports
`redis-degraded` with the reason. The next successful call restores `redis`. It never
fails open.

`DEPLOYER_SSE_FANOUT=redis` is the operator's assertion that the shared fan-out is
wired; only then does the tier provisioner scale `bff`, `fleet` and `runtime`. The
applications still have to publish each event on a Redis channel, subscribe every
replica, deliver to its local SSE clients, and keep the singleton duties
leader-gated. Without that, leave the flag at `local`: the apps stay at one replica.
A second replica with an in-memory bus splits streams and a rolling update kills an
in-flight stream.

### 2.5 Degraded paths (feature 1)

| Missing piece          | Behaviour                                              | What the operator sees                                          |
| ---------------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| No second node         | No HA Postgres; the single primary keeps serving       | `HA refused: …`; probe `ha.state = 'refused'`, unhealthy        |
| No archive destination | No PITR; `archive_mode` is not enabled                 | `resolvePostgresHaPlan` refusal with the reason                 |
| No Redis (limiter)     | Process-local limiter, same window/max                 | `state() = { mode: 'redis-degraded', reason }`; never fail-open |
| No Redis fan-out       | `bff`/`fleet`/`runtime` stay at one replica            | `planTierReplicas` returns 1 even with HA on                    |
| No leader lease row    | Leadership still works (advisory lock); recorder warns | No fencing evidence until 0131 is applied                       |

## 3. Feature 2 — multi-region placement + DR

**Integration status: applied in-tree.**

Applied in the B05-owned paths:

- `packages/swarm/src/placement/node-placement.ts`: `planRegionPlacement` (hard pin for
  one region; hard "has a region" + spread preference for multi-region; typed refusal
  when failover is off or a requested region is missing) and
  `planCrossRegionFailover` (`policy-disabled`, `no-second-region`,
  `no-healthy-target`, `unknown-source`). `toSwarmPlacement` delegates only when
  `regions` is non-empty; the legacy shape is unchanged.
- `packages/swarm/src/index.ts`: exports the planners and types (feature-required).
- `region_failover_decisions` (0132), `RegionFailoverService` (plan/record/list;
  `executed: false` always), `RegionLabelService` (cloud server → node
  `deployer.region`, conflicts reported, never overwritten).
- `apps/dashboard/src/domains/fleet/regions-model.ts` and the presentational
  `region-coverage-panel.tsx`.
- [`B05-dr-runbook.md`](./B05-dr-runbook.md): RTO/RPO table, PITR, Redis AOF, object
  storage, control-plane failover, multi-region manual steps.

### 3.1 Runtime call site

`packages/contracts/entities/src/entities/deployment/runtime-runner-options.schema.ts`
(strict object strips unknown keys, so these must be added):

```ts
    placement: z
        .object({
            constraints: z.array(z.string().min(1)),
            strategy: z.enum(['spread', 'none']).optional(),
            regions: z.array(z.string().min(1)).optional(),
            allowCrossRegionFailover: z.boolean().optional(),
        })
        .optional(),
```

`apps/api/tier/runtime/src/modules/runners/runtime-runner.interface.ts`:

```ts
    placement?: {
        readonly constraints: readonly string[]
        readonly strategy?: 'spread' | 'none'
        readonly regions?: readonly string[]
        readonly allowCrossRegionFailover?: boolean
    }
```

`apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config.ts`
— extend the existing `runtime.placement.*` block with `regions` /
`allowCrossRegionFailover` from the group settings and keep them in
`builderConfig.placement` (full snippet in `B05-region-notes.md` §2b).

`apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts`
— `parsePlacement` must carry `regions` and `allowCrossRegionFailover` through (full
snippet in §2c).

`apps/api/tier/runtime/src/modules/runners/swarm/swarm-runner.helpers.ts` — replace
`resolvePlacement` with the planner call; return `refusal` and let the runner fail:

```ts
import {
    parsePlacementPolicyLabel,
    planRegionPlacement,
    toSwarmPlacement,
} from '@deployer/swarm'

export function resolvePlacement(input: RuntimeExecutionInput): {
    constraints: string[]
    preferences: { spreadDescriptor: string }[]
    refusal?: string
} {
    const policy = parsePlacementPolicyLabel(
        input.executorOptions?.labels?.['deployer.placement']
    )
    const declared = input.deployment.placement
    const fromLabel = toSwarmPlacement({
        policy,
        tenantId: input.deployment.projectId ?? undefined,
    })
    if (declared === undefined) return fromLabel

    const regions = declared.regions ?? []
    if (regions.length > 0) {
        const regionPlan = planRegionPlacement({
            policy,
            tenantId: input.deployment.projectId ?? undefined,
            regions,
            allowCrossRegionFailover: declared.allowCrossRegionFailover,
            replicas: input.deployment.replicas,
        })
        return {
            constraints: [
                ...new Set([
                    ...regionPlan.constraints,
                    ...declared.constraints,
                ]),
            ],
            preferences:
                declared.strategy === 'none' ? [] : regionPlan.preferences,
            ...(regionPlan.refusal === undefined
                ? {}
                : { refusal: regionPlan.refusal }),
        }
    }

    return {
        constraints: [
            ...new Set([...fromLabel.constraints, ...declared.constraints]),
        ],
        preferences: declared.strategy === 'none' ? [] : fromLabel.preferences,
    }
}
```

`apps/api/tier/runtime/src/modules/runners/swarm/swarm-runtime-runner.service.ts`:

```ts
const placement = resolvePlacement(input)
if (placement.refusal !== undefined) {
    return (
        yield * Effect.fail(new RuntimeInvalid({ reason: placement.refusal }))
    )
}
```

### 3.2 Environment traffic policy

`packages/contracts/entities/src/entities/project/environments.schema.ts` already
carries `rules.trafficPolicy.allowCrossRegionFailover` (default `false`). The runtime
must read it where the environment is resolved:

- `deployment.repository.ts` `resolveEnvironment` selects `environments.rules` and
  returns `rules`.
- `deployment.service.ts` sets
  `settings.runtimeRunnerOptions.placement.allowCrossRegionFailover = true` when the
  environment policy says so. The environment is authoritative; a service setting
  cannot enable failover on its own. Full snippet in `B05-region-notes.md` §2e.

### 3.3 Fleet contract / BFF

`packages/contracts/fleet/modules/cluster/index.ts`: add
`regionFailoverDecisionSchema`, `planRegionFailoverInputSchema`,
`regionFailoverPlanResultSchema`, `clusterPlanRegionFailoverContract` and
`clusterListRegionFailoverDecisionsContract`, then add to `clusterContract.router`:

```ts
        planRegionFailover: clusterPlanRegionFailoverContract,
        listRegionFailoverDecisions: clusterListRegionFailoverDecisionsContract,
```

`packages/contracts/bff/modules/fleet.ts`: compose screen-shaped
`fleetPlanRegionFailoverContract` / `fleetRegionFailoverDecisionsContract` from the
fleet schemas (the BFF never re-exports a service namespace). Add both to
`fleetContract`. Full snippet in `B05-region-notes.md` §3.

Fleet module wiring (if the contract is added):

```ts
import { RegionFailoverService } from './services/region-failover.service'

        { provide: RegionFailoverService, useClass: RegionFailoverService.live },
```

The controller is thin: `plan` calls `RegionFailoverService.plan(input)` and returns
the result as-is; `list` calls `.list(environmentId, limit)`.

### 3.4 Cloud region labels

`RegionLabelService` lives in the cluster module but reads `CloudServersStore`, which
`CloudModule` provides. Provide the alias and the service there:

```ts
// apps/api/tier/fleet/src/modules/cloud/cloud.module.ts
import { SwarmCluster, type SwarmClusterShape } from '@deployer/swarm'

import { SwarmClusterPort } from '@/modules/cluster/cluster.ports'
import { RegionLabelService } from '@/modules/cluster/services/region-label.service'

providers: [
    { provide: SwarmClusterPort, useExisting: SwarmCluster },
    { provide: RegionLabelService, useClass: RegionLabelService.live },
]
```

Call `apply()` from `CloudProvisioningService.reconcile()` after the provider rows are
updated; extend the result with `regionLabels: { applied, conflicts, failed }` and add
that field to `CloudReconcileResult` in the fleet contract. Never call `apply()` from a
read procedure. Full snippet in `B05-region-notes.md` §4.

### 3.5 Dashboard

`apps/dashboard/src/domains/fleet/regions-model.ts` is pure. Compose the panel from the
already-fetched fleet nodes:

```tsx
import { regionCoverage } from '@/domains/fleet/regions-model'
import { RegionCoveragePanel } from '@/domains/infra/components/region-coverage-panel'

;<RegionCoveragePanel coverage={regionCoverage(nodes)} />
```

Optional dedicated route (do not add a second nav system): add to
`apps/dashboard/src/lib/nav.ts` (`WORK`), `Globe` is already imported:

```ts
    {
        href: '/fleet/regions',
        label: 'Regions',
        icon: Globe,
        description: 'Region coverage and manual failover decisions',
    },
```

### 3.6 Degraded paths (feature 2)

- No second region / no healthy target: `planCrossRegionFailover` returns a typed
  refusal; `RegionFailoverService` records `status: 'refused'` with the code and still
  returns `executed: false`. Nothing moves a workload.
- Multi-region without `allowCrossRegionFailover`: the deploy fails with
  `RuntimeInvalid` naming the policy.
- Requested region not in the fleet: refusal naming the missing region; no node is
  assumed to exist.
- `RegionLabelService` conflict: the operator-set region is kept and reported; it is
  never overwritten.
- No automatic region failover, no second control plane, no database promotion. The
  manual steps are in [`B05-dr-runbook.md`](./B05-dr-runbook.md).

## 4. Feature 3 — Kubernetes productization

**Integration status: applied in-tree.**

Applied in the B05-owned paths:

- `kubernetes_clusters` (0133) + `kubernetes-cluster.ts`; sealed `token`/`ca_cert`,
  partial unique default, `status` is the last probe result.
- Registry: repository (read models never carry credentials; `credentials(id)` is the
  only query that opens them), `KubernetesClusterRegistry` (`list`, `create`,
  `update`, `remove`, `resolve`, `probe`), and the env/registry merge helper.
- Manifests: Ingress (`networking.k8s.io/v1`) or HTTPRoute
  (`gateway.networking.k8s.io/v1`), PVC (`ReadWriteOnce`, optional
  `storageClassName`), HPA (`autoscaling/v2`, CPU utilization), secret refs via
  `envFrom.secretRef`, `emptyDir` for tmpfs, and `kubernetesRouteUrl`
  (`public` vs `cluster-local`).
- API client: new kinds (`ingresses`, `httproutes`, `persistentvolumeclaims`,
  `horizontalpodautoscalers`), `getVersion`, `getPodLogs`, and `exec` over the v4
  channel WebSocket protocol.
- Runner: PVC-backed storage binding and volume/tmpfs mounts, typed `bind` refusal,
  secret refs, HPA, ingress/gateway, registry selection by `clusterId`, honest
  cluster-local route message, and cleanup that never deletes PVCs.
- `runners.module.ts`: `KubernetesClusterRepository` + `KubernetesClusterRegistry`
  providers (already applied).
- Dashboard: `kubernetes-model.ts` and the presentational
  `kubernetes-clusters-panel.tsx`.

### 4.1 Schema barrel + ownership

`packages/nest/schema/src/global/runtime/index.ts`:

```ts
export * from './kubernetes-cluster'
```

`packages/nest/schema/src/ownership/table-ownership.ts` (runtime block):

```ts
    kubernetes_clusters: 'runtime',
```

### 4.2 Runtime contract + controller

`packages/contracts/runtime/modules/kubernetes-clusters.ts`: cluster CRUD + probe
contract; export it from `packages/contracts/runtime/index.ts` and add
`kubernetesClusters: kubernetesClusterContract` to the runtime router and its type
annotation. Add `'modules/kubernetes-clusters.ts'` to
`packages/contracts/runtime/pkg-build.config.ts` and
`kubernetesClusters: kubernetesClusterContract` to
`apps/api/tier/runtime/src/contract-surface.spec.ts`. Full contract body in
`B05-kubernetes-notes.md` §2.

The controller belongs beside the runners module so its Effect context sees the
registry:

```ts
// apps/api/tier/runtime/src/modules/runners/controllers/kubernetes-clusters.controller.ts
export class KubernetesClustersController {
    @Implement(kubernetesClusterListContract)
    list() {
        return procedure(kubernetesClusterListContract).effect(function* () {
            const registry = yield* KubernetesClusterRegistry
            return yield* registry.list()
        })
    }
    // create/update/remove/probe: yield the registry and call the matching method.
    // `remove` maps the void result to `{ success: true }`.
}
```

Add the controller to `RunnersDomainModule` metadata (`controllers: [...]`); the
registry is already a provider and export.

### 4.3 Runner option schema

`packages/contracts/entities/src/entities/deployment/runtime-runner-options.schema.ts`
— extend `kubernetesAdvancedSchema` with `clusterId` (uuid), `ingress`, `gateway`,
`storage[]`, `storageClass`, `secretRefs[]`, and `autoscaling` (full snippet in
`B05-kubernetes-notes.md` §4). The runner reads them through a local extended type
until this lands; after it lands, delete the local extension.

### 4.4 BFF / dashboard composition + nav

- `packages/contracts/bff/modules/kubernetes.ts`: screen-shaped list/create/update/
  remove/probe, composed from the runtime schemas; export it from
  `packages/contracts/bff/index.ts` and add the namespace to `bffContract`.
- BFF handler calls the runtime client's `kubernetesClusters.*` procedures.
- `apps/dashboard/src/lib/nav.ts`: add under `ADMIN` (`Boxes` is already imported):

```ts
    {
        href: '/settings/kubernetes',
        label: 'Kubernetes',
        icon: Boxes,
        description: 'Clusters the runtime deploys to, and their default',
    },
```

- Route shell: `apps/dashboard/src/app/(app)/settings/kubernetes/page.tsx` owns the
  ORPC query/mutations and passes data/callbacks to `KubernetesClustersPanel`. The
  panel is presentational and does not fetch.

### 4.5 RBAC

Logs and exec need `pods/log` (`get`, `list`) and `pods/exec` (`create`); PVC
`delete` must NOT be granted. The full Role is in `B05-kubernetes-notes.md` §7.

### 4.6 Degraded paths (feature 3)

| Situation                                          | Behaviour                                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| No registry row and no `clusterId`                 | Env BYO path (`KUBERNETES_API_URL`/`KUBERNETES_TOKEN`, or the mounted service-account token)               |
| Missing/disabled `clusterId`                       | Typed `RuntimeNotFound` / `RuntimeInvalid` naming the cluster                                              |
| No ingress host and no `KUBERNETES_ROUTE_BASE_URL` | `svc.cluster.local` URL + explicit "not reachable from the platform ingress" message                       |
| Gateway configured without a host                  | Typed `RuntimeInvalid` (an HTTPRoute without a hostname is a silent non-route)                             |
| No storage class                                   | PVC without `storageClassName`; the cluster default decides; a Pending claim is not reported as bound      |
| `bind` mount                                       | Typed refusal naming source/target                                                                         |
| s3 binding without metadata                        | Typed refusal from `requireObjectStoreBindingMetadata`; no local-volume fallback                           |
| Missing RBAC                                       | The API status/body is surfaced; a probe records `unreachable`                                             |
| HPA with no CPU request                            | Kubernetes cannot compute utilization; the Deployment still runs (cluster limitation, not claimed success) |

## 5. Validation

Targeted commands run after the integration pass (one workspace at a time):

| Command                                                                                                                                                                                                                                                                                            | Result           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `cd packages/nest/schema && bun --bun vitest run src/ownership/table-ownership.spec.ts src/__tests__/global-migrations.spec.ts`                                                                                                                                                                    | 17 tests passed  |
| `cd packages/contracts/entities && bun --bun vitest run src/__tests__/runtime-runner-options.spec.ts`                                                                                                                                                                                              | 4 tests passed   |
| `cd packages/rate-limit && bun --bun vitest run`                                                                                                                                                                                                                                                   | 19 tests passed  |
| `cd apps/api/shared && bun --bun vitest run src/core/modules/database/services/control-plane-leader src/core/modules/supervisors/database/global-db.supervisor.spec.ts`                                                                                                                            | 22 tests passed  |
| `cd packages/docker && bun --bun vitest run src/provisioning/postgres.spec.ts`                                                                                                                                                                                                                     | 22 tests passed  |
| `cd packages/platform-supervisors && bun --bun vitest run src/global-db`                                                                                                                                                                                                                           | 17 tests passed  |
| `cd apps/api/tier/orchestrator && bun --bun vitest run src/modules/provisioning`                                                                                                                                                                                                                   | 32 tests passed  |
| `cd packages/swarm && bun --bun vitest run src/placement`                                                                                                                                                                                                                                          | 25 tests passed  |
| `cd apps/api/tier/fleet && bun --bun vitest run src/modules/cluster/controllers/cluster.controller.spec.ts src/modules/cluster/services/region-failover.service.spec.ts src/modules/cloud/services/cloud-provisioning.service.spec.ts src/authz-declarations.spec.ts src/contract-surface.spec.ts` | 33 tests passed  |
| `cd apps/api/tier/runtime && bun --bun vitest run src/modules/runners/kubernetes`                                                                                                                                                                                                                  | 57 tests passed  |
| `cd apps/api/tier/runtime && bun --bun vitest run src/modules/deployment/services/settings-to-service-config.spec.ts src/modules/deployment/services/deployment-request-resolution.spec.ts src/modules/runners/swarm src/authz-declarations.spec.ts`                                               | 132 tests passed |
| `cd apps/api/tier/bff && bun --bun vitest run src/modules/fleet/services/fleet.service.spec.ts src/modules/fleet/fleet.mappers.spec.ts src/modules/dashboard-routes.spec.ts src/orpc/http-surface.spec.ts`                                                                                         | 50 tests passed  |
| `cd apps/dashboard && bun --bun vitest run src/domains/fleet/kubernetes-model.spec.ts src/domains/fleet/regions-model.spec.ts src/lib/nav.spec.ts`                                                                                                                                                 | 40 tests passed  |
| `bun --bun run type-check` in `packages/{rate-limit,swarm,docker,platform-supervisors,nest-schema,config/env,contracts/entities,contracts/fleet,contracts/runtime,contracts/bff}`                                                                                                                  | no type errors   |
| `bun --bun run type-check` in `apps/api/shared`, `apps/api/tier/orchestrator`, `apps/api/tier/fleet`                                                                                                                                                                                               | no type errors   |

External failures at the final run (not B05 files, not fixed):

- `apps/api/tier/runtime` type-check: **34 errors in 10 files**, all under
  `src/modules/automation/**` (B08/B09 rotation/runbooks). No Kubernetes, placement,
  controller, contract-surface or runner errors remain. The runtime
  `contract-surface.spec` also reports 24 extra `/runbooks/*` and `/secret-rotation/*`
  routes from the same external tree.
- `apps/api/tier/bff` type-check: **12 errors in 6 files**, all under
  `src/modules/{billing,inbox,usage}/**` (external in-flight work). No
  `modules/kubernetes/**`, `modules/fleet/**` or `bff.module.ts` errors;
  `http-surface.spec` passes.
- `apps/dashboard` type-check: **15 errors in 8 files**, all under
  `app/(app)/{inbox,settings/usage}/**` and `domains/usage/**` (external). No errors in
  the new Kubernetes page/hooks, `nav.ts` or `fleet/page.tsx`.
- `bun --bun scripts/check-abort-signal.ts`: all six B05 blocks now use
  `fromAbortable`. The gate currently fails on three blocks in the same untracked
  automation tree (`runbook-executor.service.ts:773` and
  `rotation/targets/{environment-variable,api-key}-rotation.target.ts`), outside B05.
  The B05 conversions cover three baseline sites; the ratchet is intentionally **not**
  regenerated (the user handles `.abort-signal-baseline.json` after B09 lands).

## 6. Out-of-scope / follow-ups

- `packages/swarm/src/placement/node-placement.ts` and
  `packages/swarm/src/index.ts` were edited because the bundle names the planner and a
  new public function must be exported; no other workstream claims them.
- `apps/api/tier/runtime/src/modules/runners/runners.module.ts` gained the registry
  providers (the registry lives beside the Kubernetes runner).
- `makePostgresProvisioner` remains as a compatibility alias that constructs
  `new PostgresProvisioner.live(docker)`; its one consumer
  (`apps/api/tier/orchestrator/src/modules/setup-install/install-job.service.ts`) is
  outside B05. Replace it with the class form when that call site is touched.
- The `.abort-signal-baseline.json` ratchet can shrink by three entries (the blocks
  rewritten with `fromAbortable`); intentionally not regenerated in this pass (the user
  handles it after B09 lands).
- The Kubernetes runner still carries a local extended options type
  (`KubernetesDeploymentOptions & { clusterId?; autoscaling?; … }`). The contract schema
  now declares those fields; remove the local extension when that file is next touched.
- External workstreams still block the full workspace gates: B08/B09
  `src/modules/automation/**` (runtime), BFF `billing/inbox/usage`, and dashboard
  `inbox/usage/billing`. Their exact paths are in §5; none are B05 files.
- No root `package.json`, `bun.lock`, `turbo.json`, compose, Dockerfile or dashboard
  shell file was changed by B05. The new `infra/kubernetes/deployer-runtime-rbac.yaml`
  is an additive manifest, not applied to a cluster.
