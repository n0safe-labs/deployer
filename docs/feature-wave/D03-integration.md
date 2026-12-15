# D03 integration — template marketplace v2

Bundle D03 (catalogue gallery with categories/search, parameter forms with
validation, version pins and verified badges). Worktree
`/Users/mathis/.local/share/opencode/worktree/dwave`, branch `dwave`.
Workers: A (project contracts/API + schema/migrations), B (BFF contracts +
module), C (dashboard), D (reconciliation: project template-module import
repoints + real type fixes). Manager gates re-run on the settled tree.
No commits were made by any worker or the manager.

Path correction applied throughout: the schema package is `packages/schema`
(not `packages/nest/schema`, which does not exist on this branch); imports
are `@deployer/schema/...`.

The worktree is shared with the parallel D-bundles (D01/D02/D04…): `git
status` shows hundreds of files from those bundles. Everything listed
under "Files changed" below is D03-owned; nothing outside those paths was
edited by D03.

## Features (all on disk)

1. **Catalogue gallery, server-side.** Project procedure `browseCatalogue`
   (`GET /catalogue/browse`) groups stored rows by key and serves
   free-text search (name, description, about, key, tags, categories and
   the resources a template creates, incl. image), category filter
   (card `categories` = metadata category + tags, deduped), kind filter,
   provider filter (`platform`/`custom`/`registry`), runtime filter
   (database engine or `container`), `verifiedOnly`, sort
   (`popular` = installation count, `newest`, `name`) and pagination,
   plus facets (categories/providers/runtimes/kinds counted over the
   q-matched set). The pure rules live in `browseMarketplaceCards`
   (`packages/contracts/project/modules/template/marketplace.ts`) so the
   owner service and tests share them. Each card's `creates` is derived
   from the manifest (`templateCreatesOf`: service image/port, database
   engine/volume, mounts, generated-secret names, non-empty env
   defaults) — no marketing copy. The dashboard renders items exactly as
   returned (no client filter/sort), with facet-populated controls,
   pagination, and an empty state that explains what would appear.
2. **Parameter forms with validation.** Declared parameters are
   `metadata.parameters` (defensively parsed) merged over the existing
   config-view derivation (`templateParametersOf`): types
   string/number/boolean/select/secret, required/optional, defaults,
   help text, options, pattern/length/range limits. Server re-validation
   (`validateParameters`) returns field-level errors
   (`required`, `invalid_type`, `pattern_mismatch`, `too_short`,
   `too_long`, `out_of_range`, `invalid_option`, `unknown_field`,
   `secret_not_allowed`); `normalizedValues` never contains
   secret/generated values, and the BFF strips them again
   defense-in-depth. Install is refused with typed `TemplateParameterInvalid`
   (message + `publicData().fields` name the field) before any project is
   created. The dashboard form renders per-type inputs (secret = password,
   never prefilled; generated = read-only note), mirrors the rules
   client-side (`validateParameterValuesClient`), then requires a passing
   server validation before installing.
3. **Version pins + verified badges.** Install `version` is now required
   (exact `(key, version)` resolution; no "latest" fallback). The stored
   installation already records `templateVersion`; D03 adds redacted
   parameter provenance (migration 0186). Compatibility: an
   `incompatible` verdict refuses with `TemplateIncompatible` naming the
   missing required platform features (existing reasons); `unknown`
   (platform does not report the facts) still proceeds with the existing
   warning log — see degraded paths. Verification
   (`runVerification`, operator-only) builds the install shape for one
   exact version (config parse, template validity, parameter validity,
   compatibility, derived resources, installability), records the run
   with evidence (migration 0185 table), and the badge follows the latest
   run: `verified` / `failed` / plainly `unverified`. Cards and the
   detail page show the state for the exact version shown; a mismatch
   says so explicitly.

## Procedures and access (7 new, exactly one access middleware each)

| Procedure                     | Tier    | Access                                                                                     |
| ----------------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `template.browseCatalogue`    | project | `requireAuth()` + `accessSelf`                                                             |
| `template.validateParameters` | project | `requireAuth()` + `accessSelf`                                                             |
| `template.getVerification`    | project | `requireAuth()` + `accessSelf`                                                             |
| `template.runVerification`    | project | `requireAuth()` + `accessRequired(Settings.can('manage'))` (+ in-service `assertOperator`) |
| `template.browseCatalogue`    | BFF     | `requireAuth()` + `accessDelegated`                                                        |
| `template.validateParameters` | BFF     | `requireAuth()` + `accessDelegated`                                                        |
| `template.runVerification`    | BFF     | `requireAuth()` + `accessDelegated`                                                        |

