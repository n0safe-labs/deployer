# E03-C — environment override matrix (Worker C notes)

Status: implemented end to end on the worker's exclusive paths. No commits made.
No new table, no migration. Shared files are NOT edited here; exact wiring
snippets for the primary are at the bottom.

## Storage model actually used (no new table)

- **Variables — project default:** `projects.settings.defaultEnvironmentVariables`
  (`Record<string,string>`), written whole-map via `ProjectStore.patchSettings`
  (shallow JSONB merge, so the full merged map is sent).
- **Variables — per-environment override:** the environment-layer row in
  `environment_variables` (`environmentId` = env, `serviceId IS NULL`), via
  `EnvironmentVariableStore.findByEnvironment(envId, null)` / `create` /
  `update` / `delete`. Values are encrypted by the schema codec exactly like
  the variables editor's rows — this service exposes and writes that same
  store, never a copy.
- **Replicas — project default:** new `projects.settings.defaultReplicas`
  `{min,max}` (one settings-type field added in
  `packages/schema/src/global/project/deployment.ts`).
- **Replicas — per-environment override:**
  `projects.settings.environments.<environmentName>.replicas` `{min,max}`;
  `{}` (or absent) means inherit. Writes read the current environments map and
  patch back the full merged map (patchSettings is a shallow merge).

## Inheritance / override / clear semantics

- View row per variable key in defaults ∪ any env-layer rows (sorted by key),
  plus one `replicas` row (`key: 'replicas'`), last.
- `inherited` = no env row (variable) / no-or-`{}` replicas bounds. `stored`
  states an override exists. Effective value = override else default.
- `setDefault` writes the owner scope (variables map merge / defaultReplicas).
- `setOverride` creates or updates the env-layer row (update patches `value`
  only — `isSecret`/`isDynamic`/`template`/`description` preserved; a newly
  created row is non-secret, secrecy stays with the variables editor) or the
  env's replicas entry. Returns the refreshed view.
- `clearOverride` deletes the env row / writes replicas `{}` → inherit.
- Secrets: cell `value: null`, `effectiveDisplay: '***'`, `stored: true`
  (secret = row flag, or credential-shaped unmarked value via `scanSecrets`,
  mirroring the env-var read model). Project defaults stay visible — they are
  the non-secret layer in the existing resolver. The mask sentinel / empty
  secret writes are refused.
- Unset `defaultReplicas` displays as the fallback `{min:1,max:1}` (the
  environment-rules default) until written.
- Access: the canonical `assertProjectAccess` (`services/project-access.ts`)
  — `read` for the view, `manage` for writes; it returns the project row,
  reused for the current settings. One `accessRequired` middleware per
  procedure in the controller; BFF delegates.

## Typed refusal codes (each in `publicData.code` AND the public message)

- `environment_override_environment_mismatch` — env not in this project.
- `environment_override_key_not_inherited` — variable key absent from defaults.
- `environment_override_replica_range_invalid` — not `0 <= min <= max <= 100` ints.
- `environment_override_value_kind_mismatch` — value shape vs `kind`, or replicas
  key ≠ `'replicas'`.
- `environment_override_key_invalid` — breaks `[A-Za-z_][A-Za-z0-9_]*` grammar.
- `environment_override_secret_value_invalid` — mask sentinel / empty secret write.

Contract bodies: `setDefault {key,kind,value}`; `setOverride
{environmentId,key,value}` and `clearOverride {environmentId,key}` with
OPTIONAL `kind` (inferred from value/key when omitted, so the documented
bodies stay valid). Replicas range cross-check lives in the service (typed
code), contract carries int 0..100 per bound.

## Runtime-resolution statement

- Variables: `resolveEnvironmentVariables`
  (`domain/environment-variable-resolution`) applies project defaults <
  environment rows < service — the matrix writes the first two layers it reads.
- Replicas: runtime configuration accessor `toReplicaBounds`
  (`apps/api/shared/.../runtime-configuration-accessor.service.ts`) reads
  `settings.environments.<env>.replicas`; Worker A's `defaultReplicas`
  fallback completes it. Not edited here, per task.

## Files (worker-exclusive only)

