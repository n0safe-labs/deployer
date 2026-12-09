# B05 — multi-region placement and failover: integration notes

Branch `rewrite-v3`. Everything in this file is **not** applied because it lives
in a shared file, a contracts package or a barrel outside the B05 region
workstream. Each block names the exact file and anchor.

Implemented in this workstream:

- `packages/swarm/src/placement/node-placement.ts` — `planRegionPlacement` and
  `planCrossRegionFailover`, plus the optional region fields on
  `PlacementPolicyInput`; `toSwarmPlacement` delegates only when `regions` is
  non-empty.
- `packages/swarm/src/index.ts` — feature-required export of the two planners
  and their types (the bundle named only `node-placement.ts`; the package barrel
  must export a new public function).
- `packages/nest/schema/src/global/fleet/region-failover-decision.ts`,
  migration `0132_region_failover_decisions`,
  `apps/api/tier/fleet/src/modules/cluster/repositories/region-failover-decision.repository.ts`,
  `apps/api/tier/fleet/src/modules/cluster/services/region-failover.service.ts`.
- `apps/api/tier/fleet/src/modules/cluster/services/region-label.policy.ts` and
  `region-label.service.ts`.
- `apps/dashboard/src/domains/fleet/regions-model.ts` and the optional
  `apps/dashboard/src/domains/infra/components/region-coverage-panel.tsx`.

## 1. Schema barrel and table ownership

`packages/nest/schema/src/global/fleet/index.ts` — append the export (the file
is a barrel outside this workstream):

```ts
export * from './region-failover-decision'
```

`packages/nest/schema/src/ownership/table-ownership.ts` — in the fleet block
(next to `cloud_servers`):

```ts
    cloud_servers: 'fleet',
    // B05: the multi-region failover decision ledger. Fleet records plans and
    // refusals; execution is an operator action (docs/feature-wave/B05-dr-runbook.md).
    region_failover_decisions: 'fleet',
```

No `packages/nest/schema/package.json` change is needed: the package's `./*`
wildcard maps the new subpath to `dist/types/global/fleet/region-failover-decision`.

## 2. Runtime call site

### 2a. The sealed runner option

`packages/contracts/entities/src/entities/deployment/runtime-runner-options.schema.ts`
(contracts package, snippet only) — the Zod object currently strips unknown
fields, so these keys must be added or the runtime context never sees them:

```ts
    placement: z
        .object({
            constraints: z.array(z.string().min(1)),
            strategy: z.enum(['spread', 'none']).optional(),
            /** Regions the workload may run in; empty keeps the legacy plan. */
            regions: z.array(z.string().min(1)).optional(),
            /** Multi-region placement is refused unless this is true. */
            allowCrossRegionFailover: z.boolean().optional(),
        })
        .optional(),
```

`apps/api/tier/runtime/src/modules/runners/runtime-runner.interface.ts` — extend
the placement type (around line 160):

```ts
    placement?: {
        readonly constraints: readonly string[]
        readonly strategy?: 'spread' | 'none'
        readonly regions?: readonly string[]
        readonly allowCrossRegionFailover?: boolean
    }
```

### 2b. Settings → builder config

`apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config.ts`
— extend the existing `runtime.placement.*` block (around lines 202–241):

```ts
const regionRows = value('runtime.placement.regions')
const allowCrossRegionFailover = value(
    'runtime.placement.allowCrossRegionFailover'
)
const regions = Array.isArray(regionRows)
    ? regionRows.flatMap((entry) =>
          typeof entry === 'string' && entry.trim() !== '' ? [entry.trim()] : []
      )
    : []
if (
    cleared('runtime.placement.constraints') ||
    cleared('runtime.placement.strategy') ||
    cleared('runtime.placement.regions') ||
    cleared('runtime.placement.allowCrossRegionFailover') ||
    Array.isArray(constraintRows) ||
    Array.isArray(regionRows) ||
    strategy !== undefined ||
    allowCrossRegionFailover !== undefined
) {
    const nextPlacement = {
        constraints,
        ...(strategy === undefined ? {} : { strategy }),
        ...(regions.length === 0 ? {} : { regions }),
        ...(allowCrossRegionFailover === true
            ? { allowCrossRegionFailover: true }
            : {}),
    }
    next.builderConfig = {
        ...(next.builderConfig ?? {}),
        placement:
            constraints.length === 0 &&
            strategy === undefined &&
            regions.length === 0 &&
            allowCrossRegionFailover !== true
                ? undefined
                : nextPlacement,
    }
    if (next.builderConfig.placement === undefined) {
        delete next.builderConfig.placement
    }
}
```