`check:access-requirements` after D03: exit 0, 47 missing (unchanged
pre-existing legacy ledger), zero template findings.

## Tables and ownership

| Table / column                                                                                                           | Schema file                                                    | Migration                                                | Owner                       |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------- | --------------------------- |
| `template_verifications` (new)                                                                                           | `packages/schema/src/global/project/template-marketplace.ts`   | `20261213140000_0185_template_marketplace_verifications` | `project` (snippet 2 below) |
| `template_installations.parameter_overrides` (new column, jsonb, redacted: non-secret values, secret/generated → `null`) | `packages/schema/src/global/project/template.ts` (column only) | `20261213141000_0186_template_parameter_overrides`       | existing `project`          |
| indexes: `deployment_templates(kind,status)`, `template_installations(template_id)`                                      | —                                                              | `20261213142000_0187_template_marketplace_indexes`       | —                           |

Schema barrel and ownership registration are NOT yet applied (shared
files); apply snippets 1–2.

## Integration snippets (apply verbatim; none applied by D03)

### 1. Schema barrel — `packages/schema/src/global/project/index.ts`

After line 13 (`export * from './template'`):

```ts
export * from './template-marketplace'
```

### 2. Table ownership — `packages/schema/src/ownership/table-ownership.ts`

After line 200 (`template_installations: 'project',`):

```ts
    template_verifications: 'project',
```

### 3. Project-module stale imports blocking template specs (non-owned)

Two files outside D03 still import the pre-move path; template specs
cannot be collected until these are repointed (the same stale string
exists in other modules too — app-wide repoint is the primary's call):

```ts
// apps/api/tier/project/src/modules/project/project-effects.ts:31
} from './domain/project/project.errors'

// apps/api/tier/project/src/modules/project/repositories/project.repository.ts:47
import { ProjectConflict } from '../domain/project/project.errors'
```

Target `src/modules/project/domain/project/project.errors.ts` exists and
exports both symbols (verified by Worker D).

### 4. Rebuild

Primary rebuilds `dist/types` after snippets 1–2 (new schema table/column,
marketplace contract exports, required install `version`). No BFF or
dashboard barrel edits are needed: `packages/contracts/bff/index.ts`
already re-exports `./modules/template`, which re-exports `./marketplace`.
Root `build:types` was not run by D03 (fails on `apps/relay`, pre-existing).

## Files changed (D03 only)

Modified:

- `packages/contracts/project/modules/template/index.ts`, `install.ts`
- `packages/contracts/bff/modules/template/detail.ts`, `index.ts`
- `apps/api/tier/project/src/modules/template/controllers/template.controller.ts`
- `apps/api/tier/project/src/modules/template/repositories/template.repository.ts`, `template.repository.spec.ts`
- `apps/api/tier/project/src/modules/template/services/template/template.service.ts`, `template.service.spec.ts`
- `apps/api/tier/project/src/modules/template/services/template-catalogue/template-catalogue.ts`, `template-catalogue.seeder.ts`
- `apps/api/tier/project/src/modules/template/services/template-registry/template-registry.service.ts`, `template-registry.service.spec.ts`
- `apps/api/tier/project/src/modules/template/services/template-rules/template-rules.spec.ts`
- `apps/api/tier/project/src/modules/template/services/template.service.catalogue.spec.ts`, `template.service.install.spec.ts`, `template.service.versionview.spec.ts`
- `apps/api/tier/project/src/modules/template/template.errors.ts`, `template.module.ts`
- `apps/api/tier/bff/src/modules/template/controllers/template.controller.ts`
- `apps/api/tier/bff/src/modules/template/services/template.service.ts`, `template.service.spec.ts`
- `apps/dashboard/src/app/(app)/templates/page.tsx`, `[templateId]/page.tsx`, `[templateId]/_components/install-template-sheet.tsx`
- `apps/dashboard/src/domains/templates/endpoints.ts`, `hooks.ts`, `invalidations.ts`, `model.ts`, `model.spec.ts`
- `packages/schema/src/global/project/template.ts` (only the `parameterOverrides` column)

New:

- `packages/contracts/project/modules/template/marketplace.ts`, `marketplace.spec.ts`
- `packages/contracts/bff/modules/template/marketplace.ts`
- `apps/api/tier/project/src/modules/template/services/template.service.marketplace.spec.ts`
- `apps/dashboard/src/app/(app)/templates/[templateId]/_components/verification-panel.tsx`
- `packages/schema/src/global/project/template-marketplace.ts`
- `packages/schema/migrations/global/20261213140000_0185_template_marketplace_verifications/migration.sql`
- `packages/schema/migrations/global/20261213141000_0186_template_parameter_overrides/migration.sql`
- `packages/schema/migrations/global/20261213142000_0187_template_marketplace_indexes/migration.sql`
- `docs/feature-wave/D03-integration.md` (this file)

Worker D's changes inside the project template module are import
repoints to the real post-move paths (verified targets) plus three real
fixes: `Cause.squash(...).publicMessage()` narrowed to `ProjectInvalid`
in `runVerification` evidence (the log-only `causeText` helper was
deliberately not used for persisted evidence), install-spec mock
signatures, and the marketplace-spec harness providing `DatabasePort`.
No assertions were weakened; Worker A's install-spec fake fix (runtime
`deletePlan` + confirmation token) matches HEAD's C08 compensation code.

