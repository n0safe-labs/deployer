# E03 — environment control: integration

Bundle E03 in the worktree `/Users/mathis/.local/share/opencode/worktree/dwave`
(branch `dwave`). Nothing here was committed or pushed. Workers edited only
their announced paths; every shared-file line the primary must add is below.

**Status: implemented and wired in this worktree.** The three features run
against real stored state and their own tests pass. The project contract/router,
project module, BFF contract barrel and BFF module registration were applied by
the manager during reconciliation (§5–§8 are kept as the exact record). The BFF
`http-surface` guard is green: all nine environment routes are real console
procedures declared in the contract — **none** was added to
`NON_CONTRACT_ROUTES`. Two items remain outside the bundle: the runtime
scale-preview contract enum (§9) and the schema/contract dist rebuild (§8).
Until §9 lands, previewing a scale of a paused environment degrades to a
contract-validation error; applying the scale already refuses correctly.

## 0. Tables, slots, and shared state

| Item                  | Value                                                                                                                                                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration slot used   | **0215** — `20261215002200_0215_environment_pause_state`                                                                                                                                                                            |
| Slots 0216–0217       | **Unused.** No fabricated schema was added for clone/diff/matrix; both reuse existing tables/settings. The primary may leave them to later bundles or renumber.                                                                     |
| Tables added          | None.                                                                                                                                                                                                                               |
| Tables altered        | `environments` — `paused_at`, `paused_by`, `paused_status`; FK `paused_by → user(id) ON DELETE SET NULL`; check `environments_active_paused_at_check`; matching declaration in `packages/schema/src/global/project/environment.ts`. |
| Settings used         | `projects.settings.defaultReplicas` (new optional key `{min,max}`); `projects.settings.environments.<env>.replicas` (existing, runtime-read); `projects.settings.defaultEnvironmentVariables` (existing).                           |
| New tables by feature | clone: none (uses `environment_variables`, `secret_references`, `service_environments`); diff: none; matrix: none.                                                                                                                  |
| `table-ownership.ts`  | **No change.** No new table.                                                                                                                                                                                                        |
| Access ledger         | **No change**; `bun check:access-requirements` is green with the new controllers (one access middleware each).                                                                                                                      |

## 1. Environment pause / resume

**Real behaviour**

- `environments.is_active` remains the deploy authority. Pausing sets it false
  and writes `paused_at`, `paused_by`, `paused_status`; resume restores the
  captured status and clears the stamp. Running services are untouched.
- Typed refusals: `environment_already_paused` / `environment_not_paused`,
  carried in the public message of `EnvironmentStateConflict` (the wire only
  carries `message`; same convention as the declarative `EnvironmentPaused`).
- Deploy gate: existing trigger policy/declarative/deployment gates already
  refuse `is_active = false` (`environment_inactive` / `environment_paused`).
- Scale gate: guardrail fact `environmentActive`; preview code
  `environment_paused`; apply throws `DeploymentRefused` with the existing
  typed code `environment_inactive` and a reason containing the name and the
  literal `environment_paused`. Unknown/unreadable pause state is stated and is
  **not** treated as paused. Evaluation runs before replica-bound/quota rules.
- Replica defaults: when `projects.settings.environments.<env>.replicas` is
  missing or `{}`, the scale service fills in
  `projects.settings.defaultReplicas` before calling the shared accessor
  (`withDefaultReplicasFallback`); the accessor itself is untouched.
- Consequence stated before applying, in the confirm dialog and the activity
  detail: “Running services keep serving. New deployments and replica scale
  changes are refused until this environment is resumed.”
- Audit: `recordConfigRevision('environment', …)` **and**
  `ActivityRecorder.record({kind:'environment_paused'|'environment_resumed',
resourceKind:'environment'})` after each write; either failure fails the
  request.
- Visibility: `ServiceEnvironmentPausePanel` mounted on the service overview
  page lists every environment (paused rows stay visible), shows the paused
  mark and offers Pause/Resume behind the consequence dialog. The release sheet
  patch in §10 keeps paused environments visible instead of silently filtering
  them.

