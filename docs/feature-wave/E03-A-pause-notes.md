# E03-A — environment pause/resume: integration notes for the primary

Worker A, bundle E03 (environment control), worktree `dwave`.
Migration slot **0215** (`20261215002200_0215_environment_pause_state`).

Behaviour: a paused environment refuses new deploys and replica scale
changes with a typed code while running services keep serving. `is_active`
stays the authority; the pause stamp (`paused_at`/`paused_by`/
`paused_status`) is persisted, audited (config revision + activity), and
visible on the service page and (after snippet 5) the deploy surfaces.
The consequence is stated before applying, in the confirm dialog and in
the activity detail:

> Running services keep serving. New deployments and replica scale changes are refused until this environment is resumed.

## What shipped (worker-owned files only)

- Schema: pause columns in `packages/schema/src/global/project/environment.ts`;
  migration 0215 (idempotent `IF NOT EXISTS` columns, conditional FK to
  `user(id)` ON DELETE SET NULL, conditional CHECK
  `NOT is_active OR paused_at IS NULL` — the symmetric direction is unsafe
  on legacy toggle-paused rows, which have `paused_at` null; see the
  migration header).
- `EnvironmentUpdateInput` + `updateEnvironment` writer carry the new
  fields (a bare `isActive: true` through the generic writer also clears
  the stamp, keeping the CHECK invariant through the legacy toggle).
  `transformEnvironment` verified: it spreads the row, so the stamp flows
  through; `pausedAt` arrives as a `Date` and the pause service converts
  it to ISO for the contract. No mapper edit needed (and none made).
- Project contract `environments/pause.ts`: `environmentPauseStateSchema`
  + pause/resume write procedures and a `getState` read (the read the BFF
  `getState` forwards; it returns the same state shape).
- Project service `EnvironmentPauseService` (`admin` access, typed
  `EnvironmentStateConflict` with `environment_already_paused` /
  `environment_not_paused` in the public message), controller with
  `requireAuth()` + exactly one `accessRequired` per procedure
  (`write` for pause/resume, `read` for getState).
- Runtime scale gate: `environment_paused` guardrail fact/code evaluated
  after structural refusals and BEFORE replica-bound refusals; apply maps
  it to the existing `DeploymentRefused` code `environment_inactive` with
  the reason carrying the name and the literal `environment_paused`.
  Unknown environment row ⇒ not paused, stated reason. Replica bounds
  fall back to `projects.settings.defaultReplicas` locally in the scale
  service when the per-env rule is missing/empty (Worker C's defaults;
  the shared accessor is untouched).
- BFF contract + module forwarding to the project tier via
  `clients.effectFor('project', projectEnvironmentPauseContract)`.
- Dashboard `domains/environments/pause/` (own client/endpoints/hooks/
  invalidations/model + tests) and `ServiceEnvironmentPausePanel`
  mounted on the service overview page (one insertion).

## Required primary snippets

### 1. Project environments barrel — `packages/contracts/project/modules/project/environments/index.ts`

```ts
export * from './pause'
```

### 2. Project contract router — `packages/contracts/project/modules/project/index.ts`

Import (beside the other environment imports):

```ts
import {
    projectGetEnvironmentPauseStateContract,
    projectPauseEnvironmentContract,
    projectResumeEnvironmentContract,
} from './environments'
```

Router keys (beside `cloneEnvironment: projectCloneEnvironmentContract,`):

```ts
        // Environment pause/resume (E03): is_active authority + pause stamp.
        pauseEnvironment: projectPauseEnvironmentContract,
        resumeEnvironment: projectResumeEnvironmentContract,
        getEnvironmentPauseState: projectGetEnvironmentPauseStateContract,
```

### 3. Project module registration — `apps/api/tier/project/src/modules/project/project.module.ts`

Imports (beside the `ProjectController` import, line 47):

```ts
import { EnvironmentPauseController } from './controllers/environment-pause.controller'
import { EnvironmentPauseService } from './services/environment-pause/environment-pause.service'
```

Controllers array: `controllers: [ProjectController, GroupAccessController],`
→ add the controller:

```ts
        controllers: [
            ProjectController,
            GroupAccessController,
            EnvironmentPauseController,
        ],
```

Providers (beside `{ provide: ProjectService, useValue: ProjectService.live },`):