- `packages/schema/src/global/project/deployment.ts` — ONLY `defaultReplicas?` line (applied).
- `packages/contracts/project/modules/project/environments/matrix.ts` (new)
- `apps/api/tier/project/src/modules/project/services/environment-matrix/{environment-matrix.service.ts, environment-matrix.errors.ts, environment-matrix.service.spec.ts}` (new)
- `apps/api/tier/project/src/modules/project/controllers/environment-matrix.controller.ts` (new)
- `packages/contracts/bff/modules/environments-matrix.ts` (new)
- `apps/api/tier/bff/src/modules/environment-matrix/{environment-matrix.module.ts, controllers/environment-matrix.controller.ts, services/environment-matrix.service.ts, services/environment-matrix.service.spec.ts}` (new)
- `apps/dashboard/src/domains/environments/matrix/{client.ts, endpoints.ts, invalidations.ts, model.ts, model.spec.ts, hooks.ts, components/environment-matrix-panel.tsx}` (new)
- `apps/dashboard/src/app/(app)/services/[serviceId]/variables/page.tsx` — mount block only (applied).

## Gates (exact results)

- `bun fmt <owned files>` — formatted, clean.
- `bun check --no-script <each owned TS file>` (worktree root): **0 errors in
  owned files**. Remaining 8–9 errors are pre-existing in
  `repositories/project.repository.ts` (pausedAt/pausedBy), `project.repository.types.ts`,
  `environment-variable.repository.ts` — parallel work, not touched here.
- `cd apps/api/tier/project && bun vitest run src/modules/project/services/environment-matrix`
  → **12 passed**.
- `cd apps/api/tier/bff && bun vitest run src/modules/environment-matrix`
  → **2 passed**.
- `cd apps/dashboard && bun vitest run src/domains/environments/matrix`
  → **10 passed** (pure model only; no browser tests).
- No root `build:types`/turbo run. Note: sibling env-var spec currently fails
  collection on pre-existing broken relative imports (`../domain/...`) —
  unrelated to this bundle's files.

## Integration snippets for the primary

### 1. `packages/schema/src/global/project/deployment.ts` (already applied by Worker C)

In the `projects.settings` JSONB type, after `defaultEnvironmentVariables`:

```ts
defaultReplicas?: { min: number; max: number }
```

### 2. `packages/contracts/project/modules/project/environments/index.ts`

```ts
export * from './matrix'
```

### 3. `packages/contracts/project/modules/project/index.ts`

Import (beside the `./environments` import):

```ts
import {
    projectClearEnvironmentMatrixOverrideContract,
    projectGetEnvironmentMatrixContract,
    projectSetEnvironmentMatrixDefaultContract,
    projectSetEnvironmentMatrixOverrideContract,
} from './environments'
```

Router keys (beside `cloneEnvironment`):

```ts
getEnvironmentMatrix: projectGetEnvironmentMatrixContract,
setEnvironmentMatrixDefault: projectSetEnvironmentMatrixDefaultContract,
setEnvironmentMatrixOverride: projectSetEnvironmentMatrixOverrideContract,
clearEnvironmentMatrixOverride: projectClearEnvironmentMatrixOverrideContract,
```

### 4. `apps/api/tier/project/src/modules/project/project.module.ts`

Imports:

```ts
import { EnvironmentMatrixController } from './controllers/environment-matrix.controller'
import { EnvironmentMatrixService } from './services/environment-matrix/environment-matrix.service'
```

`controllers: [ProjectController, GroupAccessController]` → add
`EnvironmentMatrixController`. Providers: add

```ts
{ provide: EnvironmentMatrixService, useValue: EnvironmentMatrixService.live },
```

### 5. `packages/contracts/bff/index.ts`

```ts
import { bffEnvironmentsMatrixContract } from './modules/environments-matrix'
```

Shape entry: `environmentsMatrix: typeof bffEnvironmentsMatrixContract`
Router entry: `environmentsMatrix: bffEnvironmentsMatrixContract,`
Barrel: `export * from './modules/environments-matrix'`

### 6. `apps/api/tier/bff/src/bff.module.ts`

```ts
import { EnvironmentMatrixModule } from './modules/environment-matrix/environment-matrix.module'
```

Add `EnvironmentMatrixModule,` to `imports` (screens section).

### 7. Dashboard mount (already applied by Worker C)

`apps/dashboard/src/app/(app)/services/[serviceId]/variables/page.tsx` renders
`<EnvironmentMatrixPanel projectId={projectId} environments={environments.data?.environments ?? []} />`
below `VariablesView`, using `useServiceRoute().projectId` and
`useServiceEnvironments(serviceId)`. The domain owns its client
(`domains/environments/matrix/client.ts`, OpenAPILink on the BFF subpath), so
no central-orpc wiring is needed for the panel to work once 5+6 land.
Access-ledger rows for the two new controllers (one `accessRequired` /
`accessDelegated` each) are the primary's to add.

## Blockers

None on owned paths. Assumed: Worker A adds the `defaultReplicas` fallback in
the runtime accessor (this feature's writes already produce the stored shape
it reads).
