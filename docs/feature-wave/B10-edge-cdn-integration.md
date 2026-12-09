# B10 — edge functions, CDN and purge: integration notes

Branch `rewrite-v3`. This file lists every change that could **not** be made inside the
B10-owned paths because the file is shared with the other workstreams, plus the wiring
that connects the feature. Nothing here was applied to the shared files: the snippets
below are the exact edits the integrator must make, in the order given.

- Migration slot owned by B10: **0147 ONLY** —
  `20261210181000_0147_edge_functions_cdn`. It sorts after B09's 0143–0145 and after
  the B01–B09 `0146` range, and is checked by
  `packages/nest/schema/src/__tests__/global-migrations.spec.ts`.
- No B10 edit was made to: `apps/api/tier/runtime/src/app.module.ts`,
  `apps/api/tier/bff/src/bff.module.ts`, `packages/nest/schema/src/global/runtime/index.ts`,
  `packages/nest/schema/src/global/index.ts`,
  `packages/nest/schema/src/ownership/table-ownership.ts`,
  `packages/contracts/runtime/index.ts`, `packages/contracts/bff/index.ts`,
  `apps/dashboard/src/lib/nav.ts`, `apps/dashboard/src/app/(app)/settings/settings-areas.ts`,
  `apps/dashboard/src/app/layout.tsx`, `apps/dashboard/src/components/shell/**`,
  root `package.json` / `bun.lock` / `turbo.json`, `infra/**`, compose/Dockerfiles.
- No dependency was added. Both provider adapters use the global `fetch` and read their
  environment **at call time**.

---

## 1. New tables and ownership

| Table                       | Owner     | Migration | Written by                                  |
| --------------------------- | --------- | --------- | ------------------------------------------- |
| `edge_functions`            | `runtime` | `0147`    | runtime edge-function management procedures |
| `edge_function_versions`    | `runtime` | `0147`    | runtime edge-function repository (snapshot) |
| `edge_function_deployments` | `runtime` | `0147`    | runtime edge-function deploy/rollback path  |
| `cdn_configurations`        | `runtime` | `0147`    | runtime CDN management procedures           |
| `cdn_purges`                | `runtime` | `0147`    | runtime CDN purge path                      |

`edge_functions.env_refs` is `{ key, secretRef }[]` — references only, never a value.
`cdn_configurations.host` names an existing host the **one** ingress publishes; no B10
table creates a route, record or ingress.

The runtime's CDN module **reads** `ingress_lane_publications` (fleet-owned) read-only to
answer "is this host published?". It never writes it. That is the one cross-owner read and
it is why the published-host fact can be honest instead of assumed.

### 1.1 `packages/nest/schema/src/global/runtime/index.ts`

Append after `export * from './runbook'`:

```ts
export * from './edge-function'
export * from './cdn'
```

(`packages/nest/schema/src/global/index.ts` already re-exports `./runtime/index`, so it
needs no edit.)

### 1.2 `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **runtime** section, directly after the B09 `runbook_events: 'runtime',` line:

```ts
    // B10: edge-function definitions, their append-only version snapshots and the
    // deploy/rollback ledger. The runtime is the process that calls the provider.
    edge_functions: 'runtime',
    edge_function_versions: 'runtime',
    edge_function_deployments: 'runtime',
    // B10: CDN cache policy and the purge ledger for hosts the one ingress
    // already publishes. The runtime is the only writer of both tables; the
    // ingress publication ledger stays fleet-owned and is READ only.
    cdn_configurations: 'runtime',
    cdn_purges: 'runtime',
```

### 1.3 Migration order

`0147` creates `edge_functions` before `edge_function_versions` and
`edge_function_deployments` (both FK to it), and `cdn_configurations` before
`cdn_purges`. `projects`/`services` and `ingress_lane_publications` already exist by this
slot. Every object is `IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS`, matching `0143`.

---

## 2. Runtime modules

### 2.1 `apps/api/tier/runtime/src/app.module.ts`

Add imports beside the existing module imports:

```ts
import { CdnModule } from './modules/cdn/cdn.module'
import { EdgeModule } from './modules/edge/edge.module'
```

Add to the `imports` array after `AutomationModule` (the last entry):

```ts
        AutomationModule,
        // B10: edge functions (definition + deploy ledger) and CDN policy/purge.
        // Both read project access through `ProjectCoreModule`; neither builds
        // ingress or adds a queue.
        EdgeModule,
        CdnModule,
```

`EdgeModule` and `CdnModule` each import `DatabaseModule` and `ProjectCoreModule`, bind
`RuntimeDb.live`, and register their repository/service/provider. No other module is
required: the provider ports have live adapters and the CDN read of
`ingress_lane_publications` goes through the shared global database handle.

### 2.2 Provider configuration (environment, not code)

Both are optional. Absent credentials are a **typed refusal**, never an exception:

