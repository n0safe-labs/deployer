# E07 feature 3 — `.env` import with dry-run and bulk delete

Status: **Phase 1 + Phase 2 implemented** (worker C). Parser, Project API,
BFF passthrough and dashboard UI are all in the tree. No commit by workers.

## Procedures

Project tier (`serviceContract.variablesImport`, owned module
`packages/contracts/project/modules/service/env-import-contracts.ts`):

| Procedure                       | Access middleware       | Behaviour                                                                                                           |
| ------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `variablesImport.preview`       | `Service.can('read')`   | body `{text}` → per-key `new/changed/unchanged` vs stored rows, invalid lines, duplicates, summary. Writes nothing. |
| `variablesImport.apply`         | `Service.can('update')` | body `{text, keys}` → writes ONLY confirmed keys in one transaction → `{added, updated, skipped}`.                  |
| `variablesImport.previewDelete` | `Service.can('read')`   | body `{variableIds}` → per-key `{id, key, blocked, referrers:[{serviceName, serviceId, key}]}`.                     |
| `variablesImport.delete`        | `Service.can('update')` | deletes all selected in one transaction, or refuses whole (see below).                                              |

BFF (`orpc.services.*`, additive in `packages/contracts/bff/modules/services.ts`

- handlers in `apps/api/tier/bff/src/modules/services/services.controller.ts`,
  each `requireAuth()` + one `accessDelegated(DELEGATED)` exactly like the
  existing variable handlers): `previewVariablesImport`,
  `applyVariablesImport`, `previewVariableDelete`, `deleteVariables`.
  Passthrough: `projects.effect.service.variablesImport.preview|apply|previewDelete|delete({params:{serviceId,environmentId}, body})`.
  Apply records one `service.variable.update` audit event; delete records one
  `service.variable.delete` per variable id (no values anywhere).

Dashboard (`apps/dashboard/src/domains/service-runtime/{endpoints,hooks,invalidations}.ts`):
`usePreviewVariablesImport` / `useApplyVariablesImport` /
`usePreviewVariableDelete` / `useDeleteVariables`; `useImportVariables` kept
as a compat wrapper that re-escapes items into a blob and calls apply.
Invalidations: `applyVariablesImport` + `deleteVariables` →
`[keys.variables(), orpc.services.key()]`; previews carry none.

## Grammar (shared parser)

`packages/contracts/project/modules/service/env-import.ts` — pure, no imports.
Accepted: BOM; CRLF/CR/LF; blank + comment lines; `export ` prefix;
`KEY=VALUE` (key `[A-Za-z_][A-Za-z0-9_]*`); unquoted values (trailing ` #`
comment cut, glued `a#b` kept, backslashes literal); double-quoted values
(multiline until unescaped `"`, escapes `\n \r \t \\ \" \$`, `\x`→`x`);
single-quoted (one line, literal); empty values; duplicates last-wins
(reported once). Refused with 1-based line numbers: no `=`, empty/invalid
key, unterminated quote, garbage after a closing quote. `${…}` stays literal.

## Dry-run states and plaintext reach

- Server preview compares the DECRYPTED stored rows (repository records are
  decrypted by the `encryptedText` codec inside the server process only).
  Output items carry key/line/state/isSecret/existing scope — **no value at
  all**, incoming or stored. Secret comparisons happen server-side.
- Client-side `dryRunEnvImport` (dashboard): rows arrive masked for secrets,
  so incoming == a mask sentinel (`***` / `••••••` / `••••••••••••`) is the
  only client proof of `unchanged`; other incoming secret values classify
  `changed` provisionally. The dialog labels this and offers the server
  preview, which is authoritative.
- Apply re-parses the resent text; a confirmed key absent/invalid refuses
  the whole request by name (`ProjectInvalid`). Unchanged confirmed keys are
  counted `skipped`, not rewritten. Secret scan mirrors the env-var service:
  marked secrets are recorded in `secret_scan_findings`; an unmarked
  credential-shaped value blocks the whole import before any write.
- Writes are service-scoped rows only (create or update this service's row;
  a shared environment row hit becomes a service override). Secret flag is
  never downgraded by an import.

## Bulk delete refusal + referrer matching rule

Refusal: domain error tag `VariableReferenced`, kind `conflict`
(wire `CONFLICT`), message starts `VARIABLE_REFERENCED:` and names every
blocked key with every referrer as `serviceName (referringKey)`. Delete
checks before opening its transaction — no partial deletion.