**Files** — schema/migration; `packages/contracts/project/.../environments/pause.ts`;
project `controllers/environment-pause.controller.ts`,
`services/environment-pause/**`, pause fields in `project.repository{,.types}.ts`
and `EnvironmentStateConflict` in `domain/project/project.errors.ts`; runtime
`deployment.repository.ts` (`findEnvironmentActiveState`),
`deployment-scale.guardrails.ts`, `deployment-scale.service.ts`,
`deployment-scale-pause.spec.ts`; BFF `contracts/bff/modules/environments-pause.ts`
and `modules/environment-pause/**`; dashboard `domains/environments/pause/**`
and the service overview mount; `docs/feature-wave/E03-A-pause-notes.md`.

## 2. Environment clone with include flags + divergence diff

**Clone (`POST /projects/{id}/environments/{environmentId}/clone-manifest`)**

- Body: `{ name, kind?, include: { variables, secretReferences, services, config } }`,
  every flag defaults true, strict.
- Refusals happen **before any write**:
  `environment_clone_source_missing` (wrong project/missing source),
  `environment_clone_name_taken` (name or slug collision, pre-checked).
- `config=true` copies the environment config through
  `ProjectService.cloneEnvironment` (metadata deliberately not copied);
  `config=false` creates identity only through `ProjectService.createEnvironment`.
- Variables: env-layer rows always when `variables`; service-scoped rows only
  when `variables && services`; created through the sealed
  `EnvironmentVariableStore` (value re-encrypted, no copy of runtime metadata).
- Secret references: bindings re-inserted pointing at the **new** copied
  variable; never a copied value. Dangling/uncopied/name-taken bindings are
  skipped with a reason.
- Services: source `service_environments` links copied to the target with the
  same `isEnabled`/`overrides`; missing service or existing link is skipped.
- Output: `copied {config,variables,secretReferences,services}` counts are real
  inserts; `skipped[]` names every omission; `warnings[]` names every category
  switched off. `recordConfigRevision` after the copies.

**Diff (`GET /projects/{projectId}/environments/diff?leftId=&rightId=`)**

- Groups in fixed order `config, variables, secrets, services, links`; each
  group `count === items.length` and items are name-sorted.
- Config compares kind/status/paused/description **and** `rules`, `trigger`,
  `domainConfig`, `deploymentConfig`, `requireApproval` (runtime `metadata`
  excluded), via stable stringify; a field absent on either side emits no item.
- Variables compare non-secret values (dynamic rows by template). Secrets
  compare presence and a named `ref` only; a secret present on both sides with
  no comparable reference is reported as “material was not compared”, never
  equal. No secret value crosses the seam.
- The two `getEnvironment` reads are primary (a summary is never fabricated);
  any other failed read lands in `unavailable[]` with the real reason and its
  groups are omitted, never zeroed.

**Files** — contracts `environments/clone-manifest.ts`,
`bff/modules/environments-{clone,diff}.ts`; project
`services/environment-clone/**`, `controllers/environment-clone.controller.ts`;
BFF `modules/environment-{clone,diff}/**`; dashboard
`domains/environments/{clone,diff}/**`; settings-page mount;
`docs/feature-wave/E03-B-clone-notes.md` (note: its “diff semantics” section
predates the final config/secret-ref refinement; this document is current).

## 3. Per-environment override matrix

**Storage — no new table**

- Variables: project default `projects.settings.defaultEnvironmentVariables`;
  per-env override = the environment-layer `environment_variables` row
  (`environmentId` = env, `serviceId IS NULL`). This is the same store the
  deployment resolver reads (project < environment < service), so runtime and
  UI resolve the same value.
- Replicas: project default `projects.settings.defaultReplicas` (new optional
  settings key); per-env override =
  `projects.settings.environments.<env>.replicas`; `{}`/absent = inherit.
  Runtime resolution is the configuration accessor’s `toReplicaBounds` plus
  Worker A’s `defaultReplicas` fallback in the scale path.
- View states `inherited` vs `stored` per cell and shows the effective value.
  `setDefault` writes the owner scope, `setOverride` stores, `clearOverride`
  deletes the env row / writes `{}` back to inherit. All writes return the
  refreshed view.
- Typed refusal codes: `environment_override_environment_mismatch`,
  `environment_override_key_not_inherited` (variable not in project defaults),
  `environment_override_replica_range_invalid`,
  `environment_override_value_kind_mismatch`,
  `environment_override_key_invalid`,
  `environment_override_secret_value_invalid`.
- Secrets return `value: null`, `effectiveDisplay: '***'`; the mask sentinel
  and empty secret writes are refused. Project defaults remain the non-secret
  layer the existing resolver already treats as defaults.