### 2c. Builder config → runtime runner options

`apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts`
— `parsePlacement` (around line 1261) must carry the new keys:

```ts
export function parsePlacement(
    builderConfig: Record<string, unknown> | null
): NonNullable<RuntimeRunnerOptions['placement']> | null {
    const raw = builderConfig?.placement
    if (raw === null || typeof raw !== 'object') return null
    const record = raw as Record<string, unknown>
    const constraints = Array.isArray(record.constraints)
        ? record.constraints.filter(
              (entry): entry is string =>
                  typeof entry === 'string' && entry.trim() !== ''
          )
        : []
    const regions = Array.isArray(record.regions)
        ? record.regions.filter(
              (entry): entry is string =>
                  typeof entry === 'string' && entry.trim() !== ''
          )
        : []
    const strategy =
        record.strategy === 'spread' || record.strategy === 'none'
            ? record.strategy
            : undefined
    const allowCrossRegionFailover = record.allowCrossRegionFailover === true
    if (
        constraints.length === 0 &&
        regions.length === 0 &&
        strategy === undefined &&
        !allowCrossRegionFailover
    ) {
        return null
    }
    return {
        constraints,
        ...(strategy === undefined ? {} : { strategy }),
        ...(regions.length === 0 ? {} : { regions }),
        ...(allowCrossRegionFailover ? { allowCrossRegionFailover: true } : {}),
    }
}
```

### 2d. Placement planning

`apps/api/tier/runtime/src/modules/runners/swarm/swarm-runner.helpers.ts` —
replace `resolvePlacement` (around line 155). The return type gains `refusal`;
the caller decides how to fail.

```ts
import { parsePlacementPolicyLabel, planRegionPlacement } from '@deployer/swarm'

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
        // The sealed deployment manifest does not carry the live fleet, so
        // availability is checked by the fleet planner (and the console), not
        // invented here. Policy and replica coverage are checked here.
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

Keep `toSwarmPlacement` imported from `@deployer/swarm` beside the new import.

`apps/api/tier/runtime/src/modules/runners/swarm/swarm-runtime-runner.service.ts`
— fail the deploy where the placement is resolved (around line 885):

```ts
const placement = resolvePlacement(input)
if (placement.refusal !== undefined) {
    return (
        yield * Effect.fail(new RuntimeInvalid({ reason: placement.refusal }))
    )
}
```

`RuntimeInvalid` is already in `src/core/runtime.errors.ts`; add it to the
service's imports. This is a typed validation failure, not a thrown defect.

### 2e. Environment traffic policy → placement

`packages/contracts/entities/src/entities/project/environments.schema.ts`
already carries `rules.trafficPolicy.allowCrossRegionFailover` (default
`false`), so no schema change is needed there. Read it where the deployment
environment is resolved:

`apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts`
— `resolveEnvironment` (around line 1686) selects `environments.metadata` but
not `environments.rules`. Add:

```ts
const [row] = await db.select({
    id: environments.id,
    name: environments.name,
    type: environments.type,
    kind: environments.kind,
    metadata: environments.metadata,
    rules: environments.rules,
})
// …
return {
    id: row.id,
    name: row.name,
    type: row.type,
    kind: row.kind,
    requireApproval: row.metadata?.requireApproval === true,
    rules: isRecord(row.rules) ? row.rules : null,
}
```

Add `rules: Record<string, unknown> | null` to the method's return type,
`ResolvedEnvironment` in `deployment.service.ts`, and to the local object that
builds it.

`apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts` —
just before the deployment settings are resolved / passed to the runner:

```ts
const allowCrossRegionFailover =
    environment.rules?.trafficPolicy !== undefined &&
    typeof environment.rules.trafficPolicy === 'object' &&
    (environment.rules.trafficPolicy as Record<string, unknown>)
        .allowCrossRegionFailover === true
