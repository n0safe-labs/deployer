# E07 — Config integrity — integration

Bundle E07: secret references in environment variables, config diff against the
running release with history/rollback preview, and `.env` import with dry-run
plus bulk delete. Migrations **0227–0229**. Worktree `dwave`, no commits made by
the bundle.

## Slots and tables

| Slot | File                                                                                                       | What it does                                                                                                                                                                           |
| ---- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0227 | `packages/schema/migrations/global/20261217000000_0227_secret_reference_name_guard/migration.sql`          | `secret_references_name_check`: name matches the declarative registry grammar `^[a-z0-9][a-z0-9._-]{0,63}$` (guarded `DO` block; Drizzle `check()` kept in sync). No new column/index. |
| —    | _(unused)_                                                                                                 | Feature 2 needed no schema change: it reuses `config_revisions` and the runtime's existing sealed `releaseManifest`.                                                                   |
| 0229 | `packages/schema/migrations/global/20261217000100_0229_environment_variable_reference_index/migration.sql` | `environment_variables_references_gin_idx` (GIN on `environment_variables.references`) for the bulk-delete referrer scan. Index only.                                                  |

Tables touched: `secret_references` (constraint only), `environment_variables`
(index only). `config_revisions` is read, not changed. **No table-ownership
row, no shared barrel, no app-module registration, no shell/nav/route change.**

## Feature 1 — `${{secrets.NAME}}` references

- **Grammar**: a FIXED (non-dynamic) variable whose whole stored value is
  `${{secrets.NAME}}` (padding inside braces ignored) names one project-scoped
  `secret_references` row. Regex:
  `/^\$\{\{\s*secrets\.([a-z0-9][a-z0-9._-]{0,63})\s*\}\}$/`.
  Pure helpers: `packages/schema/src/global/project/secret-reference.ts`
  (`parseSecretReferenceValue`, `secretReferenceText`, patterns + pinned spec).
  Dynamic rows keep `${secrets.KEY}` / `${{secrets.KEY}}` same-scope semantics;
  that module is untouched and the distinction is documented at the grammar.
- **Where plaintext can reach**: deploy-time runtime map only.
  `resolveSecretReferencesInEnvironment(values, projectId)` joins
  `secret_references → environment_variables` through the encrypted-text codec
  and substitutes in memory in `resolveJobEnvironment`
  (`deployment.service.ts`, runtime call site). Build-secrets site is
  deliberately untouched: build-scoped references stay literal (unsupported,
  documented in code).
- **Where it cannot**: writes store only the reference; every read returns the
  reference text (BFF attaches `secretReference`, never a value); no read calls
  the resolver; the resolver logs nothing. Proof test:
  `PROOF: a read returns the reference and never the bound plaintext`
  (`apps/api/tier/bff/src/modules/projects/services/projects-read.service.spec.ts`)
  feeds an upstream entry whose `maskedResolved` is the bound plaintext and
  asserts the serialised read contains the reference and not the plaintext.
- **Refusal**: `RuntimeInvalid` has no `code` field, so the stable code travels
  as the message prefix (worked around by exporting
  `SECRET_REFERENCE_UNRESOLVED_CODE`). Template:
  `SECRET_REFERENCE_UNRESOLVED: Environment variable '<KEY>' references
'${{secrets.NAME}}' (secret 'NAME'), which cannot be resolved: <no secret
named 'NAME' is bound… | secret 'NAME' is bound but its value is empty…>`.
  The deployment is refused; no blank substitution.
- **Read model**: additive optional `projectVariableSchema.secretReference` =
  `{ name, resolvesTo: { environmentId, environmentName, variableKey } | null,
readRule: 'project-read', canRead?: boolean }`, filled in
  `projects-read.service.ts` from `declarative.secrets.list`. Reference rows
  are scrubbed of every resolved-value surface (`value`/`masked` = reference
  text, `template`/`maskedResolved` null, `hasResolvedValue` false).
- **Screen**: `secret-reference-cell.tsx` → `SecretReferenceBadge` renders the
  reference token, `Secret reference` badge, `<environment> / <KEY>` or
  "secret not found", and "Anyone with read access to this project". Mounted in
  the variables value cell by feature 3's `variables-view.tsx`.
