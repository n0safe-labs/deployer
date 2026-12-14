# E08 — Node operations: integration

Bundle E08 of the E-wave. Three features on the fleet node surface, all on
stored/engine-reported state:

| Feature                            | Procedure                    | Path                                       |
| ---------------------------------- | ---------------------------- | ------------------------------------------ |
| Editable node labels               | `nodes.setNodeLabels` (POST) | `/nodes/servers/labels`                    |
| Hardware inventory from the engine | `nodes.nodeInventory` (GET)  | `/nodes/servers/inventory?nodeId=`         |
| Static capacity forecast           | `nodes.nodeCapacity` (GET)   | `/nodes/servers/capacity/forecast?nodeId=` |

The fleet service serves all three; the BFF and the node page wiring below is
**applied** in this lane (kept as the record of what was wired and why). Nothing
here touches the D01 node-lifecycle surface: `lifecycle.ts`, `node-drain-state.ts`,
`services/node-lifecycle/**`, `node-lifecycle-dialog.tsx`, `deployment-scale*`
are untouched, and no E08 file imports them.

## Migrations and tables

- **Claimed: `0230`** — `packages/schema/migrations/global/20261215002300_0230_node_labels/migration.sql`
  adds `cluster_nodes.labels jsonb` and `cluster_nodes.labels_updated_at`.
  Declared in `packages/schema/src/global/fleet/cluster.ts`.
- **Released: `0231` and `0232`.** Hardware inventory and the capacity forecast
  add no table and no column: both read what the engine already reports
  (`docker node inspect`, `docker info`, service specs, tasks) plus the
  existing `cluster_nodes` ceilings and `cluster_server_allocations` rows.
  A new table would also require a `table-ownership.ts` edit, which the wave
  forbids. The primary may leave the slots unused.
- No `table-ownership.ts` entry is needed or made.

## Access and authz

Three controllers, exactly one access middleware each; the
`check:access-requirements` ledger is untouched (ratchet still green, no new
legacy entry):

- `NodeLabelsController.setNodeLabels` — `requireAuth()` +
  `accessRequired(Node.can('operate'))` + `requirePlatformRole(['superAdmin','admin','operator'])`.
- `NodeHardwareController.nodeInventory` — `requireAuth()` +
  `accessRequired(Node.can('read'))`.
- `NodeCapacityController.nodeCapacity` — `requireAuth()` +
  `accessRequired(Node.can('read'))`.

## Wiring

All five steps are applied: the fleet module is mounted in `app.module.ts`;
the BFF contract, service and mapper carry the two reads and route label
writes through `nodes.setNodeLabels`; the node page mounts `NodeFactsPanel`.
The diffs below are the record.

### 1. `apps/api/tier/fleet/src/app.module.ts` — mount the module

The module is separate from `FleetModule` so this bundle and D01 never edit the
same provider list. It re-provides `FleetRepository.live` (stateless, one
method per query) over the shared database and binds `SwarmClusterPort` the
same way `FleetModule` does.

```ts
import { NodeOperationsModule } from './modules/fleet/node-operations.module'
```

```ts
        FleetModule,
        // E08: node labels, hardware inventory and the static capacity forecast.
        NodeOperationsModule,
```

### 2. `packages/contracts/bff/modules/fleet.ts` — node detail carries the two reads

Add to the `@deployer/fleet-contracts` import list:

```ts
    fleetNodeCapacityResultSchema,
    fleetNodeHardwareSchema,
```

Extend the detail source enum:

```ts
export const fleetNodeDetailSourceSchema = z.enum([
    'nodes',
    'engine',
    'mesh',
    'tasks',
    'allocation',
    'metrics',
    'hardware',
    'capacity',
])
```

Add to `fleetNodeDetailSchema` (before `notChecked`):

```ts
    /** Hardware facts for the node; null when the read failed and is named in notChecked. */
    hardware: fleetNodeHardwareSchema.nullable(),
    /** Static forecast from stored ceilings/reservations; a typed refusal is carried in the body. */
    capacity: fleetNodeCapacityResultSchema.nullable(),
```