| Variable                  | Used by                    | Missing behaviour                         |
| ------------------------- | -------------------------- | ----------------------------------------- |
| `EDGE_FUNCTIONS_ENDPOINT` | `EdgeFunctionProviderPort` | `refused/not_configured`, no fetch, 1 row |
| `EDGE_FUNCTIONS_TOKEN`    | `EdgeFunctionProviderPort` | same                                      |
| `CDN_PURGE_ENDPOINT`      | `CdnPurgeProviderPort`     | `refused/not_configured`, no fetch, 1 row |
| `CDN_PURGE_TOKEN`         | `CdnPurgeProviderPort`     | same                                      |

- Edge deploy POST body:
  `{ function: { id, name, slug, organizationId, projectId, serviceId, runtime, route, domain, sourceKind, source, envRefs }, version, action, target: { route, domain, runtime } }`
  with `Authorization: Bearer <token>`. Success requires HTTP 2xx **and** JSON
  `{ ok: true }`; 2xx without it is `failed/invalid_response`; non-2xx is
  `failed/provider_rejected` (status in `detail`); a throw/timeout is
  `failed/provider_unreachable`. One attempt per call, no retries.
- CDN purge POST body: `{ host, kind, targets }` with the same bearer header. Success is
  a 2xx; non-2xx is `failed/provider_rejected`; a throw/timeout is
  `failed/provider_unreachable`.
- Neither adapter ever writes `deployed_version` / marks a purge `purged` on a refusal or
  failure.

### 2.3 Behaviour worth knowing at integration

- **Versions:** create writes version `1` and its snapshot in one transaction. An update
  that changes `runtime`, `route`, `domain`, `sourceKind`, `source` or `envRefs` bumps
  `version` and writes the snapshot; a rename bumps only `row_version`.
- **Deploy** sends the snapshot of the **current** `version`.
- **Rollback** resolves the target version, refuses with `invalid_target` before any
  provider call if the version is newer than the current definition or never had a
  confirmed deploy, then re-sends that snapshot with `action: 'rollback'`.
- **Ledger:** every deploy/rollback attempt — `deployed`, `refused` or `failed` — is one
  `edge_function_deployments` row. `deployed_version`/`deployed_at` advance only on
  `deployed`.
- **CDN purge** refuses (and persists) `not_configured` when `provider = 'none'` or the
  credentials are absent, and `invalid_target` when the host is not in the active ingress
  publications or that ledger cannot be read. A provider 2xx is the only `purged` row.
- **CDN status** returns `providerConfigured` (both env names present at call time),
  `provider` (`none`/`http`), `publishedHostsKnown` and the union of published hosts and
  configured hosts with `published: true/false`. "Published" means the LIVE selection
  (`selectLiveIngressDocuments`), not every stored lane: a shadowed staging publication
  does not make a host look live. That selection function is reused read-only.

---

## 3. Contracts

### 3.1 `packages/contracts/runtime/index.ts`

Add imports near the other module imports:

```ts
import { edgeFunctionContract } from './modules/edge'
import { cdnContract } from './modules/cdn'
```

Add to the `runtimeContract` **type** after `secretRotation`:

```ts
edgeFunctions: typeof edgeFunctionContract
cdn: typeof cdnContract
```

Add to `oc.router({...})` after `secretRotation: secretRotationContract,`:

```ts
    edgeFunctions: edgeFunctionContract,
    cdn: cdnContract,
```

`packages/contracts/bff/index.ts` already re-exports the runtime modules through
`@deployer/runtime-contracts`, so the runtime barrel edit is what makes
`packages/contracts/bff/modules/{edge,cdn}.ts` resolve from the barrel as well. The BFF
modules themselves import the subpath (`@deployer/runtime-contracts/modules/edge`) so
they work before/after the barrel change.

### 3.2 `packages/contracts/bff/index.ts`

Add imports:

```ts
import { cdnContract } from './modules/cdn'
import { edgeContract } from './modules/edge'
```

Add to `BffContractShape` after `logDrains`:

```ts
edge: typeof edgeContract
cdn: typeof cdnContract
```

Add to `oc.router({...})` after `logDrains: logDrainsContract,`:

```ts
    edge: edgeContract,
    cdn: cdnContract,
```

Add to the re-export block after `export * from './modules/log-drains'`:

```ts
export * from './modules/edge'
export * from './modules/cdn'
```

Keep the names as imported: `edgeContract` is the runtime's flat
`edgeFunctionContract` router re-exported under the screen's namespace; `cdnContract` is
the runtime's CDN router. The dashboard's local clients bind them directly, so no
dashboard barrel edit is required.

---

## 4. BFF modules

### 4.1 `apps/api/tier/bff/src/bff.module.ts`

Add imports beside `LogDrainsModule`:

```ts
import { CdnModule } from './modules/cdn/cdn.module'
import { EdgeModule } from './modules/edge/edge.module'
```