**Files** — `packages/schema/src/global/project/deployment.ts` (one settings
field), `contracts/project/.../environments/matrix.ts`, project
`services/environment-matrix/**`, `controllers/environment-matrix.controller.ts`,
BFF `contracts/bff/modules/environments-matrix.ts` + `modules/environment-matrix/**`,
dashboard `domains/environments/matrix/**`, variables-page mount,
`docs/feature-wave/E03-C-matrix-notes.md`.

## 4. Dashboard mounts already applied

- `apps/dashboard/src/app/(app)/services/[serviceId]/page.tsx` —
  `ServiceEnvironmentPausePanel` (pause/resume).
- `.../settings/page.tsx` — `EnvironmentClonePanel` + `EnvironmentDiffPanel`.
- `.../variables/page.tsx` — `EnvironmentMatrixPanel`.
- Each new domain has its own `OpenAPILink` client on its BFF component
  contract subpath (the `domains/search` precedent), so no central `orpc` edit
  is needed for the panels to compile or call their own procedures.

## 5. Project contract exports + router (exact — applied)

`packages/contracts/project/modules/project/environments/index.ts`

```ts
export * from './pause'
export * from './clone-manifest'
export * from './matrix'
```

`packages/contracts/project/modules/project/index.ts` — extend the existing
`import { … } from './environments'` block with:

```ts
import {
    projectCloneEnvironmentManifestContract,
    projectClearEnvironmentMatrixOverrideContract,
    projectGetEnvironmentMatrixContract,
    projectGetEnvironmentPauseStateContract,
    projectPauseEnvironmentContract,
    projectResumeEnvironmentContract,
    projectSetEnvironmentMatrixDefaultContract,
    projectSetEnvironmentMatrixOverrideContract,
} from './environments'
```

Router keys (beside `cloneEnvironment`):

```ts
        cloneManifest: projectCloneEnvironmentManifestContract,
        // pause/resume (E03): is_active authority + pause stamp.
        pauseEnvironment: projectPauseEnvironmentContract,
        resumeEnvironment: projectResumeEnvironmentContract,
        getEnvironmentPauseState: projectGetEnvironmentPauseStateContract,
        // override matrix (E03): one default + per-environment overrides.
        getEnvironmentMatrix: projectGetEnvironmentMatrixContract,
        setEnvironmentMatrixDefault: projectSetEnvironmentMatrixDefaultContract,
        setEnvironmentMatrixOverride: projectSetEnvironmentMatrixOverrideContract,
        clearEnvironmentMatrixOverride: projectClearEnvironmentMatrixOverrideContract,
```

## 6. Project module registration (exact)

`apps/api/tier/project/src/modules/project/project.module.ts`

```ts
import { EnvironmentCloneController } from './controllers/environment-clone.controller'
import { EnvironmentMatrixController } from './controllers/environment-matrix.controller'
import { EnvironmentPauseController } from './controllers/environment-pause.controller'
import { EnvironmentCloneSecretReferenceRepository } from './services/environment-clone/environment-clone-secret-reference.repository'
import { EnvironmentCloneService } from './services/environment-clone/environment-clone.service'
import { EnvironmentMatrixService } from './services/environment-matrix/environment-matrix.service'
import { EnvironmentPauseService } from './services/environment-pause/environment-pause.service'
```

```ts
        controllers: [
            ProjectController,
            GroupAccessController,
            EnvironmentPauseController,
            EnvironmentCloneController,
            EnvironmentMatrixController,
        ],
```

```ts
            {
                provide: EnvironmentPauseService,
                useValue: EnvironmentPauseService.live,
            },
            {
                provide: EnvironmentCloneService,
                useValue: EnvironmentCloneService.live,
            },
            {
                provide: EnvironmentCloneSecretReferenceRepository,
                useValue: EnvironmentCloneSecretReferenceRepository.live,
            },
            {
                provide: EnvironmentMatrixService,
                useValue: EnvironmentMatrixService.live,
            },
```

## 7. BFF contract barrel + BFF root module (exact — applied)

`packages/contracts/bff/index.ts`

```ts
import { environmentsCloneContract } from './modules/environments-clone'
import { environmentsDiffContract } from './modules/environments-diff'
import { bffEnvironmentsMatrixContract } from './modules/environments-matrix'
import { environmentsPauseContract } from './modules/environments-pause'
```

Add to `BffContractShape`:

```ts
environmentsPause: typeof environmentsPauseContract
environmentsClone: typeof environmentsCloneContract
environmentsDiff: typeof environmentsDiffContract
environmentsMatrix: typeof bffEnvironmentsMatrixContract
```