if (allowCrossRegionFailover) {
    settings = {
        ...settings,
        runtimeRunnerOptions:
            settings.runtimeRunnerOptions === undefined
                ? undefined
                : {
                      ...settings.runtimeRunnerOptions,
                      placement:
                          settings.runtimeRunnerOptions.placement === undefined
                              ? undefined
                              : {
                                    ...settings.runtimeRunnerOptions.placement,
                                    allowCrossRegionFailover: true,
                                },
                  },
    }
}
```

This makes the environment policy authoritative for the deploy: a service
setting cannot enable multi-region failover on its own.

## 3. Fleet contract and BFF composition

`packages/contracts/fleet/modules/cluster/index.ts` — add the schemas and
contracts (the fleet service implements them; the BFF composes its own screens):

```ts
export const regionFailoverDecisionStatusSchema = z.enum([
    'planned',
    'refused',
    'executed',
    'failed',
])

export const regionFailoverDecisionSchema = z.object({
    id: z.string(),
    environmentId: z.string().nullable(),
    projectId: z.string().nullable(),
    fromRegion: z.string(),
    toRegion: z.string().nullable(),
    status: regionFailoverDecisionStatusSchema,
    code: z.string().nullable(),
    reason: z.string().nullable(),
    policy: z.record(z.string(), z.unknown()),
    decidedAt: z.string(),
    createdAt: z.string(),
})

export const planRegionFailoverInputSchema = z.object({
    environmentId: z.uuid().nullable().optional(),
    projectId: z.uuid().nullable().optional(),
    fromRegion: z.string().min(1),
    regions: z.array(z.string().min(1)).min(1),
    allowCrossRegionFailover: z.boolean().optional(),
    availableRegions: z.array(z.string().min(1)).optional(),
    healthyRegions: z.array(z.string().min(1)).optional(),
    replicas: z.number().int().nonnegative().optional(),
})

export const regionFailoverPlanResultSchema = z.object({
    decision: regionFailoverDecisionSchema,
    placement: z.object({
        constraints: z.array(z.string()),
        preferences: z.array(z.object({ spreadDescriptor: z.string() })),
        refusal: z.string().optional(),
        warnings: z.array(z.string()),
    }),
    allowed: z.boolean(),
    executed: z.literal(false),
    runbook: z.string(),
})