### 3. `apps/api/tier/bff/src/modules/fleet/services/fleet.service.ts` — read both in `node()`

Both are optional sources, like `tasks`/`allocation`/`metrics`: a failure is a
`notChecked` section, never an empty success.

```ts
let metrics: FleetNodeDetail['metrics'] = []
let hardware: FleetNodeDetail['hardware'] = null
let capacity: FleetNodeDetail['capacity'] = null
const windowMinutes = 60
```

```ts
const [taskPage, allocationPage, history, hardwareRead, capacityRead] =
    yield *
    Effect.all(
        [
            // …existing taskPage / allocationPage / history legs unchanged…
            registered
                ? optional(
                      extra,
                      'hardware',
                      nodes.nodeInventory({ nodeId: found.id })
                  )
                : Effect.succeed(null),
            registered
                ? optional(
                      extra,
                      'capacity',
                      nodes.nodeCapacity({ nodeId: found.id })
                  )
                : Effect.succeed(null),
        ] as const,
        { concurrency: 'unbounded' }
    )
```

```ts
hardware = hardwareRead
capacity = capacityRead
```

```ts
            const result: FleetNodeDetail = {
                node: detailNode,
                cluster: core.summary,
                tasks,
                movingTasks,
                allocation,
                metrics,
                hardware,
                capacity,
                metricsWindowMinutes: windowMinutes,
                notChecked: unread<FleetNodeDetail['notChecked'][number]>([
```

### 3b. `apps/api/tier/bff/src/modules/fleet/services/fleet.service.ts` — route label writes through `nodes.setNodeLabels`

`cluster.updateNode` still writes labels with only the loose cluster-contract
validation. Route the label half of a settings save through the new procedure so
the DNS-ish key, the reserved keys and duplicates are enforced server-side; the
BFF's existing error mapping carries the 409/422 to the sheet.

```ts
    updateNode(input: {
        nodeId: string
        platformRole?: 'both' | 'control' | 'worker' | undefined
        ingress?: boolean | undefined
        labels?: Record<string, string | null> | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* FleetClientsPort
            const cluster = clients.effectFor('fleet', clusterContract)
            const nodes = clients.effectFor('fleet', nodesContract)

            // Labels first: this procedure validates the key, the reserved
            // keys and duplicates, and answers from the engine's read-back.
            // A refusal therefore happens before the role/ingress change.
            if (
                input.labels !== undefined &&
                Object.keys(input.labels).length > 0
            ) {
                yield* nodes.setNodeLabels({
                    nodeId: input.nodeId,
                    labels: Object.entries(input.labels).map(
                        ([key, value]) => ({ key, value })
                    ),
                })
            }
            if (
                input.platformRole !== undefined ||
                input.ingress !== undefined
            ) {
                yield* cluster.updateNode({
                    params: { nodeId: input.nodeId },
                    body: {
                        ...(input.platformRole === undefined
                            ? {}
                            : { platformRole: input.platformRole }),
                        ...(input.ingress === undefined
                            ? {}
                            : { ingress: input.ingress }),
                    },
                })
            }
            return { ok: true }
        })
    }
```

The two writes are two engine calls; they cannot be atomic (the engine exposes
one update per node). Labels go first so a refusal never leaves a half-applied
role change. The dashboard parser validates before sending, so the server
refusal is the backstop.

### 4. `apps/api/tier/bff/src/modules/fleet/fleet.mappers.ts` — labels fallback

The engine inventory is the scheduling truth; the new registry column is the
copy to fall back on when the engine inventory could not be read.

```ts
export type RegistryServer = {
    nodeId: string
    // …
    labels?: Record<string, string>
```

```ts
            labels: node?.labels ?? server?.labels ?? {},
```

### 5. `apps/dashboard/src/app/(app)/fleet/nodes/[nodeId]/page.tsx` — mount the panel

