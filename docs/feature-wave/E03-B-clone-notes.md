# E03-B — environment clone manifest + divergence diff: integration notes

Worker B of bundle E03 (environment control). This file is the ONLY shared
doc this worker owns; the primary applies the snippets below. No shared
file was edited by this worker.

## What shipped (worker-owned files only)

Project tier (owner of the manifest):

- `packages/contracts/project/modules/project/environments/clone-manifest.ts`
  — `projectCloneEnvironmentManifestContract`
  (`POST /{id}/environments/{environmentId}/clone-manifest`), strict body
  `{ name 1..100, kind?, include { variables, secretReferences, services,
config } }` (each flag defaults true), output
  `{ environment, copied { config, variables, secretReferences, services },
skipped [{ kind, name, reason }], warnings[] }`. Also exports
  `projectCloneManifestContract` (one-procedure `oc.router`) for the BFF's
  `effectFor('project', …)` binding.
- `apps/api/tier/project/.../services/environment-clone/`
  `environment-clone.service.ts` (`EnvironmentCloneService`, Effect key
  `project/EnvironmentCloneService`), `environment-clone.errors.ts`
  (`EnvironmentCloneConflict`), `environment-clone-secret-reference.repository.ts`
  (own seam onto `secret_references`: `listByEnvironment`, `listByProject`,
  `create`), plus `environment-clone.service.spec.ts` (10 tests).
- `apps/api/tier/project/.../controllers/environment-clone.controller.ts`
  — one `@Implement`, `requireAuth()` + exactly one
  `accessRequired(({input}) => Project.can('write').on(input.params.id))`.

BFF tier (edge):

- `packages/contracts/bff/modules/environments-clone.ts` —
  `environmentsCloneContract.cloneManifest`,
  `POST /projects/{projectId}/environments/{environmentId}/clone-manifest`;
  output schema imported from the project contract (no second copy).
- `packages/contracts/bff/modules/environments-diff.ts` —
  `environmentsDiffContract.diff`,
  `GET /projects/{projectId}/environments/diff?leftId=&rightId=`;
  output `environmentDiffSchema` (left/right summaries, groups
  `config|variables|secrets|services|links` with counts, `unavailable[]`,
  `generatedAt`).
- `apps/api/tier/bff/src/modules/environment-clone/**` — service forwards
  via `clients.effectFor('project', projectCloneManifestContract)`;
  controller `requireAuth()` + exactly one `accessDelegated`.
- `apps/api/tier/bff/src/modules/environment-diff/**` — service composes
  `getEnvironment` (×2), `listEnvironmentVariables` (×2),
  `listServiceEnvironmentLinks`, `listEnvironments` through
  `effectFor('project', projectContract)`; pure
  `diffEnvironments` in `services/environment-diff.model.ts` with
  `environment-diff.model.spec.ts` (7 tests).

Dashboard:

- `apps/dashboard/src/domains/environments/clone/**` — own
  `OpenAPILink` client (`environmentsCloneContract`), endpoints, hooks
  (`useCloneEnvironment`), models + spec, `environment-clone-panel.tsx`
  (source select, name, four include checkboxes, result view: copied
  counts, warnings, skipped rows verbatim; typed refusal sentence shown,
  no fake success).
- `apps/dashboard/src/domains/environments/diff/**` — own client
  (`environmentsDiffContract`), endpoints, hooks (`useEnvironmentDiff`),
  models + spec, `environment-diff-panel.tsx` (two selects, grouped
  counts/items, secrets as presence/fingerprint only, `unavailable`
  rendered as "not read").
- `apps/dashboard/src/app/(app)/services/[serviceId]/settings/page.tsx` —
  both panels mounted in ONE insertion block after the placement panel;
  `projectId` from the service frame, environments via
  `useServiceEnvironments(serviceId)` inside each panel.

## Clone semantics (exact)

- Admin proof first (`assertProjectAccess(projectId, requester, 'admin')`).
- Refusals BEFORE any write, typed `EnvironmentCloneConflict` whose
  `publicMessage()` always contains the literal code:
    - `environment_clone_source_missing` — source env absent or belongs to
      another project.
    - `environment_clone_name_taken` — pre-check via
      `findEnvironmentNameOrSlugInProject` (name or slug); the DB unique
      error is never relied on.
- Target row: `include.config=true` delegates to
  `ProjectService.cloneEnvironment` (copies name/kind/type/rules/trigger/
  description/domainConfig/deploymentConfig; metadata deliberately null);
  `false` delegates to `ProjectService.createEnvironment` with identity
  only (`name`, `kind ?? source.kind`, `description`). Runtime metadata is
  never copied either way.
- Variables: env-layer rows always when `include.variables`; service-scoped
  rows only when `include.variables && include.services`. Created through
  `EnvironmentVariableStore.create` preserving
  value/isSecret/isDynamic/template/description (+ preview fields).
  Duplicate key in target = skipped row, not a crash. `copied.variables`
  counts real inserts only.
- Secret references: bindings re-inserted pointing at the NEW copied
  variable (matched by source variable id); never a copied value. Skipped
  with reason when the referenced variable was not copied, the source
  binding is dangling, or the name already exists in the project.
- Services: source links (filtered by source environment) upserted into
  the target with same `isEnabled`/`overrides`; skipped when the service
  no longer exists in the project or the target is already linked.
