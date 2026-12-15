# C07 — Declarative configuration: integration record

Status: **implemented per slice; integration partially applied by primary.**
All C07-owned validation gates pass their targeted tests and show zero errors
in C07-owned files. Three runtime/integration items remain pending (svc-project
module wiring, the runtime `secret://deployer/` provider, and the phantom-id
contract fix) — see Blockers. Docker was down for the whole pass: no
migrations were run and no boot/DB test was possible.

## Scope

C07 delivers declarative `deployer.yaml` management end to end, in three
features:

1. **Backend + BFF (owner feature).** Server-side plan/apply/drift/history
   against live state with typed diagnostics and secret refs (name/ref/hash/
   present only — never a value), a durable plan/apply history, a secret
   registry, an environment variable matrix (preview/save/copy with a stable
   shape hash), and environment lifecycle actions (clone, pause; promote and
   the cross-project environment list are composed at the BFF). Apply is
   idempotent and ordered and refuses a stale `expectedPlanHash` (typed
   `ProjectConflict`, recorded as a `refused` history row); removal is a
   delete-candidate, never a delete.
2. **CLI.** `deployer plan|apply|drift|history` (a new parent command, so the
   existing top-level client-side `plan`/`apply` flow is untouched): local
   YAML parse with typed diagnostics before any network call, project
   resolution by UUID or exact name, apply plans first and confirms unless
   `--yes` or `--plan-hash` is given, stale hash surfaced as `PLAN_STALE`.
3. **Dashboard.** Settings → Environments screen: declared environments, the
   variable matrix, secret bindings (names/refs/hashes only), drift, and
   environment actions (clone/pause/promote).

### Per-slice file lists

- **Contracts — project** (`packages/contracts/project/modules/declarative/`):
  `plan.ts`, `apply.ts`, `drift.ts`, `history.ts`, `secrets.ts`, `matrix.ts`,
  `environments.ts`, `schemas.ts`, `diagnostics.ts`, `model.ts`, `index.ts`,
  `declarative.spec.ts`.
- **Contracts — BFF** (`packages/contracts/bff/modules/declarative.ts`):
  the 15-procedure screen contract (plan/apply/drift/history, secrets
  list/create/remove, matrix read/preview/save/copy, environments
  list/clone/pause/promote), reusing the project schemas verbatim.
- **Schema** (`packages/schema/`): `src/global/project/declarative-plan.ts`,
  `src/global/project/secret-reference.ts`,
  `src/global/project/environment-matrix.ts`, ownership claims, migrations
  0167–0169 (below).
- **deployer-config** (`packages/deployer-config/src/declarative/`):
  `yaml.ts` (never-throwing `parseDeclarativeYaml`), `diagnostics.ts`,
  `history.ts` (`historyLine`), `secret-reference.ts`, plus their specs.
- **Backend — svc-project** (`apps/api/tier/project/src/modules/declarative/`):
  `declarative.module.ts`, `controllers/declarative.controller.ts` (13
  procedures, each `accessRequired`), `domain/declarative-policy.ts`,
  `domain/declarative.errors.ts`,
  `repositories/declarative-plan.repository.ts`,
  `repositories/secret-reference.repository.ts`,
  `repositories/environment-matrix.repository.ts`,
  `services/declarative-plan.service.ts` (plan/apply/drift/history),
  `services/declarative-secret.service.ts`,
  `services/declarative-matrix.service.ts`,
  `services/declarative-environment.service.ts` (clone/pause), and specs
  `declarative-plan.service.spec.ts`, `declarative-matrix.service.spec.ts`.
- **BFF** (`apps/api/tier/bff/src/modules/declarative/`):
  `declarative.module.ts`, `controllers/declarative.controller.ts` (15
  procedures), `declarative.ports.ts`,
  `services/declarative.service.ts`, `services/declarative.service.spec.ts`.
- **CLI** (`apps/cli/src/`): `commands/client/declarative.command.ts`,
  `commands/client/declarative.service.ts`, `__tests__/declarative.spec.ts`.