Place it after the two-column grid (`Capacity`/`Usage`) and before
`NodeResourcesPanel`. The panel is presentational; it fetches nothing, so no
hook/endpoint/invalidation changes are needed (and the D01-modified
`hooks.ts`/`endpoints.ts`/`invalidations.ts` stay untouched).

```tsx
import { NodeFactsPanel } from '@/domains/fleet/components/node-facts-panel'
```

```tsx
{
    registered && data?.hardware != null && data?.capacity != null ? (
        <NodeFactsPanel
            labels={node.labels}
            hardware={data.hardware}
            capacity={data.capacity}
        />
    ) : null
}

{
    registered ? <NodeResourcesPanel node={node} detail={data} /> : null
}
```

`NodeFactsPanel` mounts one `Panel` ("Hardware and capacity") with three
blocks: hardware facts (unknown → `Unknown` plus the reason), the forecast
arithmetic and largest workload, and the node's labels with the ones placement
matched marked `used by placement`.

The existing `NodeSettingsSheet` already edits labels through
`labelsPatch`/`useUpdateNode`; its text parser now mirrors the server grammar
and refuses reserved keys, duplicate lines, bad keys and over-long values
before the request is sent. `editableLabels(node.labels)` filters the two
reserved engine labels out of the editable text (they stay edited by the
role/ingress controls), so an unchanged node never refuses. This bundle already
made that change in `_node-sheets.tsx` (the file was clean); no page change is
needed for label editing.

## What is measured, and what is unknown

Hardware inventory (`nodes.nodeInventory`) never substitutes a value.