Referrers are derived (pure function `referrersForTarget` in
`env-import.service.ts`, unit-tested) from rows of the SAME environment
(references resolve per-environment; another environment's row can only read
its own environment's row for the same service/key, never this row). A
remaining row R (not itself selected for deletion) references target T when:

1. persisted `references` entry: `id === T.id`; or service entry with
   `id === T.serviceId` (resolver stores the service id) / `id` = target
   service name (resolver fallback) and `property === T.key`; or `path`
   `<service>.KEY` / `dep.<service>.KEY` naming T's service;
2. `type:'environment'` entry with the environment-id fallback where T is
   the EFFECTIVE row for R's scope (own service row shadows the shared row);
3. R's template (even if persisted references are stale): self/`env.`/
   `secrets.` token hitting T as R's effective row, or `dep.`/shorthand
   service token naming T's service whose effective row is T.

Degraded breadth, documented: the shorthand `<service>.KEY` template form
is counted lexically (over-blocks safely before the dependency graph
confirms it); project-type references never match (project defaults are not
environment rows). The DB prefilter is dynamic rows ∪ `references @>`
probes by target id / service id / property — precise matching is the pure
function's job.

## Tables / migration slot

- Table: `environment_variables` (+ `secret_scan_findings` for scan records).
- Slot **0229**: `packages/schema/migrations/global/20261217000100_0229_environment_variable_reference_index/migration.sql`
  — ONLY `CREATE INDEX IF NOT EXISTS environment_variables_references_gin_idx
ON environment_variables USING gin (references)`. No other slot touched.

## Integration snippets for the primary

1. Dashboard dependency (verified NOT resolvable today from the dashboard
   workspace — package specifier fails vitest with "Cannot find package"):
   add `"@deployer/project-contracts": "*"` to `apps/dashboard/package.json`
   dependencies, then in `apps/dashboard/src/domains/service-runtime/variables.ts`
   replace
   `from '../../../../../packages/contracts/project/modules/service/env-import'`
   with `from '@deployer/project-contracts/modules/service/env-import'`.
   Until then the relative import is the working form (both vitest and
   `bun check` pass with it).
2. Rebuild contract types in dependency order (project-contracts, then
   bff-contracts) in the final type pass. Note: at time of writing the
   bff `pkg-build --types` fails on an unrelated E02 subpath
   (`@deployer/project-contracts/modules/project/collaborators` has no
   `collaborators.d.ts` in dist) — primary to rebuild after that lands.
3. No shared barrel / shell / nav / table-ownership changes were needed.
   `serviceContract.variablesImport` and the four BFF leaves are additive
   inside their owned modules.

## Gates (worker C, this worktree)

- `bun --bun vitest run modules/service/env-import.spec.ts` (contracts/project): **14 passed**.
- `bun --bun vitest run src/modules/service/services/env-import/env-import.service.spec.ts` (project tier): **10 passed**.
- `bun --bun vitest run src/domains/service-runtime/variables.spec.ts` (dashboard): **26 passed**.
- `bun check --no-script modules/services.ts` (contracts/bff): ✓ no type errors.
- `bun check --no-script src/modules/services/services.controller.ts` (bff tier): ✓ no type errors.
- `bun check --no-script src/domains/service-runtime` (dashboard): ✓ no type errors.
- `bun check --no-script "src/app/(app)/services"` (dashboard): 3 errors, **none ours**
  (`runtime-view.tsx:2184` E08, `services-index/model.ts:168,184` pre-existing);
  our `env-import.tsx` error found in this pass was fixed (`loading` not `pending`).
- Project tier check over the service module: pre-existing unresolved
  `../services/*.service` directory imports (controller lines 28–30, unchanged
  at HEAD) and other bundles' in-flight errors; our added lines/files check clean.
- `bun --bun scripts/check-contract-implementations.ts`: **EXIT 0 — "1719 procedures
  … are implemented"** (after renaming the BFF consts to `bff*Contract` — the
  project-side names are the globally unique ones; router properties unchanged).
- `bun --bun scripts/check-access-requirements.ts`: **EXIT 0 — every served
  procedure declares exactly one access middleware**.
- `service.controller.spec.ts`: fails to load on the pre-existing
  `../services/service-network.service` import (present at HEAD, untouched).
- Formatted all touched files with `bun fmt` (16 formatted, 4 unchanged).
