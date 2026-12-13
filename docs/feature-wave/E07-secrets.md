# E07 feature 1 — secret references in service environment variables

Worker A notes for the manager assembling `E07-integration.md`. Migration slot
**0227** used by this feature (`20261217000000_0227_secret_reference_name_guard`).

## Grammar (corrected, registry pattern)

A FIXED (non-dynamic) variable whose whole stored value is exactly
`${{secrets.NAME}}` (padding inside the braces ignored) names a declarative
secret-registry binding (`secret_references.name`, project-scoped →
`environment_variables` row):

```
/^\$\{\{\s*secrets\.([a-z0-9][a-z0-9._-]{0,63})\s*\}\}$/
```

The capture is `declarativeSecretNamePattern` verbatim
(`packages/contracts/project/modules/declarative/schemas.ts:25`) — not an
env-key identifier pattern. Pure helpers live in
`packages/schema/src/global/project/secret-reference.ts`:
`SECRET_REFERENCE_NAME_PATTERN`, `SECRET_REFERENCE_VALUE_PATTERN`,
`parseSecretReferenceValue(value): string | null`, `secretReferenceText(name)`.

Dynamic rows are untouched: a dynamic `template` containing
`${secrets.KEY}` / `${{secrets.KEY}}` keeps its same-scope lookup semantics
(project tier `dynamic-variable-template.ts`, not edited). The distinction is
documented at the grammar in the schema file and at both resolver/read sites:
this grammar applies only to whole-value fixed rows and resolves through the
registry, never through same-scope variables.

## Migration 0227

`packages/schema/migrations/global/20261217000000_0227_secret_reference_name_guard/migration.sql`
— one guarded `CHECK ("name" ~ '^[a-z0-9][a-z0-9._-]{0,63}$')` named
`secret_references_name_check` (DO-block `IF NOT EXISTS` guard, statement
style follows 0223). Drizzle side kept in sync: a `check(...)` with the same
name/regex in `secretReferences`. No other DDL; the
(project_id, name) unique index already serves the resolver lookup.

## Runtime behaviour (deploy path only)

New module `apps/api/tier/runtime/src/modules/deployment/services/secret-environment/secret-reference-resolution.ts`:

- `substituteSecretReferences(values, plaintextByName)` — pure, sync.
- `resolveSecretReferenceValues(values, lookup)` — async injected-lookup form.
- `resolveSecretReferencesInEnvironment(values, projectId)` — Effect requiring
  `RuntimeDb`; joins `secret_references` → `environment_variables` for the
  service's project, selecting `value` through its encrypted-text codec.
  Only whole-value references are substituted; embedded tokens pass through.

Injection (`deployment.service.ts`, only at the two `resolveSecretEnvironment`
call sites):

1. Build-secrets site (~2833): comment only — registry references are a
   runtime-only grammar and are deliberately **not** resolved into the
   build-secrets map. A build-scoped key holding one stays the literal
   reference for the builder (unsupported, documented in code).
2. Runtime site (`resolveJobEnvironment`, ~7275): after
   `resolveSecretEnvironment(runtimeEnvironment)`, registry substitution runs
   via `host.runUnwrapped(resolveSecretReferencesInEnvironment(resolved, seed.projectId))`
   — last, so a bound plaintext is never reinterpreted as another grammar.
   This is the one place the runtime map is assembled for the runner.

Refusal — `RuntimeInvalid` has no `code` field (only `reason`), so the stable
code travels as the message prefix:

```
SECRET_REFERENCE_UNRESOLVED: Environment variable '<KEY>' references '${{secrets.NAME}}' (secret 'NAME'), which cannot be resolved: <detail>
```

`<detail>` is `no secret named '<NAME>' is bound in this project…` (missing
binding) or `secret '<NAME>' is bound but its value is empty…`. The message
names env key, literal reference and secret name; it never contains a value,
and nothing in the resolver logs a resolved value.

## Read model (BFF) — references only, never plaintext

`packages/contracts/bff/modules/service-schemas.ts`: additive optional
`secretReference` on `projectVariableSchema`
(`{ name, resolvesTo: { environmentId, environmentName, variableKey } | null, readRule: 'project-read', canRead?: boolean }`)
plus exported type `ProjectVariableSecretReference`. Note: BFF contract types
resolve from built declarations — the primary's `build:types` pass must run
for dashboard/other consumers to see the field (forbidden for workers).

`apps/api/tier/bff/.../projects-read.service.ts` `variables()` (signatures
unchanged): for each non-dynamic entry whose `value`/`masked` parses as a
whole-value reference, attach `secretReference`. `resolvesTo` maps from the
existing `declarative.secrets.list` binding shape
(`environmentId`, `environmentName`, `key` → `variableKey`) via the existing
`ProjectReadsPort` client, through the existing `optional()` degraded read.
Reference rows are also re-emitted defensively: `value`/`masked` = canonical
reference text, `maskedResolved: null`, `hasResolvedValue: false`.

Degraded paths (all `resolvesTo: null`, never a guess):

- No binding for the name → `resolvesTo: null` (deploy refuses likewise).
- Registry leg fails/times out → `resolvesTo: null` for every reference row.
- Secret-flagged fixed row: the project read returns `value: null` and a
  bullet mask, so the pointer text itself is unrecoverable on this read and
  no `secretReference` is attached. Guidance: store reference rows
  non-secret (the stored text is only a pointer, not credential material).
- `canRead` is **omitted**: `variables()`/`serviceVariables()` carry no
  caller identity and their signatures were not to change, so per-caller
  readability is not asserted. `readRule: 'project-read'` names the real
  rule (project service enforces `Project.require('read', projectId)` via
  delegated access on the underlying reads).