Add to the `imports` array beside `LogDrainsModule` (in the screens block):

```ts
        LogDrainsModule,
        // B10: `/edge` — edge functions and CDN policy. Both forward to the
        // runtime, which re-checks the platform role and project access.
        EdgeModule,
        CdnModule,
```

The BFF controllers use the module contracts directly
(`@deployer/bff-contracts/modules/edge` and `.../cdn`), so registering the modules is
enough; the contract barrel edit in §3.2 only adds the app-wide client namespace.

---

## 5. Dashboard

### 5.1 Nav entry (`apps/dashboard/src/lib/nav.ts`)

`Globe` is already imported. Add this item to `WORK`, directly after the
`/releases` item (`Deployments`):

```ts
    {
        href: '/edge',
        label: 'Edge',
        icon: Globe,
        description: 'Edge functions, deploys and CDN cache policy',
    },
```

Worker C owns the translation pass over the nav; this object is the English source.

### 5.2 Client contracts (deliberate)

`apps/dashboard/src/domains/{edge,cdn}/client.ts` bind
`@deployer/bff-contracts/modules/{edge,cdn}` through `OpenAPILink` +
`browserApiOrigin()` + `credentials: 'include'` and `createTanstackQueryUtils`. The
shared app barrel (`apps/dashboard/src/lib/orpc/app-contract.ts`) is **not** edited in
this bundle, exactly like `billing` and `notifications` shipped: the subpath export is
already part of `@deployer/bff-contracts`. Once the BFF barrel from §3.2 is wired, the
same screens may switch to `orpc.edge` / `orpc.cdn` without changing a procedure shape.

### 5.3 `/edge`

`apps/dashboard/src/app/(app)/edge/page.tsx` has two sections:

- **Edge functions** — list (name/project/runtime/route/domain/version/deployed/state),
  create/edit sheet, a deploy/rollback panel with a typed-result alert, the version list
  used as the rollback picker (the deployed set comes from the deployment ledger), and
  the deployment ledger. `refused` renders as
  "Not sent" with an idle tone; `failed` renders as "Failed" with a fault tone.
- **CDN** — list (host/provider/default TTL/rule count/published/state), create/edit sheet
  with cache-rule rows, a purge dialog (all/path/tag + targets) that keeps the result on
  screen, and the purge ledger. `provider: 'none'` renders "Declarative"; missing
  credentials render "No credentials"; neither ever renders a live "active" mark.
- Project/service pickers come from `useTree()`; they are not a second project API.

`error.tsx` and `loading.tsx` follow the settings pattern. No i18n import was added; the
strings are English.

---

## 6. Degraded paths (explicit)

| Condition                                               | What happens                                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| No `EDGE_FUNCTIONS_ENDPOINT`/`TOKEN`                    | Deploy/rollback persist one `refused/not_configured` row; `deployed_version` is untouched; the UI says "not sent". No fetch is made. |
| Edge endpoint configured but 2xx without `{ ok: true }` | `failed/invalid_response`; nothing marked deployed.                                                                                  |
| Edge endpoint non-2xx                                   | `failed/provider_rejected` with `statusCode`; nothing marked deployed.                                                               |
| Edge endpoint unreachable/timeout                       | `failed/provider_unreachable`; nothing marked deployed. One attempt, no retry.                                                       |
| No `CDN_PURGE_ENDPOINT`/`TOKEN`                         | Purge persists `refused/not_configured`; UI says "not sent".                                                                         |
| CDN config `provider = 'none'`                          | Declarative: stored, purge refused as `not_configured`, never shown active.                                                          |
| Host not in `ingress_lane_publications`                 | Configuration is stored with `hostPublished: false`; status/purge refuse with `invalid_target`; UI warns "Host not published".       |
| Ingress publication ledger unreadable                   | `publishedHostsKnown: false`; purges refuse `invalid_target` rather than guessing; UI warns "Publication unknown".                   |
| No BFF contract barrel entry yet                        | The `/edge` clients bind the module contract by subpath; the page works, the app-wide `orpc.edge` namespace does not exist.          |

## 7. Tests and validation

Owned tests:

- Runtime: `edge.rules.spec.ts`, `edge.provider.spec.ts`,
  `services/edge-function.service.spec.ts`, `cdn.rules.spec.ts`,
  `cdn.provider.spec.ts`, `services/cdn.service.spec.ts`.
- BFF: `edge/services/edge.service.spec.ts`, `cdn/services/cdn.service.spec.ts`.
- Dashboard: `domains/edge/model.spec.ts`, `domains/cdn/model.spec.ts`.

They cover the cache-rule rules, the provider adapters with a stub `fetch` (2xx+ok,
2xx-without-ok, 500, throw, missing env/no fetch), rollback target validation, and that a
refusal/failure leaves `deployed_version` unchanged. No snapshots.