Add to the `bffContract` router:

```ts
    environmentsPause: environmentsPauseContract,
    environmentsClone: environmentsCloneContract,
    environmentsDiff: environmentsDiffContract,
    environmentsMatrix: bffEnvironmentsMatrixContract,
```

Add the matching `export * from './modules/environments-…'` lines.

`apps/api/tier/bff/src/bff.module.ts`

```ts
import { EnvironmentCloneModule } from './modules/environment-clone/environment-clone.module'
import { EnvironmentDiffModule } from './modules/environment-diff/environment-diff.module'
import { EnvironmentMatrixModule } from './modules/environment-matrix/environment-matrix.module'
import { EnvironmentPauseModule } from './modules/environment-pause/environment-pause.module'
```

```ts
        EnvironmentPauseModule,
        EnvironmentCloneModule,
        EnvironmentDiffModule,
        EnvironmentMatrixModule,
```

## 8. Types rebuild (primary heavy gate)

Rebuild dist types for `@deployer/schema` and the contract packages so the
0215 columns and the new wildcard contract subpaths appear in `dist/types`.
Until then the project repository spells the pause field types locally (the
comments in `project.repository{,.types}.ts`); runtime/production code is
unaffected.

## 9. Required out-of-scope edit — runtime scale-preview contract

`packages/contracts/runtime/modules/deployment/scale.ts` (D01-owned; **not**
edited here) — add the one refusal code and optionally the two facts the
runtime now returns:

```ts
export const deploymentScaleRefusalCodeSchema = z.enum([
    'no_successful_deployment',
    'non_swarm_service',
    'environment_paused',
    // …
])
```

Optional, so the preview reports the pause facts instead of stripping them:

```ts
    environmentActive: z.boolean().nullable(),
    environmentActiveReason: z.string().nullable(),
```

Until the enum line lands, scale **apply** is correct today
(`environment_inactive`); the scale **preview** of a paused environment
degrades to a contract-validation error. No other feature depends on it.

## 10. Deploy-surface snippet — release sheet (not edited)

`apps/dashboard/src/app/(app)/releases/_components/new-release-sheet.tsx`
currently filters `environment.active`, which silently hides a paused
environment. Replace the filter and the option map with:

```ts
const environments = envs.data?.environments ?? []
const activeEnvironments = environments.filter(
    (environment) => environment.active
)
const onlyEnvironmentId =
    activeEnvironments.length === 1 ? (activeEnvironments[0]?.id ?? '') : ''
```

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
                            }))}