- **Dashboard**: `apps/dashboard/src/domains/declarative/model.ts`,
  `model.spec.ts`, `hooks.ts`,
  `components/declarative-matrix-panel.tsx`,
  `components/environment-actions.tsx`, and
  `apps/dashboard/src/app/(app)/settings/environments/page.tsx`,
  `loading.tsx`, `error.tsx`,
  `_components/declarative-environments-view.tsx`.

## Applied by primary (verified by grep in this pass — do not redo)

- (a) `packages/schema/src/global/project/index.ts` exports
  `./declarative-plan`, `./secret-reference`, `./environment-matrix`
  (lines 2–4).
- (b) `packages/schema/src/ownership/table-ownership.ts` claims
  `declarative_plans: 'project'` (185), `secret_references: 'project'` (186),
  `environment_matrix_rows: 'project'` (187).
- (c) BFF barrel `packages/contracts/bff/index.ts`: `declarativeContract`
  import (16), `declarative: typeof declarativeContract` in the shape (134),
  `declarative: declarativeContract` in the router (197),
  `export * from './modules/declarative'` (264).
- (d) `apps/api/tier/bff/src/bff.module.ts`: `DeclarativeModule` import (45)
  and provider entry (245).
- (e) CLI registration: `DeclarativeCommand` + `DeclarativePlanCommand` +
  `DeclarativeApplyCommand` + `DeclarativeDriftCommand` +
  `DeclarativeHistoryCommand` in
  `apps/cli/src/commands/client/client-commands.module.ts` (imports 55–59,
  providers 218–222), and `DeclarativeCommandService` provider/export in
  `apps/cli/src/client/client-services.module.ts` (import 9, provider
  101–102, export 134).

## Pending integration snippets (verbatim — apply by primary/owner)

### 1. svc-project app module wiring — APPLIED by primary 2026-12-13 (required; runtime 404 until applied)

In `apps/api/tier/project/src/app.module.ts`:

```ts
import { DeclarativeDomainModule } from './modules/declarative/declarative.module'
```

and add `DeclarativeDomainModule,` after `ManifestDomainModule,` in the
imports array. Verified not yet wired: the file imports
`ManifestDomainModule` (line 29) and lists it (line 111); there is no
`DeclarativeDomainModule` reference. The declarative procedures therefore
404 at runtime until this lands, and boot is untested (Docker down).

### 2. Project-contract barrel mount — APPLIED by primary 2026-12-13 (optional; svc code deep-imports today)

In `packages/contracts/project/index.ts`:

```ts
export * from './modules/declarative'
```

plus the composed-router entries, mirroring the existing modules:

```ts
import { declarativeContract } from './modules/declarative'
// shape:    declarative: typeof declarativeContract
// router:   declarative: declarativeContract,
```

Optional: svc-project code deep-imports the declarative modules directly, so
nothing breaks without it; it only completes the package's public surface.

### 3. Dashboard settings-area entry — APPLIED by primary 2026-12-13 (route works without it)

In `apps/dashboard` `settings-areas.ts`, add the entry:

```ts
{href:'/settings/environments', title:'Environments', description:'Declared environments, their variable matrix, secret bindings and drift — secret values are never shown, only names, refs and hashes.', icon:Layers, group:'platform'}
```

and add `Layers` to the lucide import. The route itself
(`/settings/environments`) works without this entry.

### 4. Optional nav deep link (optional)

Add a `nav.ts` `DEEP_LINKS` entry for `/settings/environments`, i18n keys
`nav.environments` and `nav.environments.description` (en/de), with the
generated `route.info.ts` prerequisite regenerated. Optional polish; not
required for the screen to work.

### 5. Phantom-id contract fix (pending, contracts-owned)

In `packages/contracts/project/modules/declarative/{drift,matrix,secrets,environments}.ts`,
pass `idFieldName`/`idSchema` to the read/update/delete builders
(`projectId` uuid; pause `environmentId` uuid; `secrets.remove` `name` with
`declarativeSecretNameSchema`). Verified during this pass: no `idFieldName`
exists anywhere in that directory today. Once the contracts carry the real
id field, the BFF service can drop its phantom-id adaptation (drift /
matrix.read / matrix.save id = `projectId`; secrets.remove id = `name`;
environments.pause id = `environmentId`).