- **Degraded**: `canRead` omitted (the variables read carries no caller
  identity; the governing rule is named by `readRule`, enforced by the project
  service's delegated project-read check). A reference row stored with
  `isSecret` has its pointer masked by the project read, so no badge attaches —
  store reference rows non-secret. Registry-leg failure or an unbound name →
  `resolvesTo: null`.

## Feature 2 — stored vs running, history and rollback preview

- **Per-key states** (BFF `ServiceHistoryService.drift`, additive
  `runtime.keys` + `runtime.unknownReason` in
  `packages/contracts/bff/modules/services.ts`):
  saved keys = the service row's stored `environmentVariables` keys; running
  keys = `releaseManifest.environmentVariables` keys of the deployment in force
  (`redeployStatus.deployedDeploymentId → deployment.findById`).
  States: `added`, `removed`, `changed`, `unchanged`, `unknown`. Values and
  hashes are never emitted (spec asserts).
- **Unknown is not equal**: no environment, runtime read failure,
  `needed === null`, no deployment in force, no sealed manifest, a saved key the
  sealed release does not report while the runtime does not report it changed,
  or a truncated change list → `unknown` with a per-row and top-level reason.
  `unchanged` is only claimed for a key present on both sides and not reported
  changed with a complete change list.
- **Honest scope**: sealed-only keys the runtime does not report as changed are
  excluded (environment-layer keys), with the count appended to the leg's
  `reason`.
- **Restore preview**: project `configRepo.restorePreview`
  (`POST /config-repo/restore/preview`) returns target/current revision,
  field-level `changes` (current → target via existing
  `ConfigHistoryService.diff`), exact `keys`, `skippedSecrets`; no effects; git
  revisions refused with the same typed error as restore; access `admin` on the
  owning project (the same level restore requires, exactly one access
  middleware declared). `restore` now also returns `changes`/`keys` computed
  BEFORE the write, so a restore states what it changed.
- **BFF/UI**: `restoreRevisionPreview` read + additive restore output; the
  History tab renders per-key groups (Added/Removed/Changed/Unchanged/Unknown,
  counts, reasons) and the restore flow opens the preview (key list + field
  diff + skipped secrets) before the confirm can apply.
- **Dependency note**: the BFF reads `deployment.releaseManifest`, a field of
  the `Deployment` entity returned by the runtime `toDto` (the releases module
  already consumes it). The runtime contract's own `deploymentSchema` does not
  declare it; if output validation is ever enabled there, the key list degrades
  to `unknown` (fail-safe, never equal). Primary may add the field to that
  schema in the final type pass.

## Feature 3 — `.env` import with dry-run + bulk delete

- **Grammar** (`packages/contracts/project/modules/service/env-import.ts`, pure):
  BOM, CRLF/CR/LF, blank/comment lines, `export ` prefix, spaces around `=`,
  unquoted values with trailing ` #` comments (`a#b` kept, backslashes literal),
  double-quoted multiline with `\n \r \t \\ \" \$` escapes, single-quoted
  literal values, empty values, duplicate last-wins. Refused with 1-based line:
  no `=`, empty/invalid key, unterminated quote, text after the closing quote.
  `${…}` inside an imported value stays literal.
- **Dry-run**: project `serviceContract.variablesImport.preview` compares against
  decrypted stored rows in-process and returns per key `new | changed |
unchanged | invalid` (states only, no plaintext of either side); duplicates and
  invalid lines reported. Nothing is written. Apply re-parses the resent text,
  writes only the confirmed keys in one transaction, refuses a confirmed key
  that is missing/invalid by name; `{added, updated, skipped}` (unchanged =
  skipped). Service-scoped rows only; the secret flag is never downgraded; the
  credential scan runs before any write.
- **Bulk delete**: `previewDelete` returns per selected key `blocked` +
  `referrers`, and `delete` refuses the whole request before its transaction
  when any selected key is referenced. Error tag `VariableReferenced`, kind
  `conflict` (wire `CONFLICT`), message starts `VARIABLE_REFERENCED:` and names
  every blocked key with every referrer as `serviceName (referringKey)`.
  Referrer rule: rows of the SAME environment whose persisted `references`
  match the target row id / service id / service name + property, or whose
  template names the target as their effective row (self/`env.`/`secrets.`,
  `dep.`/shorthand). Cross-environment references are out of scope by
  construction; the shorthand form over-blocks safely.
- **UI**: the paste sheet is replaced by a dry-run table (states + counts +
  invalid lines), only checked keys applied; row selection + a bulk-delete
  confirmation that lists removals and blocked keys with referrers.
- **BFF**: `orpc.services.{previewVariablesImport, applyVariablesImport,
previewVariableDelete, deleteVariables}` — additive, `requireAuth` +
  `accessDelegated` each.

## Shared-file snippets the primary must apply

1. **Dashboard dependency for the shared parser** (verified not resolvable
   today): add `"@deployer/project-contracts": "*"` to
   `apps/dashboard/package.json` dependencies, then in
   `apps/dashboard/src/domains/service-runtime/variables.ts` replace
   `from '../../../../../packages/contracts/project/modules/service/env-import'`
   with `from '@deployer/project-contracts/modules/service/env-import'`.
   Until then the relative import is the working form (vitest + `bun check`
   pass).
2. **`deployment.service.ts` collides with E04** (timeline/redeploy/pause):
   cherry-pick feature 1's hunks by hunk (import + the two
   `resolveSecretEnvironment` call sites: comment at the build site, registry
   substitution at `resolveJobEnvironment`).