```

## 11. Gates actually run by the manager (consolidated)

| Command                                                                                 | Result                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun check --no-script` on schema + all six new contract files                          | ✓ 17 files, 3 projects                                                                                                                                                                                                                                                                                                                                                                                    |
| `bun check --no-script` on project controllers/services/errors                          | ✓ 222 files, 2 projects                                                                                                                                                                                                                                                                                                                                                                                   |
| `bun check --no-script` on edited project repositories                                  | ✓ 30 files                                                                                                                                                                                                                                                                                                                                                                                                |
| `bun check --no-script` on all four BFF modules                                         | ✓ 50 files                                                                                                                                                                                                                                                                                                                                                                                                |
| `bun check --no-script` on dashboard domains + three service pages                      | ✓ 522 files, 2 projects                                                                                                                                                                                                                                                                                                                                                                                   |
| `bun check --no-script` on runtime scale/repository files                               | ✗ pre-existing parallel-refactor errors only: 189 in untouched `deployment.service.ts` plus the existing `Context.Service` tag pattern in `deployment-scale-preview.service.ts` / the unchanged class tag in `deployment-scale.service.ts`. The new pause spec was fixed to introduce **zero** tsc errors (`tsc` output filtered for `deployment-scale-pause.spec` → no output). No new production error. |
| `cd apps/api/tier/project && bun vitest run …environment-{pause,clone,matrix}`          | ✓ 3 files, **32 tests**                                                                                                                                                                                                                                                                                                                                                                                   |
| `cd apps/api/tier/bff && bun vitest run …environment-{diff,matrix,clone}`               | ✓ 2 files, **12 tests**                                                                                                                                                                                                                                                                                                                                                                                   |
| `cd apps/dashboard && bun vitest run src/domains/environments`                          | ✓ 4 files, **26 tests**                                                                                                                                                                                                                                                                                                                                                                                   |
| `cd apps/api/tier/runtime && bun vitest run …deployment-scale-{pause,service,preview…}` | ✓ 3 files, **44 tests**                                                                                                                                                                                                                                                                                                                                                                                   |
| `cd packages/schema && bun vitest run src/__tests__/global-migrations.spec.ts`          | ✓ 4 tests                                                                                                                                                                                                                                                                                                                                                                                                 |
| `bun check:access-requirements`                                                         | ✓ green (47 legacy exceptions, none added)                                                                                                                                                                                                                                                                                                                                                                |
| `cd apps/api/tier/bff && bun --bun vitest run src/orpc/http-surface.spec.ts`            | ✓ 3/3 — all nine environment routes are declared; nothing added to `NON_CONTRACT_ROUTES`                                                                                                                                                                                                                                                                                                                  |
| `cd apps/api/tier/project && bun --bun vitest run src/contract-surface.spec.ts`         | 2/3 — E03 routes are absent from **both** lists after switching the three controllers to composed `projectContract.*` members. Remaining failure is 23 non-E03 served/undeclared routes (declarative, D05 activity/comments/watches, four bare `/{id}` CRUD routes); no E03 route remains.                                                                                                                |
| `bun check:contract-implementations`                                                    | ✓ 1,738 procedures across 7 contract packages, every `@Implement`/delegation resolves                                                                                                                                                                                                                                                                                                                     |
| `bun run check:design-tokens`                                                           | ✓ PASS — no new findings; palette literals replaced with `text-fault` / `text-muted-foreground`                                                                                                                                                                                                                                                                                                           |
| `bun fmt --check` on every touched file                                                 | ✓ all Prettier-clean                                                                                                                                                                                                                                                                                                                                                                                      |
| No root `build:types`, no turbo, no commit                                              | —                                                                                                                                                                                                                                                                                                                                                                                                         |

## 12. Degraded paths / blockers

1. **Scale preview of a paused environment** — contract enum missing (§9).
   Apply refuses correctly today.
2. **Dashboard/BFF calls** — §5–§8 are applied; the procedures are reachable
   once migration 0215 is applied and the services restart. No fake success.
3. **Runtime default replicas** — matrix writes
   `settings.environments.<env>.replicas`; the scale service fills
   `defaultReplicas` locally because the shared accessor cannot be edited in
   this bundle.
4. **Project test seam** — the parallel refactor’s broken
   `config-snapshot → manifest-diff → env-secrets` import chain means the pause
   and clone service specs mock `recordConfigRevision`; production wiring is
   unaffected.
5. No other blocker. Shape decisions are documented in the feature notes.

## 13. Commit plan (primary)

| Group                          | Files                                                                                                                                                                                                                                             | Message                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 1. Pause schema + project core | `packages/schema/src/global/project/environment.ts`, `migration 0215`, `packages/contracts/project/.../environments/pause.ts`, project pause controller/service/errors/repository fields                                                          | `feat(project): pause and resume environments with a persisted, audited state`   |
| 2. Clone + diff                | `environments/clone-manifest.ts`, project clone service/controller, BFF clone/diff contracts+modules, dashboard clone/diff domains, settings mount                                                                                                | `feat(environments): clone with include flags and an honest divergence diff`     |
| 3. Override matrix             | `deployment.ts` settings field, `environments/matrix.ts`, project matrix service/controller, BFF matrix contract/module, dashboard matrix domain, variables mount                                                                                 | `feat(environments): per-environment override matrix for variables and replicas` |
| 4. Pause runtime gate          | runtime scale repository/guardrails/service/spec                                                                                                                                                                                                  | `feat(runtime): refuse replica scale in a paused environment`                    |
| 5. Pause dashboard             | dashboard pause domain + service overview mount                                                                                                                                                                                                   | `feat(dashboard): pause and resume an environment from the service page`         |
| 6. Wiring (applied)            | `packages/contracts/project/modules/project/{index.ts,environments/index.ts}`, `apps/api/tier/project/src/modules/project/project.module.ts`, `packages/contracts/bff/index.ts`, `apps/api/tier/bff/src/bff.module.ts` (+ §9 once D01 is settled) | `feat(wiring): register the E03 environment-control surfaces`                    |

The wiring is in the worktree; run the dist rebuild (§8) before the heavy
build so the new wildcard subpaths and the 0215 columns are present in
`dist/types`.