## Validation (manager-run on settled tree unless noted)

- `bunx vitest run modules/template/marketplace.spec.ts modules/template/versioning.spec.ts` (packages/contracts/project) → **38 passed**
- `bun check --no-script` (packages/contracts/bff) → **clean, 432 files**; (packages/schema) → **clean, 174 files**; (packages/contracts/project, Worker A) → clean, 193 files
- `bun check --all --no-script` (apps/api/tier/project) → **0 errors in `src/modules/template/**`** (Worker D: 75 → 0 in owned files; remaining ~288 errors are non-owned pre-existing stale imports)
- `bunx vitest run src/modules/template/services/template.service.spec.ts` (apps/api/tier/bff) → **12 passed**; `bun check --no-script` filtered to template files → **0 errors**
- `bunx vitest run src/domains/templates/model.spec.ts` (apps/dashboard) → **39 passed**
- `bun run check:access-requirements` (root) → **exit 0**, 47 legacy missing (baseline unchanged), no template findings
- `bun fmt` on touched files → clean (all workers; D re-ran post-fix: 0 formatted, 15 unchanged in its set)
- Worker A additionally ran the project service specs (marketplace + install + repository, 40 tests; adjacent template specs 25 tests) under a temporary alias config before the import repoints — passed; see blocker below.
- Worker C full-dashboard `bun check` is red app-wide at baseline (4,787 errors / 722 files, `@/lib/*` alias cascade incl. untouched files); its targeted owned-file check shows 0 errors in `model.ts`/`model.spec.ts`/`endpoints.ts`/`verification-panel.tsx`, remainder cascade.

Blocker: project template specs cannot be collected with the stock
config until snippet 3 (plus any further transitive project-module stale
imports) is applied by their owner. Type-checking of all D03-owned files
is clean, so remaining risk is runtime-only in the project tier.

## Degraded paths (honest)

- **Verification is `install-shape`, not a live deploy**: no
  project/service rows are created and nothing is provisioned;
  `evidence.mode='install-shape'` with 6 assertions over the parsed
  config, parameters (defaults only), compatibility and derived
  resources. A version whose parameters require a non-generated secret
  fails the parameters assertion rather than receiving one.
- **Unknown compatibility does not block install** (pre-existing
  semantics): the platform reports no per-node arch/engine/image facts,
  so declared requirements evaluate `unknown` and the install warns;
  only a proven `incompatible` verdict refuses.
- **Strict install parameters**: merged `env` + `parameters` are
  validated against declared parameters, so undeclared env keys are now
  refused (`unknown_field`). The dashboard complies (parameter keys
  travel only as `parameters`; generated keys are never sent).
- **Runtime facet derivation** for databases parses the first token of
  the derived resource detail (the engine); apps are `container`.
- **Gallery edge**: manually requesting a page beyond `totalPages`
  renders the empty state without pagination controls (Worker C note).
- **Dashboard typecheck** cannot go green in this worktree invocation
  (pre-existing `@/lib` alias cascade, 722 files incl. untouched ones);
  primary's proper build should clear it. No new BFF-type errors remain
  in owned dashboard code beyond that cascade.
- Root guards `check:abort-signal`, `check:dashboard-polling`,
  `check:design-tokens` remain at their pre-existing baselines; D03 adds
  no polling, no literal style values, and no un-abortable
  `Effect.tryPromise` (the one in owned service code uses the signal).

## Commit plan

One D03 commit: all files listed above + snippets 1–2 (and snippet 3 if
the primary chooses to include the project-module repoint) →
`feat(templates): marketplace v2 — server-side catalogue browse, parameter validation, version pins and verified badges (D03, migrations 0185–0187)`.