```ts
            {
                provide: EnvironmentPauseService,
                useValue: EnvironmentPauseService.live,
            },
```

### 4. Runtime scale contract enum — `packages/contracts/runtime/modules/deployment/scale.ts` (D01-owned, NOT edited by this worker)

Add one line to `deploymentScaleRefusalCodeSchema`:

```ts
    'environment_paused',
```

Choice made for preview (per the correction): the guardrail/preview code
stays `environment_paused`. Until the line above lands, the scale-preview
procedure's output validation rejects that refusal code — preview of a
paused environment degrades to a validation error rather than a typed
preview, while the apply path already refuses correctly with
`environment_inactive`. Optional follow-up in the same file: add
`environmentActive` / `environmentActiveReason` to
`deploymentScalePreviewOutputSchema` (the runtime result now carries
both; zod strips them until then).

### 5. New-release sheet — `apps/dashboard/src/app/(app)/releases/_components/new-release-sheet.tsx` (NOT edited by this worker)

Keep paused environments visible with a paused label and disabled
selection instead of silently filtering them out. Hunk 1 — stop
filtering, and auto-select only among active environments (currently
lines 202–207):

```ts
    const environments = envs.data?.environments ?? []
    // One active environment is the only possible answer, so it is already chosen.
    const activeEnvironments = environments.filter(
        (environment) => environment.active
    )
    const onlyEnvironmentId =
        activeEnvironments.length === 1
            ? (activeEnvironments[0]?.id ?? '')
            : ''
```

Hunk 2 — label + disable paused options (currently the `options={...}`
map at lines 381–390):

```ts
                            options={environments.map((environment) => ({
                                value: environment.id,
                                label: environment.active
                                    ? environment.name
                                    : `${environment.name} — paused`,
                                disabled: !environment.active,
                                ...(environment.active
                                    ? {}
                                    : {
                                          description:
                                              'Paused: new deployments and replica scale changes are refused',
                                      }),
                                ...(environment.requireApproval
                                    ? {
                                          description:
                                              'Needs approval before it goes live',
                                      }
                                    : {}),
                            }))}
```

### 6. BFF barrel — `packages/contracts/bff/index.ts`

Import (alphabetical beside the other module imports):

```ts
import { environmentsPauseContract } from './modules/environments-pause'
```

Type member (beside `search: typeof searchContract`, line 139):

```ts
    environmentsPause: typeof environmentsPauseContract
```

Router member (beside `search: searchContract,`, line 211):

```ts
    environmentsPause: environmentsPauseContract,
```

And the closing re-export: `export * from './modules/environments-pause'`

### 7. BFF root module — `apps/api/tier/bff/src/bff.module.ts`

Import (beside the `SearchModule` import):

```ts
import { EnvironmentPauseModule } from './modules/environment-pause/environment-pause.module'
```

Imports array (beside `SearchModule,`):

```ts
        EnvironmentPauseModule,
```

### 8. Schema/contract types rebuild (primary's heavy gate)

Rebuild dist types for `@deployer/schema` and the contract packages so
the 0215 columns and the two new contract modules appear in
`dist/types` wildcard subpaths. Until then the project repository layer
spells the pause field types out locally (see the comments in
`project.repository.ts` / `project.repository.types.ts`); the runtime
schema source already carries the columns.

## Degraded paths accepted

- Scale preview of a paused environment: guardrail code
  `environment_paused` until snippet 4 lands (apply is correct today).
- Dashboard pause panel: pause/resume calls travel BFF → project tier;
  both need snippets 1–3 and 6–7 wired before the buttons succeed.
  The panel itself renders states from the existing
  service-environments read, so visibility works as soon as it mounts.
- Deploy refusal itself needs no new code: `is_active = false` is read
  by the existing trigger policy (`environment_inactive`), the
  declarative write gate (`environment_paused`) and the deployment
  resolver's paused guard already in this worktree.

## Verification actually run by this worker

See the E03-A report for exact commands/results. Headline: targeted
vitest green in project (10), runtime scale (44 incl. existing specs),
dashboard model (7); `bun check --no-script` clean on schema/contracts/
project/BFF/dashboard touched files; runtime scale-service files carry
only the pre-existing `deployment.service.ts` cascade errors (189 in
that file from the parallel refactor, same 2 at the scale class tag in
the untouched sibling spec). `bun fmt` applied to all touched files.
No root build/turbo run, no commit.