### 6. Runtime deployer secret provider (BLOCKER, runtime-owned)

svc-runtime must resolve `secret://deployer/<name>` at deploy time. The
registry → sealed-store lookup needs project/environment context that the
current provider signature lacks. Until runtime ships it, plan surfaces the
info diagnostic `secret_reference_deploy_provider`
(`declarative-plan.service.ts`, code at line 881) and deployments receive no
value for those refs. Runtime-owned; not in C07 paths.

### 7. Schema follow-ups (low)

- Add Drizzle `check()` constraints at parity with migrations 0167/0169,
  following the pattern in `traffic-policy.ts:79-99`.
- Drop the redundant 0169 `environment_idx` index.

## Tables, ownership, migrations

| Table                     | Owner     | Migration directory (on disk)                 |
| ------------------------- | --------- | --------------------------------------------- |
| `declarative_plans`       | `project` | `20261213120000_0167_declarative_plans`       |
| `secret_references`       | `project` | `20261213121000_0168_secret_references`       |
| `environment_matrix_rows` | `project` | `20261213122000_0169_environment_matrix_rows` |

Directory names verified by listing `packages/schema/migrations/global/`.
Status: **APPLIED-ON-DISK, not run** — Docker was down for this pass, so no
migration was executed and no DB-backed test ran. The tables carry no
plaintext secret columns (secret references are name/ref/hash/present;
matrix cells expose value only as hash + masked flag), and child rows are
FK-cascaded from their parents.

## Validation results

All gates run sequentially, one workspace process at a time, Docker down.
"Owned" = errors in C07-owned files; everything else is pre-existing or
other bundles' WIP and was not touched.