No read path calls the runtime resolver; reads return the literal reference.

## Dashboard (worker C mounts)

New file only:
`apps/dashboard/src/app/(app)/services/[serviceId]/_components/secret-reference-cell.tsx`
exports `SecretReferenceBadge({ reference })` and type `SecretReference`
(the `projectVariable.secretReference` shape, structural). It renders the
`${{secrets.NAME}}` code token, `Secret reference` badge, the resolved target
(`<environmentName|environmentId> / <variableKey>`) or `secret not found`,
and `Anyone with read access to this project`.

Exact mount snippet for `variables-view.tsx` (worker C's file — not edited):

```tsx
import { SecretReferenceBadge } from './secret-reference-cell'
```

```tsx
{
    row.secretReference ? (
        <SecretReferenceBadge reference={row.secretReference} />
    ) : null
}
```

Place it at the top of the value-cell renderer (before the
dynamic/secret/literal branches). Prerequisite owned by worker C/manager:
the dashboard `ServiceVariable` domain type/mapping must carry
`secretReference` through from `ProjectVariable`; the component's prop is
structural, so `row.secretReference` can be passed as-is once present.

## Integration snippets for the manager

1. Already applied in-tree (no snippet needed, listed for cherry-pick care):
   `deployment.service.ts` import + two call-site hunks. Note other bundles
   (E04) also edited this file in the same worktree — cherry-pick by hunk.
2. Pre-existing breakage in the sibling files (not edited; snippet if the
   manager wants the tier green): in
   `secret-environment/secret-environment.ts` and `.spec.ts`, relative imports
   are one level short. Fix:
    - `'../../../core/runtime.errors'` → `'../../../../core/runtime.errors'`
    - `'../../secrets-providers/external-secret-reference'` →
      `'../../../secrets-providers/external-secret-reference'`
      My new files already use the correct depth.
3. Primary gates: root `build:types` (regenerates BFF contract declarations
   so `secretReference` is visible to tsc consumers), then the usual
   migration pass (slot 0227; primary renumbers per E00).

## Tests and gates actually run

Per-package vitest (root vitest aborts on an unrelated example-app config):

- `packages/schema`: `bun --bun vitest run src/global/project/secret-reference.spec.ts`
  → **5 passed**. (Pins the copied regex to the declarative source text;
  whole-value parse accept/refuse table; canonical round-trip.)
- `apps/api/tier/runtime`: `bun --bun vitest run src/modules/deployment/services/secret-environment/secret-reference-resolution.spec.ts`
  → **11 passed**. (Substitution, padding, embedded-token literal, unbound
  and empty-binding refusals naming key/reference/code — never a value;
  lookup-once; Effect/RuntimeDb path success + refusal through the error
  channel.) The sibling pre-existing `secret-environment.spec.ts` fails to
  load on its broken relative imports (snippet above) — unchanged by me.
- `apps/api/tier/bff`: `bun --bun vitest run src/modules/projects/services/projects-read.service.spec.ts src/modules/projects/projects.mappers.spec.ts`
  → **22 passed** (5 new). Headline proof test:
  `PROOF: a read returns the reference and never the bound plaintext` —
  upstream entry also carries `maskedResolved = <plaintext>` +
  `hasResolvedValue: true`; serialised output contains
  `${{secrets.db-pass}}` and does not contain the plaintext anywhere;
  `resolvesTo` maps environmentId/environmentName/key from the binding.
  Plus: unbound → null, registry failure → null, dynamic row untouched
  (registry not even called), ordinary row untouched.

`bun check --no-script` (split, from root):

- `packages/schema` → **exit 0, no errors**.
- `packages/contracts/bff/modules/service-schemas.ts` → **exit 0**.
- `apps/api/tier/runtime/.../secret-environment` → 4 pre-existing errors in
  the sibling `secret-environment.ts`/`.spec.ts` only (snippet above);
  **none in my new files**.
- `apps/api/tier/bff/.../projects/services` → initially 5 errors in my spec
  (`secretReference` absent on stale built contract types); fixed in-spec
  with a local structural shape → rerun **no type errors (29 files)**.
- `apps/dashboard/src/app/(app)/services` → 10 pre-existing errors in 5
  other files (`drift-tab.tsx`, releases/service-config domains);
  **none in `secret-reference-cell.tsx`**.
- `deployment.service.ts` targeted → 189 pre-existing errors in that file;
  grep of output for `secret-reference-resolution` /
  `resolveSecretReferencesInEnvironment` → **no matches** (none mine).

Formatting: `bunx prettier --write` over all touched files (my files only);
spec files unchanged on final check.

## Plaintext reach matrix

| Path                             | Can plaintext reach it?                                                                                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write (stored service row)       | No — row stores only `${{secrets.NAME}}` (grammar is the stored text; sealed behind codec like any value).                                                                 |
| Any read (project/BFF/dashboard) | No — BFF attaches pointer + binding target only; reference rows scrub `maskedResolved`/`hasResolvedValue`; proof test above. Secret-flagged rows return bullets.           |
| Deploy (runtime)                 | Yes, by design — substituted in memory at workload-start map assembly, after external-secret resolution; never logged, never persisted to the job/run rows by this module. |
| Logs/errors                      | No — refusal message carries code + key + reference + name; resolver logs nothing.                                                                                         |

## Blockers / limitations carried forward

- `canRead` omitted (no caller identity in read signatures — see above).
- Secret-flagged reference rows show no badge (pointer masked upstream).
- Build-scoped registry references unsupported (documented in code).
- Sibling `secret-environment.ts` broken relative imports pre-date this work
  (snippet above); they also make `resolveSecretEnvironment`'s own spec
  unloadable.
- `RuntimeInvalid` has no `code` field; refusal code is a message prefix.