- `skipped[]` names EVERY deliberate omission: a flag-off category emits
  its warning (`"Variables were not copied (include.variables=false)"`,
  etc.) AND one skipped row per omitted variable/binding/link.
- `recordConfigRevision('environment', target.id, requester)` runs after
  all copies (a re-record of an unchanged snapshot is a no-op in the
  ledger).

## Diff semantics (exact)

- Fixed group order `config, variables, secrets, services, links`; items
  name-sorted; every group's `count === items.length` (unit-tested).
- Config compares kind/status/paused/description from the two summaries.
- Variables compares non-secret values (dynamic rows by template);
  secrets compare presence + fingerprint (`hash`, or a non-`env:<id>`
  ref) only — a secret value is never read, compared or carried.
- A secret present on both sides with NO comparable fingerprint is
  reported as `present on both sides; secret material was not compared`
  — never silently equal.
- The two `getEnvironment` reads are primary: if either fails, the
  procedure fails with the owner's refusal (a summary is never
  fabricated). Every later section failure (variables left/right, links,
  environment list) lands in `unavailable` as `{ section, reason }` with
  the real error message, and its groups are OMITTED from `groups`.

## Integration snippets for the primary (exact)

### 1. Project contract export — `packages/contracts/project/modules/project/environments/index.ts`

```ts
export * from './clone'
export * from './clone-manifest'
```

### 2. Project router key — `packages/contracts/project/modules/project/index.ts`

In the `./environments` import block add
`projectCloneEnvironmentManifestContract`, and in the router next to
`cloneEnvironment` add:

```ts
cloneEnvironment: projectCloneEnvironmentContract,
cloneManifest: projectCloneEnvironmentManifestContract,
```

### 3. Project module registration — `apps/api/tier/project/src/modules/project/project.module.ts`

```ts
import { EnvironmentCloneController } from './controllers/environment-clone.controller'
import { EnvironmentCloneSecretReferenceRepository } from './services/environment-clone/environment-clone-secret-reference.repository'
import { EnvironmentCloneService } from './services/environment-clone/environment-clone.service'
```

- `controllers: [ProjectController, GroupAccessController, EnvironmentCloneController]`
- providers add:
  `{ provide: EnvironmentCloneService, useValue: EnvironmentCloneService.live }`,
  `{ provide: EnvironmentCloneSecretReferenceRepository, useValue: EnvironmentCloneSecretReferenceRepository.live }`
- exports add `EnvironmentCloneService` (optional; mirror `ProjectService`).

### 4. BFF contract barrel — `packages/contracts/bff/index.ts`

```ts
import { environmentsCloneContract } from './modules/environments-clone'
import { environmentsDiffContract } from './modules/environments-diff'
```

Add `environmentsClone` / `environmentsDiff` to the
`BffContractShape` type and to the `oc.router({...})` in `bffContract`
(alphabetical neighbours as the surrounding code does). The dashboard
clients already read the wildcard subpaths directly, so this only wires
the published root router (`appContract = bffContract`).

### 5. BFF app module — `apps/api/tier/bff/src/bff.module.ts`

```ts
import { EnvironmentCloneModule } from './modules/environment-clone/environment-clone.module'
import { EnvironmentDiffModule } from './modules/environment-diff/environment-diff.module'
```

Add both to the module `imports` list (alphabetical position, like the
sibling E03 environment-matrix module).

### 6. Dashboard settings mount — already applied by this worker

`apps/dashboard/src/app/(app)/services/[serviceId]/settings/page.tsx`
imports `EnvironmentClonePanel` / `EnvironmentDiffPanel` and mounts them
in one block after `ServicePlacementPanel`, passing
`projectId={service.projectId}` and `serviceId`. No further dashboard
wiring needed.

## Gates run by this worker

- `bun check --no-script <each owned TS file>` from the worktree root:
  zero errors in owned files (both tiers + contracts + dashboard +
  settings page). Remaining errors in the wider graph are pre-existing
  in files this worker must not edit (e.g.
  `project-access.ts` stale `../domain/project.entity` import,
  `manifest-diff.ts` missing `@/modules/service/services/env-secrets`,
  `environment-variable.repository.ts` missing
  `../domain/dynamic-variable-template`), present before this work.
- `cd apps/api/tier/project && bun vitest run src/modules/project/services/environment-clone`
  — 10/10 passed.
- `cd apps/api/tier/bff && bun vitest run src/modules/environment-diff`
  — 7/7 passed.
- `cd apps/dashboard && bun vitest run src/domains/environments/diff src/domains/environments/clone`
  — 9/9 passed.
- `bun fmt <owned files>` — applied (see run log). No root build/turbo run.

Known pre-existing breakage affecting the project spec only: the
config-history import chain
(`config-snapshot.ts → manifest-diff.ts → @/modules/service/services/env-secrets`,
missing) makes the real `recordConfigRevision` un-importable in tests;
the clone spec mocks `@/modules/config-history/record` at the seam
(documented in the spec). Production wiring is unaffected once the
primary registers the providers above.

## Blockers

None for this feature's owned paths. Until snippets 1–5 land, the new
procedures are unreachable (contracts/clients compile and are wired
end-to-end in code, but not mounted) — by design, no fake surface.