| #   | Workspace                    | Command                                                                                                                                                                             | Result                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `packages/deployer-config`   | `bun --bun vitest run src/config.spec.ts src/declarative/yaml.spec.ts src/declarative/diagnostics.spec.ts src/declarative/history.spec.ts src/declarative/secret-reference.spec.ts` | **PASS** — 5 files, 30 tests                                                                                                                                                                                                                                                                                                                                                                                                   |
| 1   | `packages/deployer-config`   | `bun check --no-script`                                                                                                                                                             | **PASS** — `✓ No type errors in 48 files`                                                                                                                                                                                                                                                                                                                                                                                      |
| 1   | `packages/deployer-config`   | `bun fmt --check src/declarative/*.ts`                                                                                                                                              | FAIL (degraded, read-only source): `history.spec.ts`, `yaml.ts` — not edited (gate rule: deployer-config source read-only)                                                                                                                                                                                                                                                                                                     |
| 2   | `packages/contracts/project` | `bun --bun vitest run modules/declarative/declarative.spec.ts`                                                                                                                      | **PASS** — 1 file, 25 tests                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2   | `packages/contracts/project` | `bun check --no-script`                                                                                                                                                             | **PASS** — `✓ No type errors in 176 files`                                                                                                                                                                                                                                                                                                                                                                                     |
| 2   | `packages/contracts/project` | `bun fmt --check modules/declarative/*.ts`                                                                                                                                          | FAIL (degraded, must-not-touch): `apply.ts`, `declarative.spec.ts`, `diagnostics.ts`, `environments.ts`, `matrix.ts`, `model.ts`, `schemas.ts` — recorded, not edited                                                                                                                                                                                                                                                          |
| 3   | `apps/api/tier/project`      | `bun --bun vitest run src/modules/declarative/services/declarative-matrix.service.spec.ts src/modules/declarative/services/declarative-plan.service.spec.ts`                        | **PASS** — 2 files, 5 tests (re-run after the fmt fix below: 5 passed again)                                                                                                                                                                                                                                                                                                                                                   |
| 3   | `apps/api/tier/project`      | `bun --bun vitest run src/modules/manifest/services/manifest-diff.spec.ts src/modules/manifest/services/manifest.service.spec.ts` (cheap extra)                                     | **PASS** — 2 files, 32 tests                                                                                                                                                                                                                                                                                                                                                                                                   |
| 3   | `apps/api/tier/project`      | `bun check --no-script`                                                                                                                                                             | 3 errors, **0 owned**: `src/authz-declarations.spec.ts:46` TS2741, `src/modules/template/controllers/template.controller.ts:411` TS2345, `src/modules/template/services/template.service.ts:1402` TS2741 (all pre-existing)                                                                                                                                                                                                    |
| 3   | `apps/api/tier/project`      | `bun fmt --check <declarative files>`                                                                                                                                               | Initially 4 owned files unformatted — **fixed minimally** with `bun fmt` on exactly those 4 (`domain/declarative-policy.ts`, `repositories/declarative-plan.repository.ts`, `repositories/environment-matrix.repository.ts`, `repositories/secret-reference.repository.ts`); re-check clean, declarative specs re-run green                                                                                                    |
| 4   | `apps/api/tier/bff`          | `bun --bun vitest run src/modules/declarative/services/declarative.service.spec.ts src/authz-declarations.spec.ts`                                                                  | **PASS** — 2 files, 20 tests                                                                                                                                                                                                                                                                                                                                                                                                   |
| 4   | `apps/api/tier/bff`          | `bun check --no-script`                                                                                                                                                             | 133 errors in 62 files (checked 1,003), **0 owned** — output contains no `declarative` mention at all; all errors are other bundles' WIP / shared                                                                                                                                                                                                                                                                              |
| 4   | `apps/api/tier/bff`          | `bun fmt --check <declarative files>`                                                                                                                                               | **PASS**                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 5   | `apps/cli`                   | `bun --bun vitest run src/__tests__/declarative.spec.ts`                                                                                                                            | **PASS** — 1 file, 13 tests                                                                                                                                                                                                                                                                                                                                                                                                    |
| 5   | `apps/cli`                   | `bun check --no-script`                                                                                                                                                             | 3 errors in 2 files, **0 owned**: the 5 barrel `TS2339`s at `declarative.service.ts:428,456,497,539,555` are **gone** (cleared by the primary-mounted BFF barrel — this also proves the CLI call shapes typecheck against the real contract). Remaining are exactly the pre-existing `src/client/bff-client.ts:91` TS7006×2 and `src/commands/client/databases.service.ts:185` TS2741                                          |
| 5   | `apps/cli`                   | `bun fmt --check <3 declarative files>`                                                                                                                                             | **PASS**                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 6   | `apps/dashboard`             | `bun --bun vitest run src/domains/declarative/model.spec.ts`                                                                                                                        | **PASS** — 1 file, 33 tests                                                                                                                                                                                                                                                                                                                                                                                                    |
| 6   | `apps/dashboard`             | `bun check --no-script`                                                                                                                                                             | 326 errors in 57 files (checked 1,834), **0 owned** — no error mentions `src/domains/declarative/**` or `settings/environments/**`; all pre-existing elsewhere                                                                                                                                                                                                                                                                 |
| 6   | `apps/dashboard`             | `bun fmt --check <declarative files>`                                                                                                                                               | **PASS**                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 7   | repo root                    | `bun run check:access-requirements`                                                                                                                                                 | **FAIL overall (exit 1), 0 declarative**: `201 controllers, 1741 served procedures — 1691 declared, 0 ambiguous, 50 missing`. The 50 = 1 MISSING (`apps/api/tier/runtime/.../schedule.controller.ts:119 validate()`) + 49 LEGACY declared-debt procedures (fleet enrollment, orchestrator ×4 controllers). Zero declarative procedures are flagged — every C07 procedure (svc-project and BFF) declares its access requirement |

Build prerequisite note: the CLI suite imports
`@deployer/deployer-config/declarative/*`, whose ESM build
(`dist/esm/declarative/*.mjs`, git-ignored) was produced by
`bun run build` (pkg-build) in `packages/deployer-config` during the CLI
implementation pass; turbo's `test` task does this automatically via
`^build`. No source file was changed to achieve it.