3. **Type rebuild in dependency order** (project-contracts → bff-contracts)
   in the final type pass so `secretReference`, the restore preview and the
   import contracts are visible to consumers. At the time of writing the BFF
   `pkg-build --types` is blocked by an unrelated E02 subpath
   (`@deployer/project-contracts/modules/project/collaborators` has no built
   declaration).
4. **No** shared barrel, `table-ownership.ts`, app module, root package/CI, or
   shell/nav/route edit is required.

## Validation actually run (this worktree)

| Command                                                                                                                                                | Result                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| `bun --bun vitest run src/global/project/secret-reference.spec.ts` (schema)                                                                            | 5 passed                                                            |
| `bun --bun vitest run src/modules/deployment/services/secret-environment/` (runtime)                                                                   | 29 passed (11 new + 18 pre-existing, now loadable)                  |
| `bun --bun vitest run src/modules/services/services/service-history.service.spec.ts src/modules/projects/services/projects-read.service.spec.ts` (BFF) | 27 passed                                                           |
| `bun --bun vitest run src/modules/config-repo/services/config-repo.service.restore-preview.spec.ts` (project)                                          | 5 passed                                                            |
| `bun --bun vitest run modules/service/env-import.spec.ts` (contracts/project)                                                                          | 14 passed                                                           |
| `bun --bun vitest run src/modules/service/services/env-import/env-import.service.spec.ts` (project)                                                    | 10 passed                                                           |
| `bun --bun vitest run src/modules/service/controllers/service.controller.spec.ts` (project)                                                            | 20 passed                                                           |
| `bun --bun vitest run src/domains/service-runtime/variables.spec.ts src/domains/service-config/model.spec.ts` (dashboard)                              | 60 passed                                                           |
| `bun --bun vitest run src/__tests__/global-migrations.spec.ts` (schema)                                                                                | 4 passed                                                            |
| `bun check --no-script` on contracts/schema/BFF-owned paths                                                                                            | ✓ 0 errors                                                          |
| `bun check --no-script` on BFF services + projects reads (95 files)                                                                                    | ✓ 0 errors                                                          |
| `bun check --no-script` on dashboard service pages/domains (522 files)                                                                                 | ✓ 0 errors                                                          |
| `bun check --no-script` on project config-repo + service env-import/controller                                                                         | ✓ our files clean; 1 pre-existing error in E02 `project.service.ts` |
| `bun --bun scripts/check-access-requirements.ts`                                                                                                       | OK — exactly one access middleware per served procedure             |
| `bun --bun scripts/check-contract-implementations.ts`                                                                                                  | OK — 1719 procedures implemented                                    |
| `bun --bun scripts/check-package-subpath-imports.ts`                                                                                                   | ok — every subpath exported                                         |
| `bun --bun scripts/check-service-surface-parity.ts`                                                                                                    | OK                                                                  |
| `bun --bun scripts/check-dashboard-polling.ts`                                                                                                         | PASS — no new polling                                               |
| `bun --bun scripts/check-global-modules.ts`                                                                                                            | OK                                                                  |
| prettier `--check` on all touched files                                                                                                                | clean (SQL files have no parser, unchanged)                         |

## Blockers / degraded paths accepted

- `check-quality-ratchet.ts` cannot start in this worktree: turbo discovery
  fails on `vendor/packages/logger` not being in the lockfile (environmental,
  pre-existing). Primary runs the heavy gate.
- Root `build:types` / turbo were deliberately not run. Project/runtime tiers
  carry large pre-existing error sets; deltas on E07 files are zero, and two
  pre-existing broken module paths that blocked E07 specs were repaired in owned
  files (a directory `index.ts` for `env-secrets` and `secret-environment`, and
  the controller's three sub-directory imports).
- Feature 1: build-time registry references unsupported (literal); secret-flag
  reference rows lose their pointer on read; `canRead` per caller not asserted.
- Feature 2: environment-layer keys are not classified; truncated change lists
  force `unknown`; `releaseManifest` contract declaration is a primary note.
- Feature 3: cross-environment referrers out of scope; shorthand template form
  over-blocks; dashboard parser import needs the dependency snippet above.