const regionFailoverPlanOps = standard.zod(
    regionFailoverPlanResultSchema,
    'regionFailoverPlan'
)
export const clusterPlanRegionFailoverContract = regionFailoverPlanOps
    .create()
    .path('/regions/failover/plan')
    .input((b) => b.body(planRegionFailoverInputSchema))
    .output(regionFailoverPlanResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const regionFailoverDecisionsOps = standard.zod(
    z.array(regionFailoverDecisionSchema),
    'regionFailoverDecisions'
)
export const clusterListRegionFailoverDecisionsContract =
    regionFailoverDecisionsOps
        .list()
        .path('/regions/failover/decisions')
        .input((b) =>
            b.query(
                z.object({
                    environmentId: z.uuid().optional(),
                    limit: z.number().int().min(1).max(200).optional(),
                })
            )
        )
        .output(z.array(regionFailoverDecisionSchema))
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()
```

Add both to `clusterContract.router`:

```ts
        planRegionFailover: clusterPlanRegionFailoverContract,
        listRegionFailoverDecisions: clusterListRegionFailoverDecisionsContract,
```

`packages/contracts/bff/modules/fleet.ts` — compose screen-shaped procedures
(import the schemas/types from `@deployer/fleet-contracts`, as the evacuation
procedures already do). The BFF never re-exports the service namespace:

```ts
import {
    planRegionFailoverInputSchema,
    regionFailoverDecisionSchema,
    regionFailoverPlanResultSchema,
} from '@deployer/fleet-contracts'

export const fleetRegionFailoverDecisionsContract = standard
    .zod(z.array(regionFailoverDecisionSchema), 'fleetRegionFailoverDecisions')
    .list()
    .path('/fleet/regions/failover/decisions')
    .input((b) =>
        b.query(
            z.object({
                environmentId: z.uuid().optional(),
                limit: z.number().int().min(1).max(200).optional(),
            })
        )
    )
    .output(z.array(regionFailoverDecisionSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetPlanRegionFailoverContract = standard
    .zod(regionFailoverPlanResultSchema, 'fleetPlanRegionFailover')
    .create()
    .path('/fleet/regions/failover/plan')
    .input((b) => b.body(planRegionFailoverInputSchema))
    .output(regionFailoverPlanResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
```

Add `regionFailoverDecisions` and `planRegionFailover` to `fleetContract`.

Fleet module wiring for the service (if the contract is added):

```ts
import { RegionFailoverService } from './services/region-failover.service'
// …
        {
            provide: RegionFailoverService,
            useClass: RegionFailoverService.live,
        },
```

The controller method is thin: `planRegionFailover` calls
`RegionFailoverService.plan(input)` and returns the result as-is;
`listRegionFailoverDecisions` calls `.list(environmentId, limit)`.

## 4. Cloud region labels wiring

`RegionLabelService` is implemented in the cluster module's service folder but
reads `CloudServersStore`, which is provided by `CloudModule`. The clean wiring
is to provide the port alias and the service in `CloudModule` (both snippets
only):

```ts
// apps/api/tier/fleet/src/modules/cloud/cloud.module.ts
import { SwarmCluster, type SwarmClusterShape } from '@deployer/swarm'

import { SwarmClusterPort } from '@/modules/cluster/cluster.ports'
import { RegionLabelService } from '@/modules/cluster/services/region-label.service'

providers: [
    // `RegionLabelService` yields the cluster port, which is a plain alias here.
    { provide: SwarmClusterPort, useExisting: SwarmCluster },
    { provide: RegionLabelService, useClass: RegionLabelService.live },
]
```

`apps/api/tier/fleet/src/modules/cloud/services/cloud-provisioning.service.ts` —
call it from `reconcile()` after the provider rows are updated (around line
643), and extend the result with the label outcome:

```ts
const labels = yield * RegionLabelService
const labelResult = yield * labels.apply()
const current = yield * servers.list()
return {
    checked,
    updated,
    unowned,
    failures,
    regionLabels: {
        applied: labelResult.applied.length,
        conflicts: labelResult.conflicts.length,
        failed: labelResult.failed.length,
    },
    servers: current.map((row) =>
        toServerView(row, accountById.get(row.accountId)?.label ?? 'unknown')
    ),
} satisfies CloudReconcileResult
```

Add `RegionLabelService` to `CloudProvisioningRequirements`, and add
`regionLabels` to `CloudReconcileResult` in `packages/contracts/fleet/modules/cloud`
(contracts package, snippet only). The count fields are objective: `conflicts`
and `failed` are reported, never hidden. A conflict means the node keeps its
operator-set region; a failed update is retried on the next reconcile because
the next plan sees the same empty label.

Do not call `apply()` from a read procedure: it writes node labels, and a GET
must stay a read. A manual "label regions" action is a `create` procedure that
calls the same method.

## 5. Dashboard nav/shell

The panel takes data as a prop and does not fetch, so it composes with the
existing Fleet read. In `apps/dashboard/src/app/(app)/fleet/page.tsx`:

```tsx
import { regionCoverage } from '@/domains/fleet/regions-model'
import { RegionCoveragePanel } from '@/domains/infra/components/region-coverage-panel'

// inside the component, using the already-fetched `nodes`
;<RegionCoveragePanel coverage={regionCoverage(nodes)} />
```

If the team prefers a dedicated route instead of a Fleet-page section, add it
to `apps/dashboard/src/lib/nav.ts` (`WORK`), and render the same panel from the
route. Do not add a second nav system:

```ts
    {
        href: '/fleet/regions',
        label: 'Regions',
        icon: Globe,
        description: 'Region coverage and manual failover decisions',
    },
```

`Globe` is already imported in `nav.ts`.

## 6. Honest refusals

- The runtime fails the deploy with `RuntimeInvalid` when
  `planRegionPlacement` returns a `refusal` (multi-region without failover, or
  one region outside the fleet's reported regions).
- `RegionFailoverService.plan` records `status: 'refused'` with
  `placement-refused`, `policy-disabled`, `no-second-region`,
  `no-healthy-target` or `unknown-source`, and still returns
  `executed: false`.
- `RegionLabelService` reports a non-empty operator region as a conflict and
  skips the write; it never overwrites the label.
- No code in this workstream moves a workload, promotes a database or claims a
  second control plane. The manual steps are in
  [`B05-dr-runbook.md`](./B05-dr-runbook.md).