## Degraded paths / blockers

- **svc app.module unwired** (pending snippet 1): svc-project declarative
  procedures 404 at runtime until `DeclarativeDomainModule` is registered;
  boot untested (Docker down).
- **Runtime deployer provider** (pending snippet 6, BLOCKER):
  `secret://deployer/<name>` cannot be resolved at deploy time yet; plan
  emits info diagnostic `secret_reference_deploy_provider`.
- **Secret pointers written after manifest commit** (pre-existing design):
  a pointer-write failure leaves the manifest applied with a `failed`
  history row — the operator sees the failure, but the two writes are not
  atomic together.
- **Clone resources degraded**: clone emits `clone_resources_degraded`
  warning; matrix declarations are not copied on clone.
- **Clone non-atomic** across the delegated environment creation.
- **Pause gate degraded** when the manifest environment name cannot be
  resolved at apply time.
- **Dangling secret binding**: secret bindings can be left with key `''`.
- **Phantom-id BFF adaptation** (pending snippet 5): BFF adapts ids
  (projectId/name/environmentId) because the project contracts' builders do
  not yet declare the real id field.
- **Dashboard secret binding** needs a `variableId` UUID typed by hand —
  there is no picker yet.
- **No env-level promote eligibility hook**: promotion eligibility is not
  exposed per environment.
- **CLI integration needs deployer-config `^build`** before its tests can
  import the `declarative/*` subpaths (see validation note above).
- Format-only debt in read-only/must-not-touch trees (Gate 1/2 fmt rows):
  2 files in `packages/deployer-config/src/declarative/`, 7 files in
  `packages/contracts/project/modules/declarative/` — recorded as degraded;
  owners should run `bun fmt` on those files in their own pass.

## Commit plan (suggested grouping — no commit made)

1. `feat(schema): declarative plan/secret/matrix tables, ownership and migrations 0167-0169`
   — `packages/schema/src/global/project/{declarative-plan,secret-reference,environment-matrix}.ts`,
   `packages/schema/src/global/project/index.ts`,
   `packages/schema/src/ownership/table-ownership.ts`,
   `packages/schema/migrations/global/2026121312*_016{7,8,9}_*/**`
2. `feat(projectContracts): declarative plan/apply/drift/history, secrets, matrix and environments`
   — `packages/contracts/project/modules/declarative/**`
   (plus the optional barrel mount, snippet 2, if taken)
3. `feat(bffContracts): declarative screen contract (15 procedures)`
   — `packages/contracts/bff/modules/declarative.ts`,
   `packages/contracts/bff/index.ts` (barrel entries)
4. `feat(deployerConfig): declarative YAML parsing, diagnostics, history lines and secret refs`
   — `packages/deployer-config/src/declarative/**`
5. `feat(svcProject): declarative plan/apply/drift/history, secret registry, matrix and environment lifecycle`
   — `apps/api/tier/project/src/modules/declarative/**`,
   `apps/api/tier/project/src/app.module.ts` (snippet 1)
6. `feat(bff): declarative module — composed environments list and promote, delegated plan/apply`
   — `apps/api/tier/bff/src/modules/declarative/**`,
   `apps/api/tier/bff/src/bff.module.ts`
7. `feat(cli): deployer plan/apply/drift/history with stale-hash refusal`
   — `apps/cli/src/commands/client/declarative.command.ts`,
   `apps/cli/src/commands/client/declarative.service.ts`,
   `apps/cli/src/__tests__/declarative.spec.ts`,
   `apps/cli/src/commands/client/client-commands.module.ts`,
   `apps/cli/src/client/client-services.module.ts`
8. `feat(dashboard): environments settings screen — matrix, secret bindings and drift`
   — `apps/dashboard/src/domains/declarative/**`,
   `apps/dashboard/src/app/(app)/settings/environments/**`
   (plus `settings-areas.ts`, snippet 3, if taken)
9. `docs(featureWave): C07 declarative integration record`
   — `docs/feature-wave/C07-integration.md`