| Field            | Local node (this API's engine is that node)                               | Remote node                                                              |
| ---------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| OS               | `docker info` `OperatingSystem`, else `docker node inspect` `Platform.OS` | `docker node inspect` `Platform.OS`, else unknown                        |
| Architecture     | `docker info` `Architecture`, else `Platform.Architecture`                | `Platform.Architecture`, else unknown                                    |
| CPU count        | `docker info` `NCPU`, else `Resources.NanoCPUs`                           | `Resources.NanoCPUs`, else unknown                                       |
| Memory           | `docker info` `MemTotal`, else `Resources.MemoryBytes`                    | `Resources.MemoryBytes`, else unknown                                    |
| Kernel           | host probe `os.release()`                                                 | unknown — "Only the node's own engine reports its kernel version…"       |
| Container engine | `docker info` `ServerVersion`                                             | unknown — "Only the node's own engine reports its engine version…"       |
| CPU model        | host probe `os.cpus()[0].model`                                           | unknown — "Only the node's own host reports its CPU model…"              |
| Disk total       | host probe `statfs('/')` → `blocks × bsize`                               | unknown — "Only the node's own host can report its total disk capacity…" |

Degraded paths:

- Node not in the swarm (`swarmNodeId === null`): every field unknown with
  "This node has no swarm engine record…", `probedAt: null`.
- `docker node inspect` says the node is gone: every field unknown carrying the
  engine's own message (not a 502).
- Other engine failure: `FleetUpstreamFailed` (bad gateway) naming the call.
- `docker info` fails: treated as remote — the swarm-record fields are still
  returned, the local-only fields carry the probe failure reason.

## Capacity forecast — the arithmetic and its refusals

`reserved` is the sum of **enabled allocations** for the node (the stored
reservation ledger, one writer: the allocation procedures), `ceiling` is
`cluster_nodes.maxCpuMillicores` / `maxMemoryMb`, and `remaining = ceiling −
reserved` (signed; negative = over-committed). "Largest" is the biggest
single-task declared reservation among services the engine says could be
placed here and that do not already run on the node; `afterLargest = remaining
− largest`, `fits = remaining ≥ largest` in both dimensions. Every figure is
returned with the forecast.

Body refusals (typed, never a fabricated number):

- `node-unknown` — no `cluster_nodes` row matches the id.
- `ceiling-unknown` — either ceiling is null; the reason names the missing
  figure. Engine totals are never substituted for the stored ceiling.

`largest: null` (not a refusal — the ceiling/reserved arithmetic is still
returned) with one of:

- "This engine is not an active swarm manager, so it cannot list the services
  that could be placed here."
- "This node has no swarm engine record, so the engine cannot list the services
  that could be placed here."
- "No service that could be placed on this node declares CPU and memory
  reservations, so the largest footprint is unknown."

`note` on every ok forecast states the two subtractions and that it is
**static, not a live prediction**. A constraint the forecast cannot parse
makes a service ineligible (it is not assumed to fit); a service that declares
only one of the two reservations contributes `0` for the undeclared one, which
is what the scheduler reserves.

## Labels — refusal codes

| Situation                                               | Typed error           | HTTP family |
| ------------------------------------------------------- | --------------------- | ----------- |
| Node not in the registry                                | `FleetNotFound`       | 404         |
| Node has no engine record                               | `FleetConflict`       | 409         |
| Reserved key (`deployer.node.role`, `deployer.ingress`) | `FleetConflict`       | 409         |
| Same key twice in one request                           | `FleetConflict`       | 409         |
| Key not DNS-ish / segment > 63 / key > 253              | `FleetInvalid`        | 422         |
| Value > 4096                                            | `FleetInvalid`        | 422         |
| Engine read/write/re-read failed                        | `FleetUpstreamFailed` | 502         |

Write order: resolve registry row → inspect the engine node → validate against
the engine's labels → write with the inspected version → **re-read the engine
and answer from that** → persist the read-back to `cluster_nodes.labels`. A
registry write failure after a successful engine write is logged, not returned:
the engine is the scheduling truth and the write already happened.

The read model: `fleetServerSummarySchema.labels` carries the registry copy
(empty object until a write is recorded); the BFF mapper prefers the engine
inventory and falls back to that copy.

## Degraded / accepted

- The registry label copy can lag the engine between a label write and the
  next inventory sweep. It is a fallback only; the engine is read first.
- Remote hardware fields that only the node's own agent/engine can know stay
  unknown until a future agent inventory report exists. The UI prints the
  reason, not an estimate.
- Capacity is a static ledger forecast: it does not model scheduler spread,
  current task churn or live usage. This is stated on the payload and in the
  panel.
- A settings save writes labels and role/ingress as two engine calls (the
  engine has one update per node). Labels go first, and the dashboard
  pre-validates, so a refused label cannot precede a role change; a role-write
  failure after accepted labels leaves the labels applied.

## Verification run (this worktree)

```
cd packages/schema && bun check --no-script src/global/fleet/cluster.ts
  ✓ No type errors in 3 files
cd packages/schema && bun x vitest run src/__tests__/global-migrations.spec.ts
  ✓ 1 file, 4 tests passed
cd packages/contracts/fleet && bun check --no-script modules/nodes/index.ts
  ✓ No type errors in 5 files
cd apps/api/tier/fleet && bun check --no-script \
  src/modules/fleet/node-operations.module.ts \
  src/modules/fleet/controllers/node-labels.controller.ts \
  src/modules/fleet/controllers/node-hardware.controller.ts \
  src/modules/fleet/controllers/node-capacity.controller.ts \
  src/modules/fleet/services/node-labels/node-labels.service.ts \
  src/modules/fleet/services/node-hardware/node-hardware.service.ts \
  src/modules/fleet/services/node-capacity/node-capacity.service.ts
  ✓ No type errors in 97 files
cd apps/api/tier/fleet && bun x vitest run \
  src/modules/fleet/services/node-labels/node-labels.service.spec.ts \
  src/modules/fleet/services/node-hardware/node-hardware.service.spec.ts \
  src/modules/fleet/services/node-capacity/node-capacity.service.spec.ts
  ✓ 3 files, 35 tests passed
cd apps/api/tier/fleet && bun x vitest run src/modules/fleet/services/fleet/fleet.service.spec.ts
  ✓ 1 file, 31 tests passed (the required `labels` field changed no behaviour)
cd apps/dashboard && bun check --no-script \
  src/domains/fleet/models/label-patch.ts src/domains/fleet/models/label-patch.spec.ts \
  src/domains/fleet/models/node-facts-model.ts src/domains/fleet/models/node-facts-model.spec.ts \
  src/domains/fleet/components/node-facts-panel.tsx
  ✓ No type errors in 79 files
cd apps/dashboard && bun check --no-script \
  src/domains/fleet/models/label-patch.ts src/domains/fleet/models/label-patch.spec.ts \
  'src/app/(app)/fleet/nodes/[nodeId]/_node-sheets.tsx'
  ✓ No type errors in 243 files
cd apps/dashboard && bun x vitest run \
  src/domains/fleet/models/label-patch.spec.ts src/domains/fleet/models/node-facts-model.spec.ts
  ✓ 2 files, 26 tests passed (label-patch now 13 of them, incl. editableLabels)
cd packages/contracts/bff && bun check --no-script modules/fleet.ts
  ✓ No type errors in 1 file
cd apps/api/tier/bff && bun check --no-script \
  src/modules/fleet/services/fleet.service.ts \
  src/modules/fleet/fleet.mappers.ts \
  src/modules/fleet/services/fleet.service.spec.ts
  ✓ No type errors in 25 files
cd apps/api/tier/bff && bun x vitest run \
  src/modules/fleet/services/fleet.service.spec.ts src/modules/fleet/fleet.mappers.spec.ts
  ✓ 2 files, 44 tests passed
cd apps/dashboard && bun check --no-script \
  'src/app/(app)/fleet/nodes/[nodeId]/page.tsx' \
  src/domains/fleet/components/node-facts-panel.tsx
  ✓ No type errors in 265 files
bun --bun scripts/check-access-requirements.ts
  ✓ OK: every served procedure declares exactly one access middleware
bun x prettier --check <all E08 files, incl. the BFF and page edits>
  ✓ All matched files use Prettier code style
```

## Blocker outside this bundle

`apps/api/tier/fleet/src/modules/git-providers/previews/` imports
`../services/preview-lifecycle.service` (and
`./services/preview-lifecycle.service` in `previews.module.ts`) while the file
lives at `services/preview-lifecycle/preview-lifecycle.service.ts`. This is
present at `HEAD`, unrelated to E08, and breaks the fleet app's whole-suite
tests and app-wide type-check:

```
cd apps/api/tier/fleet && bun x vitest run src/contract-surface.spec.ts
Error: Cannot find module '../services/preview-lifecycle.service'
  imported from …/previews/controllers/git-provider-webhooks.controller.ts
```

Consequence: `contract-surface.spec.ts` (the served-vs-contracted route audit)
could not be run for this bundle. The files are outside E08's ownership; do not
let this ship unnoticed.

## OpenAPI snapshot is stale after this wiring (regenerate at the end)

Adding `hardware`/`capacity` to `fleetNodeDetailSchema` changes the generated
BFF OpenAPI document, so
`apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json` must be regenerated with
`bun scripts/generate-openapi.ts` **after** the wave's contracts land. Do not
regenerate it from this worktree as-is: the fresh document currently emits 882
operations against the artifact's 852, because the worktree carries other
bundles' in-flight contracts (E03 environment routes, E05 brief, …).
`openapi.spec.ts` therefore fails on the operation count for reasons outside
E08, and on the document hash for the same reason plus this schema change.
`http-surface.spec.ts` likewise lists nine E03 environment routes as served but
not contracted. Neither failure is caused by the E08 procedures, which add no
route.

## Migration note for the renumber pass

A concurrent bundle (E06) created
`20261215002300_0225_access_review_role_scope` with the same timestamp as
`0230_node_labels`. Directory-name ordering still yields 0225 before 0230
(`_0225_` < `_0230_`), and the primary's renumber makes slot order authoritative
anyway.
